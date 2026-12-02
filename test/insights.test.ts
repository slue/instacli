import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACCOUNT_METRICS,
  MEDIA_METRICS,
  buildAccountParams,
  buildAudienceParams,
  buildDiscoveryFields,
  buildMediaParams,
  fetchMetricsResilient,
  followerNotice,
  missingMetrics,
  normalizeUsername,
  parseProductType,
  resolveProductType,
  resolveRange,
  shapeDiscovery,
  shapeInsights,
} from "../src/lib/insights";
import { CliError, MetaApiError } from "../src/lib/errors";
import accountTotal from "./fixtures/account-total-value.json";
import accountSeries from "./fixtures/account-time-series.json";
import demographics from "./fixtures/account-demographics.json";
import mediaFeed from "./fixtures/media-feed.json";
import storyNav from "./fixtures/media-story-navigation.json";
import discover from "./fixtures/discover.json";
import permError from "./fixtures/error-missing-permission.json";

const NOW = new Date("2026-12-02T12:00:00Z");
const NOW_S = Math.floor(NOW.getTime() / 1000);
const invalidArg = (e: unknown) => e instanceof CliError && e.structured.code === "invalid_argument";

// ---- metric-set selection

test("metric set follows media_product_type", () => {
  assert.deepEqual(resolveProductType({ media_product_type: "REELS", media_type: "VIDEO" }), {
    productType: "REELS",
    inferred: false,
  });
  assert.equal(resolveProductType({ media_product_type: "STORY", media_type: "IMAGE" }).productType, "STORY");
  assert.equal(resolveProductType({ media_product_type: "FEED", media_type: "CAROUSEL_ALBUM" }).productType, "FEED");
});

test("without media_product_type the set is inferred from media_type and flagged", () => {
  assert.deepEqual(resolveProductType({ media_type: "VIDEO" }), { productType: "REELS", inferred: true });
  assert.deepEqual(resolveProductType({ media_type: "IMAGE" }), { productType: "FEED", inferred: true });
  assert.deepEqual(resolveProductType({ media_product_type: "AD", media_type: "VIDEO" }), {
    productType: "FEED",
    inferred: true,
  });
});

test("metric sets never mix types and never contain deprecated/conditional metrics", () => {
  for (const set of Object.values(MEDIA_METRICS)) {
    for (const banned of ["impressions", "facebook_views", "crossposted_views", "total_views"]) {
      assert.ok(!set.includes(banned), banned);
    }
  }
  assert.ok(!MEDIA_METRICS.FEED.includes("replies"));
  assert.ok(!MEDIA_METRICS.FEED.includes("ig_reels_avg_watch_time"));
  assert.ok(!MEDIA_METRICS.REELS.includes("follows"));
  assert.ok(!MEDIA_METRICS.REELS.includes("profile_visits"));
  assert.ok(!MEDIA_METRICS.STORY.includes("likes"));
  assert.ok(!MEDIA_METRICS.STORY.includes("saved"));
  assert.ok(MEDIA_METRICS.STORY.includes("replies"));
  assert.ok(!ACCOUNT_METRICS.includes("impressions"));
});

test("--type accepts common spellings", () => {
  assert.equal(parseProductType("reel"), "REELS");
  assert.equal(parseProductType("Stories"), "STORY");
  assert.equal(parseProductType("feed"), "FEED");
  assert.throws(() => parseProductType("album"), invalidArg);
});

// ---- param building

test("range: default 7 days, --days, --since/--until, bare dates are UTC", () => {
  assert.deepEqual(resolveRange({}, NOW), { since: NOW_S - 7 * 86400, until: NOW_S });
  assert.deepEqual(resolveRange({ days: "30" }, NOW), { since: NOW_S - 30 * 86400, until: NOW_S });
  assert.deepEqual(resolveRange({ since: "2026-11-01", until: "2026-11-15" }, NOW), {
    since: 1793491200,
    until: 1794700800,
  });
  assert.deepEqual(resolveRange({ since: "1793491200" }, NOW), { since: 1793491200, until: NOW_S });
});

