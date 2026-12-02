/**
 * End-to-end through commander with a stubbed node-fetch and a throw-away HOME:
 * proves the wiring (hosts, URLs, params, JSON envelope, exit code) without
 * touching Meta or the real ~/.instacli.
 */
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import accountTotal from "./fixtures/account-total-value.json";
import mediaFeed from "./fixtures/media-feed.json";
import storyNav from "./fixtures/media-story-navigation.json";
import discover from "./fixtures/discover.json";
import permError from "./fixtures/error-missing-permission.json";
import viewersError from "./fixtures/error-story-not-enough-viewers.json";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "instacli-test-"));
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;

type Route = (url: URL) => unknown | undefined;
let routes: Route[] = [];
const requested: URL[] = [];

// Must be in place before src/lib/api is loaded.
const fetchPath = require.resolve("node-fetch");
const fakeFetch = async (input: string) => {
  const url = new URL(input);
  requested.push(url);
  for (const r of routes) {
    const body = r(url);
    if (body instanceof Error) throw body;
    if (body !== undefined) return { json: async () => body };
  }
  return { json: async () => ({ error: { message: `no stub for ${url.pathname}`, code: 1 } }) };
};
require.cache[fetchPath] = {
  id: fetchPath,
  filename: fetchPath,
  loaded: true,
  exports: Object.assign(fakeFetch, { default: fakeFetch }),
} as unknown as NodeJS.Module;

function writeConfig(loginType: "unified" | "instagram"): void {
  fs.mkdirSync(path.join(HOME, ".instacli"), { recursive: true });
  fs.writeFileSync(
    path.join(HOME, ".instacli", "config.json"),
    JSON.stringify({
      login_type: loginType,
      app_id: "1",
      app_secret: "s",
      access_token: "TESTTOKEN",
      ig_user_id: "1784",
      token_expires_at: null,
    })
  );
}

async function run(...args: string[]): Promise<{ out: any; raw: string; exitCode: number }> {
  const { Command } = require("commander");
  const { registerInsightsCommands } = require("../src/commands/insights");
  const { registerDiscoverCommand } = require("../src/commands/discover");
  const program = new Command();
  registerInsightsCommands(program);
  registerDiscoverCommand(program);

  const lines: string[] = [];
  const origLog = console.log;
  const origErr = console.error;
  console.log = (...a: unknown[]) => void lines.push(a.join(" "));
  console.error = (...a: unknown[]) => void lines.push(a.join(" "));
  process.exitCode = 0;
  try {
    await program.parseAsync(["node", "instacli", ...args]);
  } finally {
    console.log = origLog;
    console.error = origErr;
  }
  const exitCode = Number(process.exitCode ?? 0);
  process.exitCode = 0;
  const raw = lines.join("\n");
  let out: any;
  try {
    out = JSON.parse(raw);
  } catch {
    out = undefined;
  }
  return { out, raw, exitCode };
}

const me = (u: URL) =>
  u.pathname === "/v27.0/1784" && !u.searchParams.get("fields")?.startsWith("business_discovery")
    ? { id: "1784", username: "tester", followers_count: 3 }
    : undefined;

before(() => writeConfig("unified"));
beforeEach(() => {
  routes = [];
  requested.length = 0;
  writeConfig("unified");
});

test("insights account --json: request params and envelope", async () => {
  routes = [(u) => (u.pathname === "/v27.0/1784/insights" ? accountTotal : undefined), me];
  const { out, exitCode } = await run("insights", "account", "--metrics", "reach,views,likes,saves", "--days", "3", "--json");
  assert.equal(exitCode, 0);
  const q = requested[0].searchParams;
  assert.equal(requested[0].host, "graph.facebook.com");
  assert.equal(q.get("metric"), "reach,views,likes,saves");
  assert.equal(q.get("period"), "day");
  assert.equal(q.get("metric_type"), "total_value");
  assert.equal(Number(q.get("until")) - Number(q.get("since")), 3 * 86400);
  assert.equal(out.ok, true);
  assert.equal(out.command, "insights account");
  assert.deepEqual(out.metrics, { reach: 224, views: 900, likes: 0, saves: null });
  assert.deepEqual(out.unavailable.map((u: any) => u.metric), ["saves"]);
  assert.deepEqual(out.account, { id: "1784", username: "tester", followers_count: 3 });
  assert.deepEqual(out.notices.map((n: any) => n.code), ["data_delay", "fewer_than_100_followers"]);
  assert.ok(!JSON.stringify(out).includes("TESTTOKEN"));
});

