# Insights & Business Discovery

Read-only commands added in 1.2.0: `insights account`, `insights media`, `insights stories`,
`insights audience`, `discover`. This page records **where every rule comes from**, what is still
unproven, and the data architecture (command → endpoint → params → JSON).

> **Status (2026-12-02): built from Meta's docs + stubbed HTTP; the happy paths are not verified live.**
> The only token available (Unified Login, system user) lacks `instagram_manage_insights`, so every
> insights and discovery call answers `(#10) Application does not have permission for this action`.
> That error path *is* verified live. See [Not verified live](#not-verified-live).

## 1. Sources

All pages read on 2026-12-02. Quotes are short excerpts as returned by the doc fetch; check the page
before relying on exact wording.

| # | Page |
|---|---|
| S1 | Insights overview — https://developers.facebook.com/docs/instagram-platform/insights |
| S2 | IG User insights reference — https://developers.facebook.com/docs/instagram-platform/api-reference/instagram-user/insights |
| S3 | IG Media insights reference — https://developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights |
| S4 | Business Discovery guide — https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/business-discovery |
| S5 | Business Discovery reference — https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/business_discovery |
| S6 | IG Media reference — https://developers.facebook.com/docs/instagram-platform/reference/instagram-media |
| S7 | IG User reference — https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user |
| S8 | IG User stories reference — https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/stories |
| S9 | Permissions reference — https://developers.facebook.com/docs/permissions |
| L  | Live probe 2026-12-02, graph.facebook.com v27.0, Unified-Login token of an internal test account (3 followers) |

### Permissions

| Feature | Unified Login (`graph.facebook.com`) | Instagram Login (`graph.instagram.com`) | Source |
|---|---|---|---|
| Account + media insights | `instagram_basic`, `instagram_manage_insights` | `instagram_business_basic`, `instagram_business_manage_insights` | S1, S2, S3 (same table on all three) |
| Live stories list | `instagram_basic` | `instagram_business_basic` | S6 (media node table); S8 only lists Facebook Login. **L: works today with `instagram_basic`** (`200 {"data":[]}`) |
| Business Discovery | `instagram_basic`, `instagram_manage_insights`, `pages_read_engagement` — **as documented for Facebook Login, unproven for Unified Login** | not available | S5 |

- For classic Facebook Login the insights pages add `pages_read_engagement` (S1–S3). For Unified Login
  they list only the two permissions above.
- Access level (S1): Standard Access covers accounts you own or manage; Advanced Access is needed to
  serve accounts you don't own or manage.
- S9 on `instagram_manage_insights`: "get access to insights for the Instagram account linked to a
  Facebook Page", allowed usage "to get metadata, data insights and story insights of an Instagram
  Business account"; listed dependencies: `instagram_basic`, `pages_read_engagement`, `pages_show_list`.
  Whether a Unified-Login configuration enforces those dependencies is not documented.
- A token only carries the permissions its Facebook Login for Business configuration had when the
  user logged in. Adding a permission = edit the configuration **and** log in again (`instacli auth setup`).
- `instacli auth setup --legacy` requests only `instagram_business_basic,instagram_business_content_publish`.
  For insights on Instagram Login, generate a token with `instagram_business_manage_insights` in the
  dashboard and store it with `instacli auth token --legacy`.

### Account insights — `GET /{ig-user-id}/insights` (S2)

| Claim | Quote / source |
|---|---|
| `metric` and `period` are required; `timeframe` for demographics | S2: "**Required for demographics-related metrics.**" |
| Interaction metrics use `period=day`; demographics use `period=lifetime` | S2 metrics table |
| `metric_type` is `total_value` or `time_series`; only `reach` (and deprecated `impressions`) support `time_series` | S2 metrics table |
| `since`/`until` are Unix timestamps, inclusive; default look-back 24 h | S2: "Assign UNIX timestamps to the `since` and `until` parameters to define a range." / "The API will only include data created within this range (inclusive)." / "If you do not include these parameters, the API will look back 24 hours." |
| Breakdowns only with `total_value`: `media_product_type`, `follow_type`, `contact_button_type`; demographics: `age`, `city`, `country`, `gender` | S2 |
| Unsupported breakdown → "unknown error" | S2, S3: "An unknown error has occurred." |
| `timeframe` values `this_month`, `this_week`; `last_14_days`, `last_30_days`, `last_90_days`, `prev_month` deprecated | S2: "will no longer be supported beginning with v20.0" |
| `impressions` is gone | S2: "Deprecated for v22.0+ and all versions April 21, 2025." |
| No data ≠ 0 | S2: "the API will return an empty data set instead of `0` for individual metrics." |
| Delay | S2: "Data used to calculate metrics may be delayed up to 48 hours." |
| Retention | S1: "User Metrics data is stored for up to 90 days." (not repeated in S2) |
| < 100 followers | S1: "Some metrics are not available on Instagram accounts with fewer than 100 followers." S2 names `follower_count` and `online_followers` ("are not available" / "on Instagram business or creator accounts with fewer than 100 followers.") and says of `follows_and_unfollows`: "Not returned if the IG User has less than 100 followers." |
| Demographics are truncated | S2: "Demographic metrics only return the top 45 performers." |

Metrics (S2): `reach`, `views`, `accounts_engaged`, `total_interactions`, `likes`, `comments`, `shares`,
`saves`, `replies`, `reposts`, `profile_links_taps`, `follows_and_unfollows`,
`follower_demographics`, `engaged_audience_demographics`.

### Media insights — `GET /{ig-media-id}/insights` (S3)

| Metric | FEED | REELS | STORY | In default set |
|---|:-:|:-:|:-:|---|
| `views` | x | x | x | all |
| `reach` | x | x | x | all |
| `total_interactions` | x | x | x | all |
| `shares` | x | x | x | all |
| `likes`, `comments`, `saved` | x | x | | FEED, REELS |
| `follows`, `profile_visits` | x | | x | FEED, STORY |
| `ig_reels_avg_watch_time`, `ig_reels_video_view_total_time` | | x | | REELS |
| `replies`, `navigation` | | | x | STORY |
| `link_clicks` | | | x | no — opt in via `--metrics` |
| `reposts` | x | x | x | no — opt in |
| `reels_skip_rate` | | x | | no — "in development" |
| `profile_activity` | x | | x | no — only useful with `--breakdown action_type` |
| `facebook_views`, `crossposted_views` | | | | no — error unless shared to Facebook |
| `total_comments`, `total_likes`, `total_views` | | | | no — S1: "These total metrics are only available for Instagram API with Facebook Login." |
| `impressions` | | | | no — deprecated for media created after 2024-07-02 |

| Claim | Quote / source |
|---|---|
| Period is fixed | S3: period is automatically `lifetime` and cannot be changed → instacli sends no `period` |
| Stories expire | S3: story metrics are available for 24 hours; S8: stories "are only available for 24 hours" |
| Small stories are hidden | S3 error code 10: "(#10) Not enough viewers for the media to show insights." (values below 5) |
| Story replies EU/JP | S3: `replies` returns 0 for stories created by users in Europe (since 2020-12-01) or Japan (since 2021-04-14) |
| Albums | S3: no insights for media **within** an album (the children). The album itself is a FEED media. |
| Organic only | S3: `comments`, `likes`, `views`, `total_interactions` exclude ad interactions |
| Retention | S3: media metrics data is stored for up to 2 years |
| Breakdowns | S3: `action_type` (only `profile_activity`), `story_navigation_action_type` (only `navigation`) |
| Which media is what | S6: `media_product_type` "Can be `AD`, `FEED`, `STORY` or `REELS`." — and S6 labels the field "Available for Instagram API with Facebook Login only." |

### Stories — `GET /{ig-user-id}/stories` (S8)

Returns the story media currently live. Not included: live video stories, and stories created by
resharing another story (S8).

### Business Discovery (S4, S5)

| Claim | Quote / source |
|---|---|
| Syntax | S5: `GET /<IG_USER_ID>?fields=business_discovery.username(<USERNAME>)`, with field expansion `{followers_count,media_count,media{…}}` |
| Login types | **Contradiction.** S4 says it is available with Facebook Login **and** Unified Login. S5: "Available for the Instagram API with Facebook Login." and requires a *Facebook User* access token. Neither mentions Instagram Login → not available there. |
| Account fields | S7 labels as public: `id`, `username`, `biography`, `website`, `followers_count`, `media_count` (also `alt_text`). `name`, `follows_count`, `profile_picture_url` are **not** labelled public. |
| Media fields | S6 labels as public: `id`, `caption`, `media_type`, `media_product_type`, `timestamp`, `permalink`, `media_url`, `thumbnail_url`, `comments_count`, `view_count` (Business Discovery only), `shortcode`, `username`, `children`. `like_count` is not labelled public in S6 but is used in the official example in S4/S5 (`media{comments_count,like_count,view_count}`). |
| `media_url` may be missing | S6: "Treat `media_url` as an optional field in your app and fall back to `permalink` or `thumbnail_url`" |
| Paging | S5: cursor based; "the response will not include `previous` or `next` fields" → build the next request from `cursors.after` |
| Age-gated accounts | S5: "Data about age-gated Instagram Business IG Users will not be returned." |
| Owner can hide counts | S6: "The media owner can disable showing likes, comments, views, reposts, and shares" |

`media.limit(N).after(CURSOR)` is generic Graph API field-expansion syntax; S4/S5 do not spell it out.

## 2. Open questions and contradictions

1. **Does Business Discovery work with a Unified-Login system-user token at all?** S4 says yes, S5
   says Facebook User token. Unproven until a token with the permissions exists.
2. **Can a Unified-Login configuration carry `pages_read_engagement`?** S5 requires it (for Facebook
   Login). If the configuration cannot hold it, and Meta insists on it, `discover` is dead on Unified Login.
3. **Is `(#10) Application does not have permission` only the missing permission?** Recorded live for
   both insights and discovery. The same text could also mean a missing app feature/access level.
   instacli reports `missing_permission` with Meta's raw error attached.
4. **Error shapes not in the docs and not reproducible yet** — mapped on a best-guess basis:
   fewer than 100 followers, expired story, unknown username in discovery, `since`/`until` wider than
   30 days. Each falls back to a generic code with Meta's message, so a wrong guess costs clarity,
   not correctness.
5. **Max range of `since`/`until`.** S2 documents none. A 30-day limit is known from older API
   versions (recollection, no source).
   instacli does not cap the range; it maps Meta's refusal to `range_too_large`.
6. **`total_value` over several days:** S2 only says it returns "a simple total". Assumed: one total
   for the whole range. Unverified.
7. **`follows_and_unfollows` without the `follow_type` breakdown:** unclear what the single number means.
8. **`media_product_type` / `caption` on Instagram Login:** S6 says Facebook Login only. instacli
   retries the lookup without it and infers the metric set from `media_type` (flagged in the output).
9. **Retention:** S1 says 90 days for user metrics; S2 does not mention it.

## 3. Data architecture

```
commands/insights.ts ─┐                       ┌─ lib/api.ts       getInsights / getMediaMeta / getStories /
commands/discover.ts ─┼─ lib/output.ts ───────┤                   getBusinessDiscovery (host by login_type)
                      │  runCommand: one       ├─ lib/insights.ts  pure: metric sets, params, shaping,
                      │  error path            │                   per-metric fallback
                      └────────────────────────┴─ lib/errors.ts    MetaApiError → stable error codes
```

- `lib/insights.ts` has no I/O; it is what the unit tests cover.
- `lib/api.ts` `request()` now throws `MetaApiError` (a plain `Error` with the same message plus
  Meta's `code`/`error_subcode`/`type`). Existing commands see the same message as before.
- Host and version come from the existing `apiBase(config)`: Unified → `graph.facebook.com/v27.0`,
  Instagram Login → `graph.instagram.com/v22.0`. Paths are identical on both.

### Commands

| Command | Requests | Params |
|---|---|---|
| `insights account [-m list] [-d N \| --since D [--until D]] [--breakdown B] [--series] [--json]` | `GET /{ig-user-id}/insights`, then `GET /{ig-user-id}` (username, follower count for the notice; failure ignored) | `metric=<list>&period=day&metric_type=total_value\|time_series&since=<unix>&until=<unix>[&breakdown=B]` |
| `insights media <id> [-m list] [-t feed\|reels\|story] [--breakdown B] [--json]` | `GET /{id}?fields=id,media_type,media_product_type,timestamp,permalink` (skipped with `-t`), then `GET /{id}/insights` | `metric=<set for the product type>[&breakdown=B]` — no `period` |
| `insights stories [-m list] [--append file] [--json]` | `GET /{ig-user-id}/stories?fields=…`, then one `GET /{story-id}/insights` per story, sequentially | STORY metric set |
| `insights audience [--of followers\|engaged] [--by age\|city\|country\|gender] [--timeframe this_month\|this_week] [--json]` | `GET /{ig-user-id}/insights`, then `GET /{ig-user-id}` | `metric=follower_demographics\|engaged_audience_demographics&period=lifetime&metric_type=total_value&timeframe=T&breakdown=B` |
| `discover <username> [-l N] [--after C] [--fields list] [--media-fields list] [--json]` | `GET /{ig-user-id}?fields=business_discovery.username(u){…,media.limit(N).after(C){…}}` | Unified Login only |

Defaults: `insights account` looks back 7 days. A bare date (`2026-11-01`) is UTC midnight.
`discover` accepts `name`, `@name` or a profile URL; `--limit 0` skips media.

Why these names: `insights` is the noun Meta and the Instagram app use, and the sub-commands mirror
the API's nodes. `audience` is separate from `account` because demographics need a different
`period`, a `timeframe` and exactly one breakdown — folding that into flags of `account` produced
invalid combinations. `discover` is top-level because it is about *other* accounts.

### Design rules

1. **Metric set by media product type.** An unsupported metric fails the whole request, so
   `insights media` first reads `media_product_type` and picks FEED / REELS / STORY.
   `CAROUSEL_ALBUM` is FEED. Without `media_product_type`: `VIDEO` → REELS, otherwise FEED, and the
   output carries `product_type_inferred: true` plus a notice.
2. **One bad metric must not cost the rest.** If the batched request fails for a reason that can be
   metric-specific, each metric is requested on its own; failures land in `unavailable[]`. Errors that
   hit every metric the same way (permission, token, rate limit, not found, not enough viewers) are
   not retried.
3. **`null` is not `0`.** Every requested metric has a key in `metrics`. A metric Meta left out is
   `null` and is listed in `unavailable[]` with code `no_data`.
4. **No client-side guessing of limits.** Follower minimums and range limits are not enforced
   locally; Meta decides, instacli translates. Below 100 followers a notice explains missing values.
5. **Errors are data.** With `--json`, failures are printed to **stdout** as `{ "ok": false, "error": … }`
   with exit code 1. Without `--json`: one line on stderr. Never a stack trace.

### JSON shapes

Every success has `ok: true`, `command`, `fetched_at`. Shapes are additive: new keys may appear,
existing ones keep their meaning.

`insights account --json`

```json
{
  "ok": true,
  "command": "insights account",
  "account": { "id": "1784…", "username": "example", "followers_count": 1234 },
  "range": { "since": "2026-11-25T12:00:00.000Z", "until": "2026-12-02T12:00:00.000Z" },
  "period": "day",
  "metric_type": "total_value",
  "metrics": { "reach": 224, "views": 900, "likes": 0, "saves": null },
  "breakdowns": {
    "reach": [ { "dimensions": { "media_product_type": "POST" }, "value": 124 } ]
  },
  "series": {},
  "unavailable": [ { "metric": "saves", "code": "no_data", "message": "…" } ],
  "notices": [ { "code": "data_delay", "message": "Insights data can be delayed by up to 48 hours." } ],
  "fetched_at": "2026-12-02T12:00:03.120Z"
}
```

With `--series`, `series.reach` is `[{ "end_time": "…", "value": 10 }, …]` and `metrics.reach` is
`null` (reach is unique accounts; daily values must not be summed).

`insights media <id> --json`

```json
{
  "ok": true,
  "command": "insights media",
  "media": {
    "id": "1790…",
    "media_type": "VIDEO",
    "media_product_type": "REELS",
    "timestamp": "2026-11-30T10:00:00+0000",
    "permalink": "https://www.instagram.com/reel/…/",
    "metrics": { "views": 321, "reach": 200, "likes": 12, "comments": 1, "shares": 0, "saved": 2,
                 "total_interactions": 15, "ig_reels_avg_watch_time": 4200, "ig_reels_video_view_total_time": 90000 },
    "breakdowns": {},
    "unavailable": []
  },
  "notices": [ { "code": "data_delay", "message": "…" } ],
  "fetched_at": "…"
}
```

`insights stories --json` — each entry is a media object as above **or** `{ id, timestamp, permalink, error }`:

```json
{
  "ok": true,
  "command": "insights stories",
  "account_id": "1784…",
  "count": 2,
  "stories": [
    { "id": "s1", "media_type": "IMAGE", "media_product_type": "STORY", "timestamp": "…",
      "metrics": { "views": 42, "reach": 40, "replies": 0, "shares": 1, "total_interactions": 1,
                   "follows": 0, "profile_visits": 2, "navigation": 25 },
      "breakdowns": {}, "unavailable": [] },
    { "id": "s2", "error": { "code": "story_not_enough_viewers", "message": "…" } }
  ],
  "notices": [ { "code": "stories_24h", "message": "…" } ],
  "fetched_at": "…"
}
```

`insights audience --json`

```json
{
  "ok": true,
  "command": "insights audience",
  "account": { "id": "1784…", "username": "example", "followers_count": 1234 },
  "metric": "follower_demographics",
  "by": "country",
  "timeframe": "this_month",
  "rows": [ { "key": "AT", "value": 310 }, { "key": "DE", "value": 40 } ],
  "notices": [ … ],
  "fetched_at": "…"
}
```

`discover <username> --json`

```json
{
  "ok": true,
  "command": "discover",
  "account": {
    "id": "1784…", "username": "example", "biography": "…", "website": "https://…",
    "followers_count": 267793, "media_count": 1205,
    "media": [ { "id": "1790…", "caption": "…", "media_type": "VIDEO", "media_product_type": "REELS",
                 "timestamp": "…", "permalink": "…", "media_url": "…",
                 "like_count": 5837, "comments_count": 50, "view_count": 7757 } ],
    "next_cursor": "QVFI…"
  },
  "fetched_at": "…"
}
```

`media_url`, `like_count`, `comments_count`, `view_count` can be absent on any media item (S6).
Next page: `instacli discover <username> --after <next_cursor>`.

### Errors

```json
{
  "ok": false,
  "error": {
    "code": "missing_permission",
    "message": "Meta refused the request (#10): the token lacks a permission this command needs. Required for login type \"unified\": instagram_basic, instagram_manage_insights.",
    "required_permissions": ["instagram_basic", "instagram_manage_insights"],
    "action": "Make sure the app's Facebook Login for Business configuration contains … then re-authorize: `instacli auth setup` …",
    "login_type": "unified",
    "meta": { "code": 10, "type": "OAuthException", "message": "(#10) Application does not have permission for this action", "fbtrace_id": "…" }
  }
}
```

Branch on `error.code`, never on the message.

| `error.code` | Trigger | Basis |
|---|---|---|
| `missing_permission` | Meta code 10 / 200 / 3 with "permission" in the message | **recorded live** (L) |
| `story_not_enough_viewers` | Meta code 10 + "Not enough viewers" | S3 (documented message) |
| `unsupported_login_type` | `discover` on Instagram Login; no request is sent | S4/S5 |
| `invalid_argument` | bad flags (both `--days` and `--since`, unknown type, bad username, …); no request is sent | local |
| `not_configured` | no `~/.instacli/config.json` | local |
| `token_invalid` | Meta code 190 | Graph API standard |
| `rate_limited` | Meta code 4, 17, 32, 613, 80002 | Graph API standard |
| `meta_unknown_error` | Meta code 1/2 or "unknown error" — documented cause: unsupported breakdown | S2/S3 |
| `not_found` | Meta code 100 with subcode 33 / "does not exist" — includes expired stories | **assumption** |
| `not_enough_followers` | message mentions "100 followers" | **assumption** |
| `range_too_large` | message mentions "30 days" and since/until | **assumption** |
| `user_not_found` | `discover`: Meta code 110 / "Invalid user id" / no `business_discovery` in the answer | **assumption** |
| `invalid_request` | any other Meta code 100 (e.g. metric not valid for this media; album children have no insights) | generic |
| `meta_error` | everything else from Meta, message passed through | generic |
| `internal_error` | anything that is not a Meta error | generic |

In `insights stories`, a per-story failure (`story_not_enough_viewers`, `not_found`, …) is stored on
that story and the command still exits 0. `missing_permission`, `token_invalid` and `rate_limited`
fail the whole command.

Notices (`notices[].code`): `data_delay`, `fewer_than_100_followers`, `product_type_inferred`,
`stories_24h`, `top_45`, `no_data`.

## 4. Keeping story metrics beyond 24 hours

Meta deletes access to a story's metrics when the story expires. The only way to keep them is to read
them while the story is live. `--append` writes one JSON line per live story per run:

```bash
# every 6 hours: at least one snapshot in the last hours of every story
0 */6 * * *  instacli insights stories --json --append ~/instagram/stories.jsonl >/dev/null
```

Each line: `{ "fetched_at", "account_id", "id", "timestamp", "metrics": {…}, … }` (or `error`).
The file is append-only; the **last line per `id`** is the final value:

```bash
jq -s 'group_by(.id) | map(max_by(.fetched_at))' ~/instagram/stories.jsonl
```

Once a day is the minimum: every story is seen exactly once, but a story posted shortly before
the run is captured almost empty and is gone by the next run. Every 6 hours loses at most the
final 6 hours of a story.

Not built: the `story_insights` webhook, which S1 limits to Facebook Login ("Only available for
Instagram API with Facebook Login.") and which needs a public endpoint.

## Not verified live

Needs a token that has the permissions (see [Permissions](#permissions)), then:

| Check | Command |
|---|---|
| Account metrics come back, `total_value` over 7 days | `instacli insights account --json` |
| Per-metric fallback: which default metrics does a small account refuse? | same; look at `unavailable[]` |
| FEED / carousel metric set is accepted | `instacli insights media <carousel-id> --json` |
| REELS metric set is accepted | `instacli insights media <reel-id> --json` |
| STORY metric set; error shape below 5 viewers | post a story, `instacli insights stories --json` |
| Expired story error shape | `instacli insights media <story-id> -t story --json` after 24 h |
| < 100 followers error shape | `instacli insights audience --json` on the 3-follower test account |
| Business Discovery with a system-user token (open question 1) | `instacli discover instagram --limit 3 --json` |
| Unknown username error shape | `instacli discover <nonexistent> --json` |

Record each new error shape as a fixture in `test/fixtures/` and replace the matching "assumption"
row above.

## Tests

`npm test` compiles `src` + `test` to `dist-test/` and runs `node --test` (no extra dependencies).
`test/cli.test.ts` drives the real commands through commander with a stubbed `node-fetch` and a
temporary `HOME`. Fixture origins: `test/fixtures/README.md`.
