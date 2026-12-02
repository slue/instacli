import { Command } from "commander";
import chalk from "chalk";
import Table from "cli-table3";
import fs from "fs";
import { getInsights, getMe, getMediaMeta, getStories } from "../lib/api";
import { Config, LoginType, getLoginType, loadConfig } from "../lib/config";
import { CliError, toStructuredError, StructuredError } from "../lib/errors";
import {
  ACCOUNT_METRICS,
  MEDIA_METRICS,
  NOTICE_DELAY,
  ProductType,
  ShapedInsights,
  Unavailable,
  buildAccountParams,
  buildAudienceParams,
  buildMediaParams,
  fetchMetricsResilient,
  followerNotice,
  missingMetrics,
  parseList,
  parseProductType,
  resolveProductType,
  resolveRange,
  shapeInsights,
} from "../lib/insights";
import { Notice, printNotices, runCommand } from "../lib/output";

const iso = (unixSeconds: number) => new Date(unixSeconds * 1000).toISOString();

/** Holds the login type once the config is loaded, for error messages. */
function session() {
  let loginType: LoginType | undefined;
  return {
    loginType: () => loginType,
    load(): Config {
      const config = loadConfig();
      loginType = getLoginType(config);
      return config;
    },
  };
}

function printMetricTable(shaped: ShapedInsights, unavailable: Unavailable[]): void {
  const table = new Table({ head: [chalk.bold("Metric"), chalk.bold("Value")] });
  for (const [metric, value] of Object.entries(shaped.metrics)) {
    if (metric in shaped.series) continue;
    table.push([metric, value === null ? chalk.dim("n/a") : String(value)]);
  }
  if (table.length) console.log(table.toString());

  for (const [metric, rows] of Object.entries(shaped.breakdowns)) {
    console.log(chalk.bold(`\n${metric} — breakdown`));
    const t = new Table({ head: [chalk.bold("Dimension"), chalk.bold("Value")] });
    for (const r of rows) t.push([Object.values(r.dimensions).join(" / "), String(r.value)]);
    console.log(t.toString());
  }
  for (const [metric, points] of Object.entries(shaped.series)) {
    console.log(chalk.bold(`\n${metric} — per day`));
    const t = new Table({ head: [chalk.bold("End time"), chalk.bold("Value")] });
    for (const p of points) t.push([p.end_time, String(p.value)]);
    console.log(t.toString());
  }
  for (const u of unavailable) {
    console.log(chalk.dim(`  ${u.metric}: not available (${u.code})`));
  }
}

interface MediaSnapshot {
  id: string;
  media_type?: string;
  media_product_type: ProductType;
  product_type_inferred?: boolean;
  timestamp?: string;
  permalink?: string;
  metrics: ShapedInsights["metrics"];
  breakdowns: ShapedInsights["breakdowns"];
  unavailable: Unavailable[];
}

async function mediaSnapshot(
  config: Config,
  media: { id: string; media_type?: string; timestamp?: string; permalink?: string },
  productType: ProductType,
  inferred: boolean,
  opts: { metrics?: string[]; breakdown?: string }
): Promise<MediaSnapshot> {
  const metrics = opts.metrics ?? MEDIA_METRICS[productType];
  const { data, unavailable } = await fetchMetricsResilient(
    metrics,
    (m) => getInsights(config, media.id, buildMediaParams(m, opts.breakdown)),
    { feature: "media_insights", loginType: getLoginType(config) }
  );
  const shaped = shapeInsights(data, metrics);
  return {
    id: media.id,
    media_type: media.media_type,
    media_product_type: productType,
    ...(inferred ? { product_type_inferred: true } : {}),
    timestamp: media.timestamp,
    permalink: media.permalink,
    metrics: shaped.metrics,
    breakdowns: shaped.breakdowns,
    unavailable: missingMetrics(shaped, unavailable),
  };
}

