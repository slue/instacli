/**
 * Pure helpers for the insights / discover commands: metric sets, request
 * parameters and output shaping. No I/O here — everything is unit-tested.
 * Sources for every constant: docs/insights.md.
 */
import { CliError, MetaApiError, toStructuredError, Feature } from "./errors";
import { LoginType } from "./config";
import { Notice } from "./output";

// ---------------------------------------------------------------- metric sets

export type ProductType = "FEED" | "REELS" | "STORY";

/**
 * Default metrics per media product type. Requesting a metric the product type
 * does not support fails the whole request, so the set is chosen by type.
 * Left out on purpose: `impressions` (deprecated), `facebook_views` /
 * `crossposted_views` (error unless shared to Facebook), `total_*` (Facebook
 * Login only), `profile_activity` (only useful with its breakdown).
 */
export const MEDIA_METRICS: Record<ProductType, string[]> = {
  FEED: [
    "views",
    "reach",
    "likes",
    "comments",
    "shares",
    "saved",
    "total_interactions",
    "follows",
    "profile_visits",
  ],
  REELS: [
    "views",
    "reach",
    "likes",
    "comments",
    "shares",
    "saved",
    "total_interactions",
    "ig_reels_avg_watch_time",
    "ig_reels_video_view_total_time",
  ],
  STORY: [
    "views",
    "reach",
    "replies",
    "shares",
    "total_interactions",
    "follows",
    "profile_visits",
    "navigation",
  ],
};

/** Account interaction metrics (period=day, metric_type=total_value). */
export const ACCOUNT_METRICS = [
  "reach",
  "views",
  "accounts_engaged",
  "total_interactions",
  "likes",
  "comments",
  "shares",
  "saves",
  "replies",
  "reposts",
  "profile_links_taps",
  "follows_and_unfollows",
];

/** Only these support metric_type=time_series (`impressions` is deprecated). */
export const TIME_SERIES_METRICS = ["reach"];

export const AUDIENCE_METRICS = {
  followers: "follower_demographics",
  engaged: "engaged_audience_demographics",
} as const;
export const AUDIENCE_BREAKDOWNS = ["age", "city", "country", "gender"];
/** The other timeframes (last_14_days, …) are deprecated since v20.0. */
export const AUDIENCE_TIMEFRAMES = ["this_month", "this_week"];

function invalid(message: string): CliError {
  return new CliError({ code: "invalid_argument", message });
}

export function parseList(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const items = value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (items.length === 0) throw invalid("Empty list given.");
  return items;
}

export function parseProductType(value: string): ProductType {
  const v = value.trim().toUpperCase();
  if (v === "REEL") return "REELS";
  if (v === "STORIES") return "STORY";
  if (v === "FEED" || v === "REELS" || v === "STORY") return v;
  throw invalid(`Unknown media type "${value}". Use feed, reels or story.`);
}

/**
 * Which metric set a media object gets. `media_product_type` decides; it is
 * documented as "Facebook Login only", so on Instagram Login it may be missing —
 * then fall back to media_type (VIDEO → REELS, everything else → FEED).
 * AD has no organic insights set of its own and is treated as FEED.
 */
export function resolveProductType(media: {
  media_product_type?: string;
  media_type?: string;
}): { productType: ProductType; inferred: boolean } {
  const p = (media.media_product_type || "").toUpperCase();
  if (p === "REELS" || p === "STORY" || p === "FEED") {
    return { productType: p, inferred: false };
  }
  if (p === "AD") return { productType: "FEED", inferred: true };
  return {
    productType: (media.media_type || "").toUpperCase() === "VIDEO" ? "REELS" : "FEED",
    inferred: true,
  };
}

// ------------------------------------------------------------------- ranges

export interface Range {
  since: number;
  until: number;
}

function parseTime(value: string, flag: string): number {
  if (/^\d{9,10}$/.test(value)) return parseInt(value, 10);
  // A bare date is taken as UTC midnight, so results don't depend on the host TZ.
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) {
    throw invalid(`${flag}: "${value}" is not a date (use YYYY-MM-DD, ISO 8601 or a Unix timestamp).`);
  }
  return Math.floor(ms / 1000);
}

/** --days N (default 7) or --since/--until; `now` is injectable for tests. */
export function resolveRange(
  opts: { days?: string; since?: string; until?: string },
  now: Date = new Date()
): Range {
  const nowS = Math.floor(now.getTime() / 1000);
  if (opts.days !== undefined && (opts.since !== undefined || opts.until !== undefined)) {
    throw invalid("Use either --days or --since/--until, not both.");
  }
  if (opts.since === undefined && opts.until !== undefined) {
    throw invalid("--until needs --since.");
  }
  if (opts.since !== undefined) {
    const since = parseTime(opts.since, "--since");
    const until = opts.until !== undefined ? parseTime(opts.until, "--until") : nowS;
    if (since >= until) throw invalid("--since must be before --until.");
    return { since, until };
  }
  const days = opts.days === undefined ? 7 : Number(opts.days);
  if (!Number.isInteger(days) || days < 1) throw invalid("--days must be a whole number ≥ 1.");
  return { since: nowS - days * 86400, until: nowS };
}

