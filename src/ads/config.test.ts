import { describe, expect, it } from 'vitest'
import { readAdsConfig } from './config'
import { hasAdConsent } from './consent'

const origin = 'https://games.example'
const production = {
  VITE_ADS_MODE: 'production',
  VITE_ADS_PUBLISHER_ID: 'ca-pub-1234567890123456',
  VITE_ADS_ORIGIN: origin,
  VITE_ADS_PRODUCTION_APPROVED: 'true',
}

describe('advertising configuration', () => {
  it('fails closed on missing approval, publisher, or exact production origin', () => {
    expect(readAdsConfig({}, origin)).toBeNull()
    expect(readAdsConfig({ ...production, VITE_ADS_PRODUCTION_APPROVED: 'false' }, origin)).toBeNull()
    expect(readAdsConfig({ ...production, VITE_ADS_PUBLISHER_ID: 'invalid' }, origin)).toBeNull()
    expect(readAdsConfig(production, 'https://preview.example')).toBeNull()
  })

  it('defaults to five minutes and accepts a whole-second interval', () => {
    expect(readAdsConfig(production, origin)?.intervalMs).toBe(300_000)
    expect(readAdsConfig({ ...production, VITE_ADS_MIN_INTERVAL_SECONDS: '-10' }, origin)?.intervalMs).toBe(300_000)
    expect(readAdsConfig({ ...production, VITE_ADS_MIN_INTERVAL_SECONDS: '60' }, origin)?.intervalMs).toBe(60_000)
  })

  it('limits consent-free Google test mode to loopback', () => {
    const test = { ...production, VITE_ADS_MODE: 'test' }
    expect(readAdsConfig(test, origin)?.localTest).toBe(false)
    expect(readAdsConfig(test, 'http://127.0.0.1:5173')?.localTest).toBe(true)
    expect(readAdsConfig(test, 'http://127.0.0.1.example:5173')).toBeNull()
  })
})

describe('TCF advertising consent', () => {
  const accepted = {
    gdprApplies: true,
    cmpStatus: 'loaded',
    eventStatus: 'useractioncomplete',
    tcString: 'test-only',
    purpose: { consents: { 1: true, 3: true, 4: true } },
    vendor: { consents: { 755: true } },
  }

  it('requires affirmative Google vendor, storage and personalization consent', () => {
    expect(hasAdConsent(accepted)).toBe(true)
    expect(hasAdConsent({ ...accepted, gdprApplies: false })).toBe(false)
    expect(hasAdConsent({ ...accepted, eventStatus: 'cmpuishown' })).toBe(false)
    expect(hasAdConsent({ ...accepted, tcString: '' })).toBe(false)
    expect(hasAdConsent({ ...accepted, purpose: { consents: { 1: true, 3: true } } })).toBe(false)
    expect(hasAdConsent({ ...accepted, vendor: { consents: { 755: false } } })).toBe(false)
  })
})