test("range: rejects contradictory or broken input", () => {
  assert.throws(() => resolveRange({ days: "3", since: "2026-11-01" }, NOW), invalidArg);
  assert.throws(() => resolveRange({ until: "2026-11-01" }, NOW), invalidArg);
  assert.throws(() => resolveRange({ since: "2026-11-15", until: "2026-11-01" }, NOW), invalidArg);
  assert.throws(() => resolveRange({ since: "yesterday" }, NOW), invalidArg);
  assert.throws(() => resolveRange({ days: "0" }, NOW), invalidArg);
  assert.throws(() => resolveRange({ days: "abc" }, NOW), invalidArg);
});

test("account params: total_value by default, time_series only for reach", () => {
  const range = { since: 100, until: 200 };
  assert.deepEqual(buildAccountParams({ metrics: ["reach", "views"], range }), {
    metric: "reach,views",
    period: "day",
    metric_type: "total_value",
    since: "100",
    until: "200",
  });
  assert.equal(
    buildAccountParams({ metrics: ["reach"], range, breakdown: "media_product_type" }).breakdown,
    "media_product_type"
  );
  assert.equal(buildAccountParams({ metrics: ["reach"], range, series: true }).metric_type, "time_series");
  assert.throws(() => buildAccountParams({ metrics: ["views"], range, series: true }), invalidArg);
  assert.throws(
    () => buildAccountParams({ metrics: ["reach"], range, series: true, breakdown: "follow_type" }),
    invalidArg
  );
});

test("audience params: lifetime + timeframe, deprecated timeframes rejected", () => {
  assert.deepEqual(buildAudienceParams({ of: "followers", by: "country", timeframe: "this_month" }), {
    metric: "follower_demographics",
    period: "lifetime",
    metric_type: "total_value",
    timeframe: "this_month",
    breakdown: "country",
  });
  assert.equal(
    buildAudienceParams({ of: "engaged", by: "age", timeframe: "this_week" }).metric,
    "engaged_audience_demographics"
  );
  assert.throws(() => buildAudienceParams({ of: "followers", by: "country", timeframe: "last_90_days" }), invalidArg);
  assert.throws(() => buildAudienceParams({ of: "fans", by: "country", timeframe: "this_month" }), invalidArg);
  assert.throws(() => buildAudienceParams({ of: "followers", by: "zip", timeframe: "this_month" }), invalidArg);
});

test("media params carry no period (Meta fixes it to lifetime)", () => {
  assert.deepEqual(buildMediaParams(["views", "reach"]), { metric: "views,reach" });
  assert.deepEqual(buildMediaParams(["navigation"], "story_navigation_action_type"), {
    metric: "navigation",
    breakdown: "story_navigation_action_type",
  });
});

test("discover: username normalisation and field expansion", () => {
  assert.equal(normalizeUsername("@BlueBottle"), "bluebottle");
  assert.equal(normalizeUsername("https://www.instagram.com/blue.bottle/?hl=de"), "blue.bottle");
  assert.throws(() => normalizeUsername("a){id},x"), invalidArg);
  assert.throws(() => normalizeUsername(""), invalidArg);

  assert.equal(
    buildDiscoveryFields({ username: "bluebottle", limit: 0 }),
    "business_discovery.username(bluebottle){id,username,biography,website,followers_count,media_count}"
  );
  assert.equal(
    buildDiscoveryFields({
      username: "bluebottle",
      limit: 5,
      after: "QVFIabc_-",
      userFields: ["followers_count"],
      mediaFields: ["id", "like_count"],
    }),
    "business_discovery.username(bluebottle){followers_count,media.limit(5).after(QVFIabc_-){id,like_count}}"
  );
  assert.throws(() => buildDiscoveryFields({ username: "x", limit: 500 }), invalidArg);
  assert.throws(() => buildDiscoveryFields({ username: "x", limit: 5, after: "a){b" }), invalidArg);
  assert.throws(() => buildDiscoveryFields({ username: "x", limit: 5, mediaFields: ["id}"] }), invalidArg);
});

// ---- output shaping

test("account total_value: numbers, breakdown rows, missing metric is null not 0", () => {
  const shaped = shapeInsights(accountTotal.data, ["reach", "views", "likes", "saves"]);
  assert.deepEqual(shaped.metrics, { reach: 224, views: 900, likes: 0, saves: null });
  assert.deepEqual(shaped.breakdowns.reach, [
    { dimensions: { media_product_type: "CAROUSEL_CONTAINER" }, value: 100 },
    { dimensions: { media_product_type: "POST" }, value: 124 },
  ]);
  assert.deepEqual(shaped.series, {});
  assert.deepEqual(
    missingMetrics(shaped, []).map((u) => [u.metric, u.code]),
    [["saves", "no_data"]]
  );
});