// ------------------------------------------------------------ request params

export function buildAccountParams(o: {
  metrics: string[];
  range: Range;
  breakdown?: string;
  series?: boolean;
}): Record<string, string> {
  if (o.series) {
    const bad = o.metrics.filter((m) => !TIME_SERIES_METRICS.includes(m));
    if (bad.length) {
      throw invalid(
        `--series only works for: ${TIME_SERIES_METRICS.join(", ")} (not: ${bad.join(", ")}).`
      );
    }
    if (o.breakdown) throw invalid("--breakdown cannot be combined with --series.");
  }
  const params: Record<string, string> = {
    metric: o.metrics.join(","),
    period: "day",
    metric_type: o.series ? "time_series" : "total_value",
    since: String(o.range.since),
    until: String(o.range.until),
  };
  if (o.breakdown) params.breakdown = o.breakdown;
  return params;
}

export function buildAudienceParams(o: {
  of: string;
  by: string;
  timeframe: string;
}): Record<string, string> {
  const metric = (AUDIENCE_METRICS as Record<string, string>)[o.of];
  if (!metric) throw invalid(`--of must be one of: ${Object.keys(AUDIENCE_METRICS).join(", ")}.`);
  if (!AUDIENCE_BREAKDOWNS.includes(o.by)) {
    throw invalid(`--by must be one of: ${AUDIENCE_BREAKDOWNS.join(", ")}.`);
  }
  if (!AUDIENCE_TIMEFRAMES.includes(o.timeframe)) {
    throw invalid(`--timeframe must be one of: ${AUDIENCE_TIMEFRAMES.join(", ")}.`);
  }
  return {
    metric,
    period: "lifetime",
    metric_type: "total_value",
    timeframe: o.timeframe,
    breakdown: o.by,
  };
}

export function buildMediaParams(metrics: string[], breakdown?: string): Record<string, string> {
  const params: Record<string, string> = { metric: metrics.join(",") };
  if (breakdown) params.breakdown = breakdown;
  return params;
}

/** Doc-backed "public" fields only; an unsupported field fails the whole request. */
export const DISCOVER_USER_FIELDS = [
  "id",
  "username",
  "biography",
  "website",
  "followers_count",
  "media_count",
];
export const DISCOVER_MEDIA_FIELDS = [
  "id",
  "caption",
  "media_type",
  "media_product_type",
  "timestamp",
  "permalink",
  "media_url",
  "like_count",
  "comments_count",
  "view_count",
];