export function registerInsightsCommands(program: Command): void {
  const insights = program
    .command("insights")
    .description("Read insights (account, media, stories, audience)");

  insights
    .command("account")
    .description("Account metrics over a date range (default: last 7 days)")
    .option("-m, --metrics <list>", "Comma-separated metrics (default: all interaction metrics)")
    .option("-d, --days <n>", "Look back N days from now (default 7)")
    .option("--since <date>", "Range start: YYYY-MM-DD, ISO 8601 or Unix timestamp")
    .option("--until <date>", "Range end (default: now)")
    .option("--breakdown <name>", "media_product_type | follow_type | contact_button_type")
    .option("--series", "Daily values instead of one total (reach only)")
    .option("--json", "Output as JSON")
    .action(async (o) => {
      const s = session();
      await runCommand(o, { feature: "account_insights", loginType: s.loginType }, async () => {
        const metrics = parseList(o.metrics) ?? (o.series ? ["reach"] : ACCOUNT_METRICS);
        const range = resolveRange(o);
        buildAccountParams({ metrics, range, breakdown: o.breakdown, series: o.series });
        const config = s.load();
        const loginType = getLoginType(config);

        const { data, unavailable } = await fetchMetricsResilient(
          metrics,
          (m) =>
            getInsights(
              config,
              config.ig_user_id,
              buildAccountParams({ metrics: m, range, breakdown: o.breakdown, series: o.series })
            ),
          { feature: "account_insights", loginType }
        );
        const shaped = shapeInsights(data, metrics);
        const me = await getMe(config).catch(() => undefined);
        const notices: Notice[] = [NOTICE_DELAY];
        const fn = followerNotice(me?.followers_count);
        if (fn) notices.push(fn);

        const result = {
          ok: true,
          command: "insights account",
          account: {
            id: config.ig_user_id,
            username: me?.username ?? null,
            followers_count: me?.followers_count ?? null,
          },
          range: { since: iso(range.since), until: iso(range.until) },
          period: "day",
          metric_type: o.series ? "time_series" : "total_value",
          ...shaped,
          unavailable: missingMetrics(shaped, unavailable),
          notices,
          fetched_at: new Date().toISOString(),
        };
        if (o.json) return console.log(JSON.stringify(result, null, 2));

        console.log(
          chalk.bold(`\nAccount insights @${result.account.username ?? config.ig_user_id}`) +
            `  ${result.range.since} → ${result.range.until}\n`
        );
        printMetricTable(shaped, result.unavailable);
        printNotices(notices);
      });
    });

  insights
    .command("media <id>")
    .description("Metrics of one post, reel or story (metric set picked by media type)")
    .option("-m, --metrics <list>", "Comma-separated metrics (overrides the default set)")
    .option("-t, --type <type>", "feed | reels | story — skip the type lookup")
    .option("--breakdown <name>", "e.g. story_navigation_action_type (with --metrics navigation)")
    .option("--json", "Output as JSON")
    .action(async (id: string, o) => {
      const s = session();
      await runCommand(o, { feature: "media_insights", loginType: s.loginType }, async () => {
        const metrics = parseList(o.metrics);
        const forced = o.type ? parseProductType(o.type) : undefined;
        const config = s.load();

        const meta = forced ? { id } : await getMediaMeta(config, id);
        const resolved = forced
          ? { productType: forced, inferred: false }
          : resolveProductType(meta);
        const snap = await mediaSnapshot(config, meta, resolved.productType, resolved.inferred, {
          metrics,
          breakdown: o.breakdown,
        });
        const notices: Notice[] = [NOTICE_DELAY];
        if (resolved.inferred) {
          notices.push({
            code: "product_type_inferred",
            message:
              "media_product_type was not returned; metric set chosen from media_type. Override with --type.",
          });
        }
        const result = {
          ok: true,
          command: "insights media",
          media: snap,
          notices,
          fetched_at: new Date().toISOString(),
        };
        if (o.json) return console.log(JSON.stringify(result, null, 2));

        console.log(chalk.bold(`\nMedia insights ${snap.id}`) + `  (${snap.media_product_type})\n`);
        printMetricTable(
          { metrics: snap.metrics, breakdowns: snap.breakdowns, series: {} },
          snap.unavailable
        );
        printNotices(notices);
      });
    });

  insights
    .command("stories")
    .description("Live stories (last 24 h) with their metrics")
    .option("-m, --metrics <list>", "Comma-separated metrics (overrides the story set)")
    .option("--append <file>", "Also append one JSON line per story to this file (for a daily cron)")
    .option("--json", "Output as JSON")
    .action(async (o) => {
      const s = session();
      await runCommand(o, { feature: "stories", loginType: s.loginType }, async () => {
        const metrics = parseList(o.metrics);
        const config = s.load();
        const loginType = getLoginType(config);
        // Fail on a bad --append path BEFORE fetching: story metrics expire after 24 h, so a
        // snapshot that was fetched but could not be written is lost for good.
        if (o.append) fs.appendFileSync(o.append, "");
        const list = (await getStories(config)).data || [];
        const fetchedAt = new Date().toISOString();

        const stories: Array<
          | MediaSnapshot
          | { id: string; timestamp?: string; permalink?: string; error: StructuredError }
        > = [];
        // Each snapshot is appended as soon as it is fetched: story metrics expire after 24 h,
        // so a later failure (rate limit, token) must not take already-fetched numbers with it.
        const record = (st: (typeof stories)[number]): void => {
          stories.push(st);
          if (o.append) {
            fs.appendFileSync(
              o.append,
              JSON.stringify({ fetched_at: fetchedAt, account_id: config.ig_user_id, ...st }) + "\n"
            );
          }
        };
        // Sequential on purpose: few stories, and it keeps rate-limit use predictable.
        for (const story of list) {
          try {
            record(await mediaSnapshot(config, story, "STORY", false, { metrics }));
          } catch (err) {
            // Classified as media insights: the story LIST only needs basic access, the
            // per-story metrics need the insights permission — name that one, not the list's.
            const error = toStructuredError(err, { feature: "media_insights", loginType });
            // Every story would fail the same way → fail the command as a whole.
            if (["missing_permission", "token_invalid", "rate_limited"].includes(error.code)) {
              throw new CliError(error);
            }
            record({
              id: story.id,
              timestamp: story.timestamp,
              permalink: story.permalink,
              error,
            });
          }
        }

        const notices: Notice[] = [
          {
            code: "stories_24h",
            message:
              "Story metrics are only readable while the story is live (24 h). Snapshot them before expiry (--append).",
          },
        ];
        const result = {
          ok: true,
          command: "insights stories",
          account_id: config.ig_user_id,
          count: stories.length,
          stories,
          ...(o.append ? { appended_to: o.append, appended: stories.length } : {}),
          notices,
          fetched_at: fetchedAt,
        };
        if (o.json) return console.log(JSON.stringify(result, null, 2));

        if (stories.length === 0) {
          console.log("No live stories.");
          return;
        }
        for (const st of stories) {
          console.log(chalk.bold(`\nStory ${st.id}`) + `  ${st.timestamp ?? ""}`);
          if ("error" in st) {
            console.log(chalk.yellow(`  ${st.error.code}: ${st.error.message}`));
          } else {
            printMetricTable(
              { metrics: st.metrics, breakdowns: st.breakdowns, series: {} },
              st.unavailable
            );
          }
        }
        if (o.append) console.log(chalk.dim(`\nAppended ${stories.length} line(s) to ${o.append}`));
      });
    });

  insights
    .command("audience")
    .description("Demographics of followers or engaged accounts (needs ≥ 100 followers)")
    .option("--of <group>", "followers | engaged", "followers")
    .option("--by <dimension>", "age | city | country | gender", "country")
    .option("--timeframe <t>", "this_month | this_week", "this_month")
    .option("--json", "Output as JSON")
    .action(async (o) => {
      const s = session();
      await runCommand(o, { feature: "account_insights", loginType: s.loginType }, async () => {
        const params = buildAudienceParams({ of: o.of, by: o.by, timeframe: o.timeframe });
        const config = s.load();
        const res = await getInsights(config, config.ig_user_id, params);
        const shaped = shapeInsights(res.data, [params.metric]);
        const rows = (shaped.breakdowns[params.metric] || [])
          .map((r) => ({ key: r.dimensions[o.by] ?? Object.values(r.dimensions)[0], value: r.value }))
          .sort((a, b) => b.value - a.value);
        const me = await getMe(config).catch(() => undefined);
        const notices: Notice[] = [
          NOTICE_DELAY,
          {
            code: "top_45",
            message: "Meta returns only the top 45 values; their sum can be below the follower count.",
          },
        ];
        const fn = followerNotice(me?.followers_count);
        if (fn) notices.push(fn);
        if (rows.length === 0) {
          notices.push({
            code: "no_data",
            message: "Meta returned an empty data set (not 0): no demographic data available.",
          });
        }
        const result = {
          ok: true,
          command: "insights audience",
          account: {
            id: config.ig_user_id,
            username: me?.username ?? null,
            followers_count: me?.followers_count ?? null,
          },
          metric: params.metric,
          by: o.by,
          timeframe: o.timeframe,
          rows,
          notices,
          fetched_at: new Date().toISOString(),
        };
        if (o.json) return console.log(JSON.stringify(result, null, 2));

        console.log(chalk.bold(`\nAudience (${o.of}) by ${o.by}, ${o.timeframe}\n`));
        if (rows.length) {
          const t = new Table({ head: [chalk.bold(o.by), chalk.bold("Accounts")] });
          for (const r of rows) t.push([r.key, String(r.value)]);
          console.log(t.toString());
        }
        printNotices(notices);
      });
    });
}
