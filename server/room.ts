import { playerIdentity, withPlayerNames } from '../src/shared/playerIdentity'
import { beginCareer, observeCareer } from './career'
import type { CareerState } from './career'
import { gameEvents } from '../src/game/events'
import {
  applyAction,
  completedHands,
  quitMatch,
  canShow,
  createGame,
  isPlaying,
  latestGroup,
  pickupCards,
  resolveForcedDraw,
} from '../src/game/engine'
import type { Action, GameState } from '../src/game/engine'
import {
  HEARTBEAT_MS,
  LOBBY_THRESHOLDS,
  HOST_TRANSFER_MS,
  LOBBY_GRACE_MS,
  roomSettings,
} from '../src/shared/multiplayer'
import type {
  ClientGameAction,
  HostTransfer,
  HostChange,
  Member,
  PublicPlayer,
  RoomSettings,
  RoomView,
} from '../src/shared/multiplayer'
import type { Identity } from './types'
import { ApiError } from './http'
export type RoomRecord = {
  matchId?: string
  ready?: string[]
  returned?: string[]
  quitters?: string[]
  endedByQuit?: boolean
  id: string
  code: string
  hostId: string
  hostTransfer?: HostTransfer
  hostChange?: HostChange
  settings: RoomSettings
  status: RoomView['status']
  members: Member[]
  revision: number
  createdAt: number
  game: GameState | null
  career?: CareerState
}
export const secureRandom = () =>
  crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296
export const publicPlayer = (p: PublicPlayer): PublicPlayer => ({
  id: p.id,
  displayName: p.displayName,
  ...(p.accountType === 'registered' ? { username: p.username, firstName: p.firstName, lastName: p.lastName } : p.username ? { username: p.username } : {}),
  avatarUrl: p.avatarUrl,
  accountType: p.accountType,
})
export function createRoom(
  id: string,
  code: string,
  host: Identity,
  settings: unknown,
  now: number,
): RoomRecord {
  const r: RoomRecord = {
    id,
    code,
    hostId: host.id,
    settings: roomSettings(settings),
    status: 'waiting',
    members: [],
    revision: 0,
    createdAt: now,
    game: null,
  }
  join(r, host, now)
  return r
}
export function member(r: RoomRecord, id: string) {
  const m = r.members.find((m) => m.id === id)
  if (!m) throw new ApiError(403, 'Join this room before accessing it.')
  return m
}
export function join(r: RoomRecord, identity: Identity, now: number) {
  if (r.status === 'closed') throw new ApiError(410, 'This room is closed.')
  if (r.game && r.quitters?.includes(identity.id)) throw new ApiError(403, 'You forfeited this game.')
  const existing = r.members.find((m) => m.id === identity.id)
  if (existing) {
    Object.assign(existing, publicPlayer(identity), {
      authExpiresAt: identity.expiresAt,
      left: false,
    })
    return
  }
  if (r.status !== 'waiting')
    throw new ApiError(
      409,
      'This game has already started. Only existing participants can reconnect.',
    )
  if (r.members.length >= r.settings.maxPlayers)
    throw new ApiError(
      409,
      'This room is full; a reconnecting seat may still be reserved.',
    )
  r.members.push({
    ...publicPlayer(identity),
    order: Math.max(0, ...r.members.map((m) => m.order)) + 1,
    connected: false,
    lastSeen: now,
    disconnectedAt: now,
    authExpiresAt: identity.expiresAt,
    left: false,
  })
}
export function eligibleHosts(r: RoomRecord, now: number) {
  if (!r.game) return []
  const index = r.game.players.findIndex(p => p.id === r.hostId)
  const ordered = [...r.game.players.slice(index + 1), ...r.game.players.slice(0, index + 1)]
  return ordered.filter(p => !p.eliminated && !p.forfeited && r.members.some(m => m.id === p.id &&
    m.connected && !m.left && m.authExpiresAt > now && now - m.lastSeen < HEARTBEAT_MS))
}
function assignHost(r: RoomRecord, id: string, now: number) {
  if (r.hostId !== id && id) r.hostChange = { id: r.hostTransfer?.id ?? crypto.randomUUID(), playerId: id, at: now }
  r.hostId = id
  delete r.hostTransfer
}
/** Room administration only: never alters the game, scores, ordering or deadlines. */
export function reconcileHost(r: RoomRecord, now: number) {
  if (!r.game || r.status === 'closed') return
  const active = r.game.players.filter(p => !p.eliminated && !p.forfeited)
  const host = r.game.players.find(p => p.id === r.hostId)
  const seat = r.members.find(m => m.id === r.hostId)
  if (r.game.phase === 'round-over' && !seat?.connected) {
    const replacement = r.members.find(m => m.connected && !m.left && m.authExpiresAt > now && r.game!.players.some(p => p.id === m.id && !p.eliminated))
    if (replacement) { assignHost(r, replacement.id, now); return }
  }
  if (host && !host.eliminated && seat && !seat.left) return
  const eligible = eligibleHosts(r, now)
  if (!active.length || !eligible.length) { assignHost(r, '', now); return }
  const connectedHost = seat && seat.connected && !seat.left && seat.authExpiresAt > now && now - seat.lastSeen < HEARTBEAT_MS
  if (active.length === 1 || !connectedHost || !host || !r.hostId ||
    (r.hostTransfer && r.hostTransfer.deadline <= now)) {
    assignHost(r, eligible[0].id, now)
    return
  }
  if (!r.hostTransfer) r.hostTransfer = { id: crypto.randomUUID(), fromId: r.hostId, deadline: now + HOST_TRANSFER_MS }
}
export function transferHost(r: RoomRecord, now = Date.now()) {
  if (r.game) { reconcileHost(r, now); return }
  if (r.members.some((m) => m.id === r.hostId && !m.left)) return
  r.hostId =
    [...r.members]
      .filter((m) => !m.left)
      .sort(
        (a, b) =>
          Number(b.connected) - Number(a.connected) || a.order - b.order,
      )[0]?.id ?? ''
}
export function leave(r: RoomRecord, id: string, now: number) {
  const m = member(r, id)
  if (r.status === 'waiting') r.members = r.members.filter((p) => p.id !== id)
  else {
    m.connected = false
    m.disconnectedAt = now
    m.left = true
  }
  transferHost(r, now)
  if (!r.members.length) r.status = 'closed'
  if (r.game) observeCareer(r, r.game, r.game, now, false)
}
export function quitGame(r: RoomRecord, id: string, matchId: unknown, now: number) {
  if (!r.game || matchId !== (r.matchId ?? r.id) || r.game.phase === 'game-over')
    throw new ApiError(409, 'This match is no longer active.')
  const next = quitMatch(r.game, id, now, secureRandom)
  leave(r, id, now)
  r.quitters = [...new Set([...(r.quitters ?? []), id])]
  if (next.phase === 'game-over') r.endedByQuit = true
  replaceGame(r, next, now)
}

