import { devices, expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createGame } from '../src/game/engine'
import { SESSION_KEY } from '../src/lib/session'
import { DEFAULT_ROOM_SETTINGS } from '../src/shared/multiplayer'
import type { RoomView } from '../src/shared/multiplayer'
import { mockLocalSession } from './local-session'

test.skip(process.env.VITE_ADS_MODE !== 'test', 'Run with Google Ads test mode configured')

const google = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?*'
const home = (page: Page) => page.getByRole('button', { name: 'Host a Game' })
const results = (page: Page) => page.locator('.round-summary')

async function mockGoogle(page: Page, failure?: 'blocked' | 'late') {
  const calls: string[] = []
  page.on('console', message => {
    if (message.text().startsWith('[mock ad]')) calls.push(message.text())
  })
  await page.route(google, route => failure === 'blocked' ? route.abort('blockedbyclient') : route.fulfill({
    contentType: 'application/javascript',
    body: `
      if (document.currentScript.dataset.adbreakTest !== 'on') throw new Error('Expected a test tag')
      const push = entry => {
        if (entry.preloadAdBreaks) entry.onReady()
        else {
          console.info('[mock ad]', entry.type, entry.name, location.hash,
            !!document.querySelector('.startup-content:not([hidden]) .lounge-home'))
          if (${failure === 'late'}) {
            window.addEventListener('mock-ad-display', () => {
              try { entry.beforeAd(); console.info('[mock ad] displayed') }
              catch { console.info('[mock ad] prevented') }
              finally { entry.adBreakDone({ breakStatus: 'error' }) }
            }, { once: true })
          } else entry.adBreakDone({ breakStatus: 'noAdPreloaded' })
        }
      }
      window.adsbygoogle.forEach(push)
      window.adsbygoogle = { push }
    `,
  }))
  return calls
}

async function seedPractice(page: Page, phase: 'game-over' | 'round-over', id: string) {
  const game = createGame(['You', 'Bot'])
  game.phase = phase
  game.deadline = null
  game.sevens = null
  game.result = { reason: 'exhaustion', winners: ['p0'], scores: [] }
  if (phase === 'game-over') {
    game.players[1].eliminated = true
    game.players[1].terminalHand = game.players[1].hand
    game.players[1].hand = []
  }
  const save = { ...game, localMatchId: id }
  await page.evaluate(({ key, save }) => sessionStorage.setItem(key, JSON.stringify(save)), { key: SESSION_KEY, save })
  await page.evaluate(() => history.replaceState({}, '', '#/game'))
  await page.reload()
  await expect(results(page)).toBeVisible()
}

test('practice claims one placement on Home and enforces the interval across reloads', async ({ page }) => {
  await mockLocalSession(page)
  const calls = await mockGoogle(page)
  await page.goto('/#/')
  await expect(home(page)).toBeVisible()
  await seedPractice(page, 'game-over', 'finished-one')
  expect(calls).toEqual([])
  await results(page).getByRole('button', { name: 'Return to Lounge' }).click()
  await expect(home(page)).toBeVisible()
  await expect.poll(() => calls.length).toBe(1)
  expect(calls[0]).toBe('[mock ad] browse post_game_home #/ true')
  await seedPractice(page, 'game-over', 'finished-two')
  await results(page).getByRole('button', { name: 'Return to Lounge' }).click()
  await expect(home(page)).toBeVisible()
  expect(calls).toHaveLength(1)

  // Advance the ledger timestamps past the cap and replay the first ID.
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(entry => entry.startsWith('yaydu:interstitials:test:v1:'))!
    const ledger = JSON.parse(localStorage.getItem(key)!)
    for (const entry of Object.keys(ledger)) ledger[entry] -= 301_000
    localStorage.setItem(key, JSON.stringify(ledger))
  })
  await seedPractice(page, 'game-over', 'finished-one')
  await results(page).getByRole('button', { name: 'Return to Lounge' }).click()
  await expect(home(page)).toBeVisible()
  expect(calls).toHaveLength(1)
  await seedPractice(page, 'game-over', 'finished-three')
  await results(page).getByRole('button', { name: 'Return to Lounge' }).click()
  await expect.poll(() => calls.length).toBe(2)
})

test('round advance and abandoning a practice match produce no placement', async ({ page }) => {
  await mockLocalSession(page)
  const calls = await mockGoogle(page)
  await page.goto('/#/')
  await seedPractice(page, 'round-over', 'unfinished')
  await results(page).getByRole('button', { name: 'Start Round 2' }).click()
  await expect(results(page)).toHaveCount(0)
  await page.getByRole('link', { name: 'Home', exact: true }).click()
  await expect(home(page)).toBeVisible()
  expect(calls).toEqual([])
})

test('a blocked Google script leaves the Results exit and Home usable', async ({ page }) => {
  await mockLocalSession(page)
  const calls = await mockGoogle(page, 'blocked')
  await page.goto('/#/')
  await seedPractice(page, 'game-over', 'blocked')
  await results(page).getByRole('button', { name: 'Return to Lounge' }).click()
  await expect(home(page)).toBeVisible()
  expect(calls).toEqual([])
})

