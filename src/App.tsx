import { Tutorial } from './tutorial/Tutorial'
import { Leaderboard } from './career/Leaderboard'
import { NavigationLoadingProvider, useNavigationLoading } from './components/NavigationLoading'
import { CareerProfile, GameHistoryReport } from './career/CareerProfile'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Layout } from './components/Layout'
import { MobileOrientation } from './components/MobileOrientation'
import { GamePage } from './pages/GamePage'
import { RulesPage } from './pages/RulesPage'
import { AccessPage } from './pages/AccessPage'
import { DashboardPage } from './pages/DashboardPage'
import { ProfilePage } from './pages/ProfilePage'
import { RoomPage } from './pages/RoomPage'
import { RecoveryPage } from './pages/RecoveryPage'
import { LoadingScreen } from './components/LoadingScreen'
import { useLocalGame } from './hooks/useLocalGame'
import { useAuth } from './auth/AuthProvider'
import { roomCode } from './shared/multiplayer'
import { ads } from './ads/service'
import type { CompletedMatch } from './ads/service'
function route() {
  const hash = location.hash
  const player = /^#\/player\/([a-z0-9_]+)$/.exec(hash)
  const history = /^#\/history\/([a-f0-9-]{36})$/.exec(hash)
  const room = /^#\/room\/([^/]+)$/.exec(hash)
  return {
    page: player
      ? 'player'
      : history
        ? 'history'
        : room
          ? 'room'
          : hash === '#/tutorial' ? 'tutorial' : hash === '#/game'
            ? 'game'
            : hash === '#/rules'
              ? 'rules'
              : hash === '#/leaderboards'
                ? 'leaderboards'
                : hash === '#/profile'
                  ? 'profile'
                  : (hash === '#/settings' || hash === '#/settings/profile')
                    ? 'settings'
                    : hash === '#/buddies'
                      ? 'buddies'
                      : 'home',
    settingsProfile: hash === '#/settings/profile',
    code: room?.[1] ?? null,
    username: player?.[1],
    gameId: history?.[1],
  }
}
function invitation() {
  try {
    const match =
      /^\/join\/([^/]+)\/?$/.exec(location.pathname) ??
      /^#\/(?:join|room)\/([^/]+)$/.exec(location.hash)
    const code = match
      ? roomCode(match[1])
      : sessionStorage.getItem('lc:invitation')
    if (code) {
      sessionStorage.setItem('lc:invitation', roomCode(code))
      return roomCode(code)
    }
  } catch {
    /* Invalid invitation can be entered again from the join form. */
  }
  return null
}
export function App() {
  return <NavigationLoadingProvider><Application /></NavigationLoadingProvider>
}
function Application() {
  const navigation = useNavigationLoading()
  const local = useLocalGame()
  const auth = useAuth()
  const [current, setCurrent] = useState(route)
  const identity = auth.user?.player.id ?? null
  const practiceMatchId = local.game?.phase === 'game-over' && local.game.result
    ? local.game.localMatchId : undefined
  const practiceExit = useRef<string | undefined>(undefined)
  const roomCompletion = useRef<{ code: string; playerId: string; matchId: string | null } | null>(null)
  const homeArrival = useRef<{ match: CompletedMatch; playerId: string; offered: boolean } | null>(null)
  const reportRoomCompletion = useCallback((code: string, playerId: string, matchId: string | null) => {
    roomCompletion.current = { code, playerId, matchId }
  }, [])
  const [startupDone, setStartupDone] = useState(() => route().page === 'rules')
  const finishStartup = useCallback(() => setStartupDone(true), [])
  useEffect(() => {
    // Rules remain public; gameplay waits for the existing verified session.
    if (current.page === 'rules') setStartupDone(true)
  }, [current.page])
  const [invite, setInvite] = useState(invitation)
  const previous = useRef(current.page)
  const clearInvite = useCallback(() => {
    setInvite(null)
    try {
      sessionStorage.removeItem('lc:invitation')
    } catch {
      /* Storage may be disabled. */
    }
  }, [])
  useEffect(() => {
    const navigate = () => {
      const next = route()
      if (JSON.stringify(next) === JSON.stringify(current)) return
      homeArrival.current = null
      if (ads.enabled && next.page === 'home' && identity && !document.hidden) {
        const completedRoom = roomCompletion.current
        const practiceId = current.page === 'game' ? practiceExit.current ?? practiceMatchId : undefined
        const onlineId = current.page === 'room' && completedRoom?.code === current.code?.toUpperCase() &&
          completedRoom?.playerId === identity ? completedRoom.matchId : null
        const match: CompletedMatch | null = practiceId ? { mode: 'practice', id: practiceId }
          : onlineId ? { mode: 'multiplayer', id: onlineId } : null
        if (match) homeArrival.current = { match, playerId: identity, offered: false }
      }
      if (current.page === 'game') practiceExit.current = undefined
      if (current.page === 'room') roomCompletion.current = null
      if (next.page !== 'game') navigation.start()
      setCurrent(next)
    }
    addEventListener('hashchange', navigate)
    return () => removeEventListener('hashchange', navigate)
  }, [current, identity, navigation.start, practiceMatchId])
  useEffect(() => {
    if (!ads.enabled || auth.status !== 'ready' || !identity) return
    ads.prepare()
    window.addEventListener('online', ads.prepare)
    return () => window.removeEventListener('online', ads.prepare)
  }, [auth.status, current.page, identity])
  useEffect(() => {
    document.title = `YAYDU — ${current.page === 'tutorial' ? 'Tutorial' : current.page === 'game' ? 'Local practice' : current.page === 'room' ? 'Game room' : current.page === 'rules' ? 'How to play' : current.page === 'leaderboards' ? 'Leaderboards' : current.page === 'home' ? 'Lounge' : current.page === 'settings' ? 'Settings' : current.page === 'buddies' ? 'Buddies' : 'Your card table'}`
    if (previous.current !== current.page) {
      document.getElementById('main')?.focus()
      scrollTo(0, 0)
      previous.current = current.page
    }
  }, [current.page])
  useEffect(() => {
    if (new URLSearchParams(location.search).get('flow') === 'recovery') return
    if (
      auth.status === 'ready' &&
      auth.user &&
      invite &&
      current.page !== 'room'
    ) {
      history.replaceState({}, '', `/#/room/${invite}`)
      setCurrent(route())
    }
  }, [auth.status, auth.user, invite, current.page])
  const recovery =
    location.pathname === '/auth/callback' &&
    new URLSearchParams(location.search).get('flow') === 'recovery'
  let content
  if (current.page === 'rules') content = <RulesPage />
  else if (auth.status !== 'ready') content = null
  else if (!auth.user) content = <AccessPage invitation={invite} />
  else if (recovery) content = <RecoveryPage />
  else if (current.page === 'tutorial') content = <Tutorial />
  else if (current.page === 'game') content = <GamePage local={local} returnHome={() => {
    practiceExit.current = practiceMatchId
    local.reset()
    location.hash = '#/'
  }} />
  else if (current.page === 'player')
    content = (
      <CareerProfile key={current.username} username={current.username} />
    )
  else if (current.page === 'history' && current.gameId)
    content = <GameHistoryReport key={current.gameId} id={current.gameId} />
  else if (current.page === 'leaderboards') content = <Leaderboard key={auth.user.player.id} />
  else if (current.page === 'profile') content = <ProfilePage />
  else if (current.page === 'buddies') content = <DashboardPage key="buddies" initialMode="buddies" />
  else if (current.page === 'settings') content = <DashboardPage key={current.settingsProfile ? 'settings-profile' : 'settings'} initialMode="settings" />
  else if (current.page === 'room' && current.code) {
    try {
      content = (
        <RoomPage
          code={roomCode(current.code)}
          onJoined={clearInvite}
          onExit={clearInvite}
          onCompletedMatch={reportRoomCompletion}
        />
      )
    } catch {
      content = (
        <p role="alert">
          Invalid room code. <a href="#/">Return to Lounge</a>
        </p>
      )
    }
  } else content = <DashboardPage />
  const previousIdentity = useRef(identity)
  useEffect(() => {
    if (startupDone && previousIdentity.current !== identity && auth.status === 'ready') navigation.start()
    previousIdentity.current = identity
  }, [identity, auth.status, startupDone, navigation.start])
  const atGame = auth.status === 'ready' && !!auth.user && (current.page === 'game' || (current.page === 'room' && navigation.gameplay))
  useEffect(() => {
    if (atGame) { navigation.finish(); setStartupDone(true) }
  }, [atGame, navigation.finish])
  const showStartup = !atGame && current.page !== 'rules' && (auth.status !== 'ready' || !startupDone)
  const showNavigation = !atGame && !showStartup && !!navigation.pending
  const covered = showStartup || showNavigation
  useEffect(() => {
    const arrival = homeArrival.current
    if (arrival && arrival.playerId !== identity) homeArrival.current = null
    if (!arrival || arrival.offered || arrival.playerId !== identity || covered ||
        recovery || auth.status !== 'ready' || current.page !== 'home') return
    arrival.offered = true
    void ads.offerInterstitial(arrival.match, arrival.playerId, () =>
      homeArrival.current === arrival && !document.hidden &&
      (location.hash === '#/' || location.hash === '') &&
      !!document.querySelector('.orientation-content:not([hidden]) .startup-content:not([hidden]) .lounge-home') &&
      !(document.querySelector('[data-mobile-device]') && matchMedia('(orientation: portrait)').matches),
    )
  }, [auth.status, covered, current.page, identity, recovery])
  return (
    <MobileOrientation>
      <Layout page={current.page}>
        <div
          className="startup-content"
          hidden={covered}
          inert={covered}
          aria-hidden={covered || undefined}
        >
          {content}
        </div>
        {showNavigation && <LoadingScreen key={navigation.pending} navigation ready onComplete={navigation.finish} step={3} message="Opening your next screen…" error="" retry={navigation.finish} />}
        {showStartup && (
          <LoadingScreen
            ready={auth.status === 'ready'}
            onComplete={finishStartup}
            step={auth.step}
            message={auth.message}
            error={auth.status === 'error' ? auth.error : ''}
            retry={() => void auth.retry()}
          />
        )}
      </Layout>
    </MobileOrientation>
  )
}
