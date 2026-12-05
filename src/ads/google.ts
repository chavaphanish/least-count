import type { AdsConfig } from './config'

export type AdBreak = {
  type: 'browse'
  name: string
  beforeAd: () => void
  afterAd: () => void
  adBreakDone: (info?: { breakStatus?: string }) => void
}

type QueueEntry = AdBreak | { preloadAdBreaks: 'on'; onReady: () => void }
type GoogleWindow = Window & { adsbygoogle?: { push(entry: QueueEntry): unknown } }

export function loadGoogleAds(
  config: AdsConfig,
  onReady: (place: (placement: AdBreak) => void) => void,
  onError: (reason: string) => void,
) {
  const browser = window as GoogleWindow
  const script = document.createElement('script')
  script.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + config.publisher
  script.async = true
  script.crossOrigin = 'anonymous'
  script.dataset.adFrequencyHint = `${Math.max(30, config.intervalMs / 1000)}s`
  if (config.mode === 'test') script.dataset.adbreakTest = 'on'

  let pending = true
  const fail = (reason: string) => {
    if (!pending) return
    pending = false
    window.clearTimeout(timeout)
    script.remove()
    onError(reason)
  }
  const timeout = window.setTimeout(() => fail('sdk-timeout'), 10_000)
  script.onerror = () => fail('sdk-load-error')

  const push = (entry: QueueEntry) => (browser.adsbygoogle ??= [] as QueueEntry[]).push(entry)
  try {
    push({
      preloadAdBreaks: 'on',
      onReady: () => {
        if (!pending) return
        pending = false
        window.clearTimeout(timeout)
        onReady(push)
      },
    })
    document.head.append(script)
  } catch {
    fail('sdk-init-error')
  }
}
