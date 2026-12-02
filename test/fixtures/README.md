# Fixtures

| File | Origin |
|---|---|
| `error-missing-permission.json` | **Recorded live** 2026-12-02, `GET /{ig-user-id}/insights` and `?fields=business_discovery…` on graph.facebook.com v27.0 with a Unified-Login token lacking `instagram_manage_insights`. `fbtrace_id` redacted. |
| `error-story-not-enough-viewers.json` | Message text from Meta's media-insights reference (error code 10). Envelope assumed. |
| `account-total-value.json`, `account-time-series.json`, `account-demographics.json` | Shape from Meta's account-insights reference (`total_value` / `breakdowns` / `values`). Numbers invented. **Not recorded live.** |
| `media-feed.json`, `media-story-navigation.json` | Shape from Meta's media-insights reference. Numbers invented. **Not recorded live.** |
| `discover.json` | Shape from Meta's Business Discovery guide. Values invented. **Not recorded live.** |

No token, app secret or customer data in any file.
