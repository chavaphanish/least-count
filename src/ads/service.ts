import { Capacitor } from '@capacitor/core'
import { readAdsConfig } from './config'
import { hasAdConsent } from './consent'
import type { TcfApi } from './consent'
import { loadGoogleAds } from './google'
import type { AdBreak } from './google'

export type CompletedMatch = { mode: 'practice' | 'multiplayer'; id: string }

const config = readAdsConfig(import.meta.env, location.origin)
const supported = !!config && !Capacitor.isNativePlatform()
const storageKey = `yaydu:interstitials:${config?.mode}:v1`
const outcomes = new Set([
  'notReady', 'timeout', 'error', 'noAdPreloaded', 'frequencyCapped', 'ignored',
  'other', 'dismissed', 'viewed', 'invalid',
])
let listening = false
let consent = false
let loading = false
let place: ((placement: AdBreak) => void) | undefined
let busy = false

function log(event: string, status?: string) {
  console.info('[YAYDU ads]', event, status ?? '')
}

function mayServeAds() {
  return supported && navigator.onLine &&
    (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl !== true &&
    (config.localTest || consent)
}

/** Initialize only after consent. Load failures leave placements unavailable for this page. */
function prepareAds() {
  if (!supported) return
  const tcf = (window as Window & { __tcfapi?: TcfApi }).__tcfapi
  if (!config.localTest && !listening && typeof tcf === 'function') {
    listening = true
    try {
      tcf('addEventListener', 2, (data, success) => {
        consent = success === true && hasAdConsent(data)
        if (consent) prepareAds()
      })
    } catch {
      consent = false
      log('cmp-error')
    }
  }
  if (!mayServeAds() || loading) return
  loading = true
  loadGoogleAds(config, ready => { place = ready; log('sdk-ready') }, reason => log('unavailable', reason))
}

/** Claims are serialized across tabs. Storage failures skip the opportunity. */
function claim(matchKey: string, playerLedger: string) {
  if (!config) return false
  const now = Date.now()
  const ledger = JSON.parse(localStorage.getItem(playerLedger) ?? '{}') as Record<string, number>
  if (Object.hasOwn(ledger, matchKey) || (ledger.last !== undefined && now - ledger.last < config.intervalMs)) return false
  ledger[matchKey] = now
  ledger.last = now
  localStorage.setItem(playerLedger, JSON.stringify(ledger))
  return true
}

async function ledgerKey(parts: string[]) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(parts)))
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function offerInterstitial(match: CompletedMatch, playerId: string, onHome: () => boolean) {
  if (!supported || !mayServeAds() || !onHome()) return
  if (!place || !navigator.locks) {
    log('skipped', 'unavailable')
    return
  }
  try {
    const [matchKey, playerKey] = await Promise.all([
      ledgerKey([match.mode, match.id, playerId]),
      ledgerKey([playerId]),
    ])
    const playerLedger = `${storageKey}:${playerKey}`
    await navigator.locks.request(playerLedger, { ifAvailable: true }, lock => {
      if (!lock || busy || !place || !mayServeAds() || !onHome() || !claim(matchKey, playerLedger)) return
      busy = true
      let settled = false
      const done = (status: string) => {
        if (settled) return
        settled = true
        busy = false
        window.clearTimeout(watchdog)
        log('completed', status)
      }
      // A broken SDK must never leave a placement pending indefinitely.
      const watchdog = window.setTimeout(() => {
        place = undefined
        done('callback-timeout')
      }, 120_000)
      log('requested', match.mode)
      try {
        place({
          type: 'browse',
          name: 'post_game_home',
          beforeAd: () => {
            // Google reports a callback error if the original placement is no longer valid.
            if (settled || !onHome() || !mayServeAds()) throw new Error('Post-game placement expired')
            log('shown')
          },
          afterAd: () => log('closed'),
          adBreakDone: info => {
            const status = info?.breakStatus ?? ''
            done(outcomes.has(status) ? status : 'other')
          },
        })
      } catch {
        done('provider-error')
      }
    })
  } catch {
    log('skipped', 'placement-error')
  }
}

export const ads = { enabled: supported, prepare: prepareAds, offerInterstitial }