test("time series: daily points, no invented total (reach is not summable)", () => {
  const shaped = shapeInsights(accountSeries.data, ["reach"]);
  assert.equal(shaped.metrics.reach, null);
  assert.deepEqual(shaped.series.reach, [
    { end_time: "2026-11-29T08:00:00+0000", value: 10 },
    { end_time: "2026-11-30T08:00:00+0000", value: 14 },
  ]);
  assert.deepEqual(missingMetrics(shaped, []), []);
});

test("demographics: breakdown without a total value", () => {
  const shaped = shapeInsights(demographics.data, ["follower_demographics"]);
  assert.equal(shaped.metrics.follower_demographics, null);
  assert.equal(shaped.breakdowns.follower_demographics.length, 2);
  assert.deepEqual(shaped.breakdowns.follower_demographics[1], { dimensions: { country: "AT" }, value: 310 });
});

test("media lifetime values and story navigation breakdown", () => {
  assert.deepEqual(shapeInsights(mediaFeed.data, ["views", "reach", "likes"]).metrics, {
    views: 321,
    reach: 200,
    likes: 12,
  });
  const nav = shapeInsights(storyNav.data, ["navigation"]);
  assert.equal(nav.metrics.navigation, 25);
  assert.equal(nav.breakdowns.navigation[0].dimensions.story_navigation_action_type, "tap_forward");
});

test("empty data set → every requested metric null and reported", () => {
  const shaped = shapeInsights([], ["reach", "views"]);
  assert.deepEqual(shaped.metrics, { reach: null, views: null });
  assert.equal(missingMetrics(shaped, []).length, 2);
  assert.deepEqual(shapeInsights(undefined, ["reach"]).metrics, { reach: null });
});

test("discover output: account fields flat, media list, next cursor", () => {
  const out = shapeDiscovery(discover);
  assert.equal(out.username, "example");
  assert.equal(out.followers_count, 267793);
  assert.equal(out.media.length, 1);
  assert.equal(out.media[0].view_count, 7757);
  assert.equal(out.next_cursor, "QVFIAFTER");
  assert.equal(shapeDiscovery({ business_discovery: { id: "1" } }).next_cursor, null);
  assert.throws(
    () => shapeDiscovery({ id: "1" }),
    (e) => e instanceof CliError && e.structured.code === "user_not_found"
  );
});

test("follower notice only below 100", () => {
  assert.equal(followerNotice(3)?.code, "fewer_than_100_followers");
  assert.equal(followerNotice(100), undefined);
  assert.equal(followerNotice(undefined), undefined);
});

// ---- resilient fetch

const ctx = { feature: "media_insights" as const, loginType: "unified" as const };

test("one unsupported metric does not cost the others", async () => {
  const calls: string[][] = [];
  const res = await fetchMetricsResilient(
    ["views", "bogus", "reach"],
    async (m) => {
      calls.push(m);
      if (m.includes("bogus")) {
        throw new MetaApiError({ message: "(#100) metric[1] must be one of the following values: …", code: 100 });
      }
      return { data: m.map((name) => ({ name, values: [{ value: 1 }] })) };
    },
    ctx
  );
  assert.deepEqual(calls, [["views", "bogus", "reach"], ["views"], ["bogus"], ["reach"]]);
  assert.deepEqual(res.data.map((d) => d.name), ["views", "reach"]);
  assert.deepEqual(res.unavailable.map((u) => [u.metric, u.code]), [["bogus", "invalid_request"]]);
});

test("permission errors are not retried per metric", async () => {
  let calls = 0;
  await assert.rejects(
    fetchMetricsResilient(
      ["views", "reach"],
      async () => {
        calls++;
        throw new MetaApiError(permError.error);
      },
      ctx
    ),
    MetaApiError
  );
  assert.equal(calls, 1);
});

test("if every metric fails the original error surfaces", async () => {
  await assert.rejects(
    fetchMetricsResilient(
      ["a", "b"],
      async () => {
        throw new MetaApiError({ message: "(#100) nope", code: 100 });
      },
      ctx
    ),
    /nope/
  );
});