export function normalizeUsername(input: string): string {
  let u = input.trim();
  const m = u.match(/instagram\.com\/([^/?#]+)/i);
  if (m) u = m[1];
  u = u.replace(/^@/, "");
  if (!/^[A-Za-z0-9._]{1,30}$/.test(u)) {
    throw invalid(`"${input}" is not a valid Instagram username.`);
  }
  return u.toLowerCase();
}

/** `business_discovery.username(x){…,media.limit(n).after(c){…}}` */
export function buildDiscoveryFields(o: {
  username: string;
  limit: number;
  after?: string;
  userFields?: string[];
  mediaFields?: string[];
}): string {
  if (!Number.isInteger(o.limit) || o.limit < 0 || o.limit > 100) {
    throw invalid("--limit must be a whole number between 0 and 100.");
  }
  if (o.after !== undefined && !/^[A-Za-z0-9_\-=]+$/.test(o.after)) {
    throw invalid("--after is not a valid cursor.");
  }
  const fieldRe = /^[a-z_]+$/;
  const user = o.userFields ?? DISCOVER_USER_FIELDS;
  const media = o.mediaFields ?? DISCOVER_MEDIA_FIELDS;
  for (const f of [...user, ...media]) {
    if (!fieldRe.test(f)) throw invalid(`"${f}" is not a valid field name.`);
  }
  const parts = [...user];
  if (o.limit > 0) {
    const cursor = o.after ? `.after(${o.after})` : "";
    parts.push(`media.limit(${o.limit})${cursor}{${media.join(",")}}`);
  }
  return `business_discovery.username(${o.username}){${parts.join(",")}}`;
}

// ------------------------------------------------------------ output shaping

export interface BreakdownRow {
  dimensions: Record<string, string>;
  value: number;
}
export interface ShapedInsights {
  /** One number per metric; null when Meta returned no value for it. */
  metrics: Record<string, number | null>;
  breakdowns: Record<string, BreakdownRow[]>;
  series: Record<string, Array<{ end_time: string; value: number }>>;
}

/**
 * Flatten Meta's insights payload (`data[]` with `total_value` and/or `values`)
 * into stable maps. Every requested metric gets a key in `metrics`; a metric
 * Meta left out ("empty data set instead of 0") is null, never 0.
 */
export function shapeInsights(data: any[] | undefined, requested: string[]): ShapedInsights {
  const out: ShapedInsights = { metrics: {}, breakdowns: {}, series: {} };
  for (const m of requested) out.metrics[m] = null;

  for (const item of data || []) {
    const name: string = item.name;
    if (!name) continue;
    const total = item.total_value;
    const values: any[] = Array.isArray(item.values) ? item.values : [];

    if (total && typeof total.value === "number") {
      out.metrics[name] = total.value;
    } else if (values.length === 1 && typeof values[0].value === "number") {
      out.metrics[name] = values[0].value;
    } else if (!(name in out.metrics)) {
      out.metrics[name] = null;
    }

    if (values.length > 1) {
      out.series[name] = values
        .filter((v) => typeof v.value === "number")
        .map((v) => ({ end_time: v.end_time, value: v.value }));
    }

    const rows: BreakdownRow[] = [];
    for (const b of total?.breakdowns || []) {
      const keys: string[] = b.dimension_keys || [];
      for (const r of b.results || []) {
        const dimensions: Record<string, string> = {};
        keys.forEach((k, i) => (dimensions[k] = String((r.dimension_values || [])[i])));
        rows.push({ dimensions, value: r.value });
      }
    }
    if (rows.length) out.breakdowns[name] = rows;
  }
  return out;
}

export interface Unavailable {
  metric: string;
  code: string;
  message: string;
}

/**
 * Fetch several metrics in one request; if Meta rejects the batch for a reason
 * that can be specific to one metric (unsupported for this media, in
 * development, …), retry one by one so a single bad metric does not cost the
 * rest. Account-wide failures (permission, token, rate limit, not found) are
 * thrown unchanged — they would fail every single request the same way.
 */
export async function fetchMetricsResilient(
  metrics: string[],
  fetcher: (metrics: string[]) => Promise<{ data?: any[] }>,
  ctx: { feature: Feature; loginType: LoginType }
): Promise<{ data: any[]; unavailable: Unavailable[] }> {
  const GLOBAL = new Set([
    "missing_permission",
    "token_invalid",
    "rate_limited",
    "not_found",
    "story_not_enough_viewers",
    "range_too_large",
  ]);
  try {
    const res = await fetcher(metrics);
    return { data: res.data || [], unavailable: [] };
  } catch (err) {
    if (!(err instanceof MetaApiError) || metrics.length === 1) throw err;
    if (GLOBAL.has(toStructuredError(err, ctx).code)) throw err;

    const data: any[] = [];
    const unavailable: Unavailable[] = [];
    for (const metric of metrics) {
      try {
        const res = await fetcher([metric]);
        data.push(...(res.data || []));
      } catch (single) {
        const s = toStructuredError(single, ctx);
        if (GLOBAL.has(s.code)) throw single;
        unavailable.push({ metric, code: s.code, message: s.meta?.message || s.message });
      }
    }
    if (data.length === 0) throw err;
    return { data, unavailable };
  }
}

/** Metrics that came back without a value → listed so agents don't read null as 0. */
export function missingMetrics(shaped: ShapedInsights, unavailable: Unavailable[]): Unavailable[] {
  const known = new Set(unavailable.map((u) => u.metric));
  const extra: Unavailable[] = [];
  for (const [metric, value] of Object.entries(shaped.metrics)) {
    if (value === null && !known.has(metric) && !(metric in shaped.series)) {
      extra.push({
        metric,
        code: "no_data",
        message: "Meta returned no value (data missing or not yet available; never reported as 0).",
      });
    }
  }
  return [...unavailable, ...extra];
}

export const NOTICE_DELAY: Notice = {
  code: "data_delay",
  message: "Insights data can be delayed by up to 48 hours.",
};

export function followerNotice(followers: number | undefined): Notice | undefined {
  if (typeof followers !== "number" || followers >= 100) return undefined;
  return {
    code: "fewer_than_100_followers",
    message:
      `The account has ${followers} followers. Meta withholds some account metrics ` +
      "(demographics, follows) below 100 followers — missing values are expected.",
  };
}

export interface DiscoverResult {
  id?: string;
  username?: string;
  biography?: string;
  website?: string;
  followers_count?: number;
  media_count?: number;
  media: any[];
  next_cursor: string | null;
  [key: string]: unknown;
}

export function shapeDiscovery(raw: any): DiscoverResult {
  const bd = raw?.business_discovery;
  if (!bd) {
    throw new CliError({
      code: "user_not_found",
      message: "Meta returned no business_discovery data for this username.",
    });
  }
  const { media, ...account } = bd;
  return {
    ...account,
    media: media?.data || [],
    next_cursor: media?.paging?.cursors?.after ?? null,
  };
}
