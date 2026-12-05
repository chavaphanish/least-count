export type AdsConfig = {
  mode: 'test' | 'production'
  publisher: string
  intervalMs: number
  localTest: boolean
}

export function readAdsConfig(env: Record<string, unknown>, origin: string): AdsConfig | null {
  const mode = env.VITE_ADS_MODE
  if (mode !== 'test' && mode !== 'production') return null
  const publisher = env.VITE_ADS_PUBLISHER_ID
  if (typeof publisher !== 'string' || !/^ca-pub-\d{16}$/.test(publisher)) return null
  const localTest = mode === 'test' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
  if (!localTest && (!origin.startsWith('https://') || env.VITE_ADS_ORIGIN !== origin)) return null
  if (mode === 'production' && env.VITE_ADS_PRODUCTION_APPROVED !== 'true') return null

  const seconds = env.VITE_ADS_MIN_INTERVAL_SECONDS
  const interval = typeof seconds === 'string' && /^\d+$/.test(seconds) ? Number(seconds) : 300
  return { mode, publisher, intervalMs: Number.isSafeInteger(interval * 1000) ? interval * 1000 : 300_000, localTest }
}