function requiredReady(r: RoomRecord) {
  return r.game?.players.filter(p => !p.eliminated && p.id !== r.hostId &&
    r.members.some(m => m.id === p.id && m.connected && !m.left)).map(p => p.id) ?? []
}

export function restoreLobby(r: RoomRecord, now: number) {
  if (r.game?.phase !== 'game-over' || !r.returned?.length ||
      r.members.some(m => m.connected && !m.left && !r.returned!.includes(m.id)) ||
      (r.career?.eligible && r.career.revision !== r.career.syncedRevision)) return false
  r.members = r.members.filter(m => !m.left)
  for (const m of r.members) if (!m.connected) m.disconnectedAt = now
  r.game = null
  r.status = r.members.length ? 'waiting' : 'closed'
  delete r.career
  delete r.ready
  delete r.returned
  delete r.quitters
  delete r.endedByQuit
  delete r.hostTransfer
  r.matchId = crypto.randomUUID()
  transferHost(r, now)
  return true
}

export function sweep(r: RoomRecord, now: number) {
  if (r.game) replaceGame(r, resolveForcedDraw(r.game, now, secureRandom), now)
  for (const m of r.members)
    if (
      m.connected &&
      (now - m.lastSeen >= HEARTBEAT_MS || m.authExpiresAt <= now)
    ) {
      m.connected = false
      m.disconnectedAt = now
    }
  if (r.status === 'waiting') {
    r.members = r.members.filter(
      (m) =>
        m.disconnectedAt === null || now - m.disconnectedAt < LOBBY_GRACE_MS,
    )
    if (!r.members.some((m) => m.id === r.hostId)) {
      r.hostId = ''
      transferHost(r, now)
    }
    if (!r.members.length) r.status = 'closed'
  }
  if (
    r.game &&
    isPlaying(r.game) &&
    r.game.deadline !== null &&
    r.game.deadline <= now
  )
    replaceGame(r, applyAction(r.game, { type: 'timeout' }, now, secureRandom), now)
  reconcileHost(r, now)
}
export function start(
  r: RoomRecord,
  id: string,
  now: number,
  random = secureRandom,
  careerEnabled = false,
) {
  if (r.hostId !== id)
    throw new ApiError(403, 'Only the host can start the game.')
  if (r.status !== 'waiting' || r.game)
    throw new ApiError(
      409,
      'The game has already started or the room is closed.',
    )
  if (
    r.members.length !== r.settings.maxPlayers ||
    r.members.some(
      (m) =>
        !m.connected ||
        m.left ||
        m.authExpiresAt <= now ||
        now - m.lastSeen >= HEARTBEAT_MS,
    )
  )
    throw new ApiError(
      409,
      'All configured seats must be filled by connected players.',
    )
  r.game = createGame(
    r.members.map((m) => playerIdentity(m).label),
    now,
    random,
    {
      eliminationThreshold: r.settings.eliminationThreshold,
      timedGame: r.settings.timedGame,
    },
    r.members.map((m) => m.id),
  )
  r.status = 'in-game'
  r.endedByQuit = false
  beginCareer(r, careerEnabled, now)
}
/** Waiting-room configuration shares the serialized/deduplicated socket action path. */
export function updateLobbySettings(r: RoomRecord, id: string, raw: unknown, now: number) {
  const actor = member(r, id)
  if (r.hostId !== id) throw new ApiError(403, 'Only the host can change game settings.')
  if (r.status !== 'waiting' || r.game) throw new ApiError(409, 'Game settings are locked after the game starts.')
  if (!actor.connected || actor.left || actor.authExpiresAt <= now || now - actor.lastSeen >= HEARTBEAT_MS)
    throw new ApiError(403, 'Reconnect before changing game settings.')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ApiError(400, 'Choose game settings.')
  const patch = raw as Record<string, unknown>
  const keys = Object.keys(patch)
  if (!keys.length || keys.some(key => key !== 'maxPlayers' && key !== 'eliminationThreshold'))
    throw new ApiError(400, 'Only player count and elimination threshold can be changed here.')
  if ('eliminationThreshold' in patch && !LOBBY_THRESHOLDS.some(value => value === patch.eliminationThreshold))
    throw new ApiError(400, 'Choose an elimination threshold of 50, 100, 150, 200 or 250.')
  const settings = roomSettings({ ...r.settings, ...patch })
  // Disconnected lobby reservations still belong to their players until normal expiry.
  if (settings.maxPlayers < r.members.length)
    throw new ApiError(409, 'Player count cannot be lower than the occupied or reserved seats.')
  r.settings = settings
}

