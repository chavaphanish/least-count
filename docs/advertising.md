# Post-game interstitials

YAYDU offers a Google H5 Games Ads `browse` placement named `post_game_home` when the Lounge opens after Game Results. In Local Practice, **Return to Lounge** closes the results and clears the finished practice save. In multiplayer, players still acknowledge the results with **Return to Lobby**. Leaving that lobby for Home qualifies, as does going directly from Game Results to Home where the Home control is available. Continuing to another match ends the previous opportunity. A quit that ends a match produces no placement, including for the remaining player. The room only supplies completion and abandonment state. Each player's browser handles consent, eligibility and the placement independently of the room and its other players.

The provider preloads after consent so a missing ad can be skipped. There is no retry for a missed Home transition. The app never waits for Google to finish navigation or persist a game. Home must be visible when the placement is requested and when Google's `beforeAd` callback runs. On phones and tablets this also requires landscape. Google supplies and dismisses the fullscreen creative.

## Build configuration

Copy [the example environment file](../.env.example) to `.env.local` for local work or set the same variables in the Cloudflare build environment before running `npm run build`. These are public Vite build inputs.

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_ADS_MODE` | `disabled` | Use `test` for Google's mock ads or `production` for live ads. Missing or invalid modes disable the feature. |
| `VITE_ADS_PUBLISHER_ID` | Empty | Use the AdSense publisher ID in the form `ca-pub-` followed by 16 digits. |
| `VITE_ADS_ORIGIN` | Empty | Exact HTTPS origin for hosted test or production, with no path or trailing slash. Loopback HTTP test mode permits local development without this setting. |
| `VITE_ADS_PRODUCTION_APPROVED` | `false` | Set to `true` only after completing the production prerequisites below. |
| `VITE_ADS_MIN_INTERVAL_SECONDS` | `300` | Whole nonnegative seconds between placement requests per player and browser profile. A provider no-fill or error still consumes the interval. Google applies its own limits. |

The service claims placements using a same-origin browser lock and local storage. Its per-player ledger contains hashed keys for the player and matches and records timestamps. This persists deduplication and frequency across page reloads, tabs, and PWA restarts that share browser storage. Clearing site data resets the ledger. If storage or locks are unavailable, YAYDU skips the placement. Test and production ledgers are separate. Console events record SDK readiness, requests, display, completion outcomes, and recoverable failures without player IDs, match IDs, consent strings, or user data sent to an app logging backend.

## Consent and production activation

1. Obtain an approved AdSense account, verify the deployed site in AdSense, and apply for H5 Games Ads access. Confirm the publisher ID, the H5 placement and its allowed origin with Google. Publish the authorized `ads.txt` entry if required for the serving domain. [H5 Games Ads approval](https://developers.google.com/ad-placement/docs/signup)
2. Deploy the vendor-provided snippet for a Google-certified CMP that supports IAB TCF, including its synchronous `__tcfapi` stub before the app entry point. Configure Google Advertising Products in the CMP, publish the consent message, and provide the CMP's persistent means to reopen privacy choices and withdraw consent. Keep Google Auto ads and any other AdSense tag loader off on game routes. YAYDU loads the H5 tag itself. [Google CMP requirements](https://support.google.com/adsense/answer/13554116)
3. Publish the site's privacy notice and confirm regional requirements before enabling ads. Include which providers receive data, storage purposes, the ad deduplication ledger, retention and available privacy choices. YAYDU requires a loaded TCF decision and affirmative consent for Google (vendor 755) and TCF purposes 1, 3 and 4. Missing consent, refusal, withdrawal, an open CMP dialog, unknown applicability, a region where the CMP reports `gdprApplies: false`, and Global Privacy Control all suppress placements. Google evaluates the remaining TCF and provider rules. Guests' visitor-statistics checkbox has no role in consent for ads. [Google EU User Consent Policy](https://www.google.com/about/company/user-consent-policy/)
4. Verify on HTTPS staging with `VITE_ADS_MODE=test` and the staging origin. Test opt-in, refusal, withdrawal, a blocked CMP or ad script, and no-fill. Verify the Results-to-Home flow on desktop, Android Chrome, iOS Safari, and installed Android and iOS PWAs in landscape. Check a portrait transition and that starting a new game immediately after Home never results in a late placement. Confirm the approved origin and production privacy settings before switching to `production` and setting `VITE_ADS_PRODUCTION_APPROVED=true`.
5. To disable serving, set `VITE_ADS_MODE=disabled`, rebuild, and deploy. If an immediate stop is needed for already loaded sessions, also disable serving from the publisher account.

The web integration covers browsers and installed PWAs. Capacitor wrappers skip the web integration. Native store monetization requires Google's separate H5 WebView/Google Mobile Ads setup, native consent handling, and store review. [Google H5 WebView example](https://developers.google.com/ad-placement/docs/example)

## Automated checks

Run `npm test` and `npm run build` with the default configuration. To exercise the actual browser placement boundary with a local Google SDK stub, start Playwright with the test configuration below. The publisher value is a fixture used only with the intercepted SDK request.

```sh
VITE_ADS_MODE=test VITE_ADS_PUBLISHER_ID=ca-pub-1234567890123456 \
  npm run test:e2e -- e2e/ads.spec.ts
```

For manual loopback testing with Google's actual mock creatives, use an approved account's publisher ID. Confirm the tag carries `data-adbreak-test="on"` before testing. [Google test mode](https://developers.google.com/ad-placement/docs/test)