test('a late provider callback cannot begin a placement after Home is left', async ({ page }) => {
  await mockLocalSession(page)
  const calls = await mockGoogle(page, 'late')
  await page.goto('/#/')
  await expect(home(page)).toBeVisible()
  await seedPractice(page, 'game-over', 'late')
  await results(page).getByRole('button', { name: 'Return to Lounge' }).click()
  await expect.poll(() => calls.length).toBe(1)
  await page.getByRole('link', { name: 'Local Practice' }).click()
  await page.evaluate(() => window.dispatchEvent(new Event('mock-ad-display')))
  await expect.poll(() => calls.at(-1)).toBe('[mock ad] prevented')
})

for (const device of ['iPhone 13', 'Pixel 7'] as const) {
  test.describe(device, () => {
    const { userAgent, deviceScaleFactor, isMobile, hasTouch } = devices[device]
    test.use({ userAgent, deviceScaleFactor, isMobile, hasTouch })
    test('a portrait Home transition does not replay an ad when rotated', async ({ page }) => {
      await mockLocalSession(page)
      const calls = await mockGoogle(page)
      await page.setViewportSize({ width: 844, height: 390 })
      await page.goto('/#/')
      await expect(home(page)).toBeVisible()
      await seedPractice(page, 'game-over', 'before-rotation')
      await page.setViewportSize({ width: 390, height: 844 })
      await expect(page.getByRole('dialog', { name: 'Rotate Your Phone' })).toBeVisible()
      await page.evaluate(() => { location.hash = '#/' })
      await expect(page).toHaveTitle(/Lounge/)
      await expect(page.locator('.navigation-loading')).toHaveCount(0)
      await page.setViewportSize({ width: 844, height: 390 })
      await expect(home(page)).toBeVisible()
      expect(calls).toEqual([])
    })
  })
}

async function mockRoom(page: Page, ownId: string, endedByQuit = false) {
  const members = ['guest:first', 'guest:second'].map((id, order) => ({
    id, order, displayName: order ? 'Second' : 'First', accountType: 'guest' as const,
    avatarUrl: null, connected: true, lastSeen: Date.now(), disconnectedAt: null,
    authExpiresAt: Date.now() + 100_000, left: endedByQuit && order === 0,
  }))
  const finished: RoomView = {
    id: 'test-room', code: 'ABC234', matchId: 'shared-match', hostId: 'guest:first', members,
    settings: DEFAULT_ROOM_SETTINGS, status: 'in-game', revision: 1, serverNow: Date.now(), endedByQuit,
    quitters: endedByQuit ? ['guest:first'] : [],
    game: { phase: 'game-over', round: 4, currentPlayerId: 'guest:second',
      players: members.map((member, index) => ({ ...member, cardCount: 0, score: index ? 0 : 100, eliminated: !index })),
      hand: [], indicator: { id: 'test', rank: 'A', suit: 'clubs' }, latestDiscard: [],
      pickup: [], drawCount: 0, deadline: null, penalty: 0, openingPenalty: false,
      canShow: false, result: { reason: 'exhaustion', winners: ['guest:second'], scores: [] },
      events: [], log: [],
    },
  }
  await page.route('**/api/config', route => route.fulfill({ json: { service: 'least-count', supabase: null, guestMultiplayerEnabled: true } }))
  await page.route('**/api/session', route => route.fulfill({ json: {
    user: { player: members.find(member => member.id === ownId) }, room: null,
  } }))
  await page.route('**/api/rooms/ABC234/join', route => route.fulfill({ json: finished }))
  await page.route('**/api/rooms/ABC234/ticket', route => route.fulfill({ json: { ticket: 'fixture' } }))
  await page.route('**/api/rooms/ABC234/leave', route => route.fulfill({ json: { ok: true } }))
  await page.routeWebSocket('**/api/rooms/ABC234/ws?*', socket => {
    socket.onMessage(message => {
      const outgoing = JSON.parse(String(message))
      if (outgoing.action?.type !== 'return-lobby') return
      socket.send(JSON.stringify({ type: 'state', room: {
        ...finished, game: null, status: 'waiting', revision: 2,
      } }))
      socket.send(JSON.stringify({ type: 'ack', requestId: outgoing.requestId }))
    })
  })
  await page.goto('/join/ABC234')
  await expect(results(page)).toBeVisible()
}

test('multiplayer preserves the lobby step and places independently on each player’s Home exit', async ({ page, context }) => {
  const second = await context.newPage()
  const firstCalls = await mockGoogle(page)
  const secondCalls = await mockGoogle(second)
  await Promise.all([mockRoom(page, 'guest:first'), mockRoom(second, 'guest:second')])
  for (const player of [page, second]) {
    await results(player).getByRole('button', { name: 'Return to Lobby' }).click()
    await expect(player.getByRole('heading', { name: 'Waiting lobby' })).toBeVisible()
  }
  expect(firstCalls).toEqual([])
  expect(secondCalls).toEqual([])
  await page.getByRole('button', { name: 'Leave Room' }).click()
  await expect(home(page)).toBeVisible()
  await expect.poll(() => firstCalls.length).toBe(1)
  expect(secondCalls).toEqual([])
  await second.getByRole('button', { name: 'Leave Room' }).click()
  await expect(home(second)).toBeVisible()
  await expect.poll(() => secondCalls.length).toBe(1)
})

test('an online match ended by abandonment has no placement even for the remaining player', async ({ page }) => {
  const calls = await mockGoogle(page)
  await mockRoom(page, 'guest:second', true)
  await page.getByRole('link', { name: 'Home', exact: true }).click()
  await expect(home(page)).toBeVisible()
  expect(calls).toEqual([])
})