export function gameAction(
  r: RoomRecord,
  id: string,
  raw: unknown,
  now: number,
) {
  if (raw && typeof raw === 'object' && (raw as ClientGameAction).type === 'update-settings') {
    updateLobbySettings(r, id, (raw as ClientGameAction).settings, now)
    return
  }
  if (!r.game || r.status !== 'in-game')
    throw new ApiError(409, 'The game has not started.')
  const m = member(r, id)
  if (!m.connected || m.left || m.authExpiresAt <= now)
    throw new ApiError(403, 'Reconnect before making a move.')
  const a = raw as ClientGameAction
  if (!a || typeof a !== 'object')
    throw new ApiError(400, 'Choose a game action.')
  if (a.type === 'transfer-host') {
    reconcileHost(r, now)
    if (id !== r.hostId) throw new ApiError(403, 'Only the eliminated host can transfer the host role.')
    if (!r.hostTransfer || a.transferId !== r.hostTransfer.id)
      throw new ApiError(409, 'This host transfer is no longer pending.')
    if (typeof a.targetId !== 'string' || !eligibleHosts(r, now).some(p => p.id === a.targetId))
      throw new ApiError(400, 'Select a connected, active player.')
    assignHost(r, a.targetId, now)
    return
  }
  const matchId = r.matchId ?? r.id
  if (a.type === 'return-lobby') {
    if (a.matchId !== matchId || r.game.phase !== 'game-over') throw new ApiError(409, 'This match has not finished.')
    r.returned = [...new Set([...(r.returned ?? []), id])]
    return
  }
  if (a.type === 'ready') {
    if (a.matchId !== matchId || a.round !== r.game.round || r.game.phase !== 'round-over' || !requiredReady(r).includes(id))
      throw new ApiError(409, 'You cannot ready up for this round.')
    r.ready = [...new Set([...(r.ready ?? []), id])]
    return
  }
  let action: Action
  if (a.type === 'next-round') {
    if (id !== r.hostId || r.hostTransfer)
      throw new ApiError(403, 'Only the host can advance a completed round.')
    if (a.matchId !== matchId || a.round !== r.game.round || requiredReady(r).some(player => !r.ready?.includes(player)))
      throw new ApiError(409, 'Wait for the other players to be ready.')
    action = { type: 'next-round' }
  } else if (a.type === 'show' || a.type === 'accept-penalty')
    action = { type: a.type, playerId: id }
  else if (a.type === 'discard' || a.type === 'play-turn') {
    if (
      !Array.isArray(a.cardIds) ||
      !a.cardIds.length ||
      a.cardIds.length > 106 ||
      !a.cardIds.every((id) => typeof id === 'string' && id.length < 100)
    )
      throw new ApiError(400, 'Select cards from your hand.')
    if (a.type === 'play-turn') {
      if (a.source !== 'pile' && a.source !== 'discard')
        throw new ApiError(400, 'Choose a draw source.')
      action = {
        type: 'play-turn',
        playerId: id,
        cardIds: a.cardIds,
        source: a.source,
        cardId: a.cardId,
      }
    } else action = { type: 'discard', playerId: id, cardIds: a.cardIds }
  } else if (a.type === 'draw') {
    if (a.source !== 'pile' && a.source !== 'discard')
      throw new ApiError(400, 'Choose a draw source.')
    action = { type: a.type, playerId: id, source: a.source, cardId: a.cardId }
  } else throw new ApiError(400, 'That action is not available to a player.')
  try {
    replaceGame(r, applyAction(r.game, action, now, secureRandom), now, true)
    if (a.type === 'next-round') delete r.ready
  } catch (error) {
    throw new ApiError(
      400,
      error instanceof Error ? error.message : 'Invalid move.',
    )
  }
}
/** Construct an allowlist projection. Never serialize the authoritative state. */
export function view(r: RoomRecord, id: string, now: number): RoomView {
  member(r, id)
  const g = r.game
  return {
    id: r.id,
    code: r.code,
    ...(g ? { matchId: r.matchId ?? r.id, ready: r.ready ?? [], requiredReady: requiredReady(r), returned: r.returned ?? [], quitters: r.quitters ?? [] } : {}),
    ...(g?.phase === 'game-over' && { endedByQuit: r.endedByQuit ?? !!r.quitters?.length }),
    hostId: r.hostId,
    ...(r.hostTransfer ? { hostTransfer: { id: r.hostTransfer.id, fromId: r.hostTransfer.fromId, deadline: r.hostTransfer.deadline, eligibleIds: eligibleHosts(r, now).map(p => p.id) } } : {}),
    ...(r.hostChange ? { hostChange: { id: r.hostChange.id, playerId: r.hostChange.playerId, at: r.hostChange.at } } : {}),
    settings: r.settings,
    status: r.status,
    revision: r.revision,
    serverNow: now,
    members: r.members.map((m) => ({
      ...publicPlayer(m),
      order: m.order,
      connected: m.connected,
      lastSeen: m.lastSeen,
      disconnectedAt: m.disconnectedAt,
      authExpiresAt: m.authExpiresAt,
      left: m.left,
    })),
    game: g
      ? {
          career: r.career ? { gameId: r.career.id, eligible: r.career.eligible, synced: r.career.syncedRevision === r.career.revision } : undefined,
          phase: g.phase,
          round: g.round,
          currentPlayerId: g.players[g.current].id,
          players: g.players.map((p) => ({
            ...publicPlayer(member(r, p.id)),
            ...(g.phase === 'game-over' && r.career?.eligible ? { finalRank: r.career.players.find(player => player.id === p.id)?.rank ?? undefined } : {}),
            cardCount: p.hand.length,
            score: p.score,
            eliminated: p.eliminated,
            forfeited: p.forfeited === true,
            eliminationReason: p.eliminationReason,
          })),
          hand: g.players.find((p) => p.id === id)?.hand ?? [],
          indicator: g.indicator,
          latestDiscard: latestGroup(g),
          pickup: pickupCards(g),
          drawCount: g.drawPile.length,
          deadline: g.deadline,
          penalty: g.sevens?.amount ?? 0,
          openingPenalty: g.sevens?.opening === true,
          canShow: canShow(g, id),
          ...(g.phase === 'round-over' || g.phase === 'game-over' ? { completedHands: completedHands(g) } : {}),
          result: withPlayerNames(g.result, r.members),
          log: g.log,
          events: withPlayerNames(gameEvents(g), r.members),
        }
      : null,
  }
}

function replaceGame(r: RoomRecord, next: GameState, now: number, manual = false) {
  observeCareer(r, r.game, next, now, manual)
  r.game = next
  reconcileHost(r, now)
}