test("missing permission: structured JSON on stdout, exit 1, no stack trace, no token", async () => {
  routes = [() => permError];
  const { out, raw, exitCode } = await run("insights", "account", "--json");
  assert.equal(exitCode, 1);
  assert.equal(out.ok, false);
  assert.equal(out.error.code, "missing_permission");
  assert.deepEqual(out.error.required_permissions, ["instagram_basic", "instagram_manage_insights"]);
  assert.ok(!raw.includes("    at "));
  assert.ok(!raw.includes("TESTTOKEN"));
  assert.equal(requested.length, 1);
});

test("without --json the error is one readable line with the code", async () => {
  routes = [() => permError];
  const { raw, exitCode } = await run("insights", "account");
  assert.equal(exitCode, 1);
  assert.match(raw, /Error \[missing_permission\]/);
  assert.match(raw, /instagram_manage_insights/);
});

test("insights media: metric set follows the looked-up product type", async () => {
  routes = [
    (u) => (u.pathname === "/v27.0/555/insights" ? mediaFeed : undefined),
    (u) =>
      u.pathname === "/v27.0/555"
        ? { id: "555", media_type: "VIDEO", media_product_type: "REELS", timestamp: "2026-11-30T10:00:00+0000" }
        : undefined,
  ];
  const { out } = await run("insights", "media", "555", "--json");
  const insightsCall = requested.find((u) => u.pathname.endsWith("/insights"))!;
  assert.match(insightsCall.searchParams.get("metric")!, /ig_reels_avg_watch_time/);
  assert.equal(insightsCall.searchParams.get("period"), null);
  assert.equal(out.media.media_product_type, "REELS");
  assert.equal(out.media.metrics.views, 321);
  assert.equal(out.media.metrics.saved, null);
});

test("insights media --type story skips the lookup", async () => {
  routes = [(u) => (u.pathname === "/v27.0/777/insights" ? storyNav : undefined)];
  const { out } = await run("insights", "media", "777", "--type", "story", "--metrics", "navigation", "--breakdown", "story_navigation_action_type", "--json");
  assert.equal(requested.length, 1);
  assert.equal(requested[0].searchParams.get("breakdown"), "story_navigation_action_type");
  assert.equal(out.media.metrics.navigation, 25);
  assert.equal(out.media.breakdowns.navigation.length, 4);
});

test("insights stories: one low-viewer story does not fail the run; --append writes JSONL", async () => {
  const file = path.join(HOME, "stories.jsonl");
  routes = [
    (u) =>
      u.pathname === "/v27.0/1784/stories"
        ? { data: [{ id: "s1", media_type: "IMAGE", media_product_type: "STORY", timestamp: "2026-12-02T07:00:00+0000" }, { id: "s2", media_type: "VIDEO", media_product_type: "STORY" }] }
        : undefined,
    (u) => (u.pathname === "/v27.0/s1/insights" ? { data: [{ name: "views", values: [{ value: 42 }] }] } : undefined),
    (u) => (u.pathname === "/v27.0/s2/insights" ? viewersError : undefined),
  ];
  const { out, exitCode } = await run("insights", "stories", "--append", file, "--json");
  assert.equal(exitCode, 0);
  assert.equal(out.count, 2);
  assert.equal(out.stories[0].metrics.views, 42);
  assert.equal(out.stories[0].media_product_type, "STORY");
  assert.equal(out.stories[1].error.code, "story_not_enough_viewers");
  const lines = fs.readFileSync(file, "utf-8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].id, "s1");
  assert.equal(lines[0].fetched_at, out.fetched_at);
  assert.equal(lines[0].account_id, "1784");

  await run("insights", "stories", "--append", file, "--json");
  assert.equal(fs.readFileSync(file, "utf-8").trim().split("\n").length, 4);
});

test("insights stories: missing permission fails the whole command", async () => {
  routes = [
    (u) => (u.pathname === "/v27.0/1784/stories" ? { data: [{ id: "s1" }, { id: "s2" }] } : undefined),
    () => permError,
  ];
  const { out, exitCode } = await run("insights", "stories", "--json");
  assert.equal(exitCode, 1);
  assert.equal(out.error.code, "missing_permission");
  assert.deepEqual(out.error.required_permissions, ["instagram_basic", "instagram_manage_insights"]);
  assert.equal(requested.length, 2);
});

test("insights stories --append: snapshots fetched before a fatal error are kept", async () => {
  const file = path.join(HOME, "partial.jsonl");
  let n = 0;
  routes = [
    (u) => (u.pathname === "/v27.0/1784/stories" ? { data: [{ id: "s1" }, { id: "s2" }] } : undefined),
    (u) => (u.pathname.endsWith("/insights") && n++ === 0 ? { data: [{ name: "reach", values: [{ value: 7 }] }] } : undefined),
    () => ({ error: { message: "(#4) Application request limit reached", code: 4, type: "OAuthException" } }),
  ];
  const { out, exitCode } = await run("insights", "stories", "--append", file, "--json");
  assert.equal(exitCode, 1);
  assert.equal(out.error.code, "rate_limited");
  const lines = fs.readFileSync(file, "utf-8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].id, "s1");
});

test("discover: field expansion on graph.facebook.com and flat output", async () => {
  routes = [(u) => (u.pathname === "/v27.0/1784" ? discover : undefined)];
  const { out } = await run("discover", "@Example", "--limit", "5", "--json");
  assert.match(
    requested[0].searchParams.get("fields")!,
    /^business_discovery\.username\(example\)\{id,username,.*media\.limit\(5\)\{id,caption,/
  );
  assert.equal(out.account.followers_count, 267793);
  assert.equal(out.account.media[0].like_count, 5837);
  assert.equal(out.account.next_cursor, "QVFIAFTER");
});

test("discover on Instagram Login: clear error, no request sent", async () => {
  writeConfig("instagram");
  const { out, exitCode } = await run("discover", "example", "--json");
  assert.equal(exitCode, 1);
  assert.equal(out.error.code, "unsupported_login_type");
  assert.equal(requested.length, 0);
});

test("Instagram Login: insights go to graph.instagram.com and name instagram_business_* on #10", async () => {
  writeConfig("instagram");
  routes = [() => permError];
  const { out } = await run("insights", "account", "--json");
  assert.equal(requested[0].host, "graph.instagram.com");
  assert.deepEqual(out.error.required_permissions, [
    "instagram_business_basic",
    "instagram_business_manage_insights",
  ]);
});

test("argument errors never reach the network", async () => {
  const { out, exitCode } = await run("insights", "account", "--days", "3", "--since", "2026-11-01", "--json");
  assert.equal(exitCode, 1);
  assert.equal(out.error.code, "invalid_argument");
  assert.equal(requested.length, 0);
});

test("transport failure: node-fetch message with the request URL never leaks the token", async () => {
  routes = [(u) => new Error(`request to ${u.toString()} failed, reason: getaddrinfo ENOTFOUND graph.facebook.com`)];
  const { out, raw, exitCode } = await run("insights", "account", "--json");
  assert.equal(exitCode, 1);
  assert.equal(out.ok, false);
  assert.ok(raw.includes("access_token=[REDACTED]"));
  assert.ok(!raw.includes("TESTTOKEN"));
});

test("stories --append: unwritable path fails before any request", async () => {
  routes = [() => ({ data: [] })];
  const { out, exitCode } = await run("insights", "stories", "--append", path.join(HOME, "no-such-dir", "x.jsonl"), "--json");
  assert.equal(exitCode, 1);
  assert.equal(out.ok, false);
  assert.equal(requested.length, 0);
});
