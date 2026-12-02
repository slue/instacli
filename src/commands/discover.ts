import { Command } from "commander";
import chalk from "chalk";
import Table from "cli-table3";
import { getBusinessDiscovery } from "../lib/api";
import { LoginType, getLoginType, loadConfig } from "../lib/config";
import { CliError } from "../lib/errors";
import {
  buildDiscoveryFields,
  normalizeUsername,
  parseList,
  shapeDiscovery,
} from "../lib/insights";
import { runCommand } from "../lib/output";
import { formatDate, truncate } from "../lib/utils";

export function registerDiscoverCommand(program: Command): void {
  program
    .command("discover <username>")
    .description("Public data of another professional account (Business Discovery)")
    .option("-l, --limit <n>", "Number of recent media to include (0 = none)", "10")
    .option("--after <cursor>", "Continue after this cursor (next_cursor of the previous call)")
    .option("--fields <list>", "Account fields (overrides the default)")
    .option("--media-fields <list>", "Media fields (overrides the default)")
    .option("--json", "Output as JSON")
    .action(async (username: string, o) => {
      let loginType: LoginType | undefined;
      await runCommand(o, { feature: "discover", loginType: () => loginType }, async () => {
        const fields = buildDiscoveryFields({
          username: normalizeUsername(username),
          limit: Number(o.limit),
          after: o.after,
          userFields: parseList(o.fields),
          mediaFields: parseList(o.mediaFields),
        });
        const config = loadConfig();
        loginType = getLoginType(config);
        if (loginType !== "unified") {
          throw new CliError({
            code: "unsupported_login_type",
            login_type: loginType,
            message:
              "Business Discovery is not available with Instagram Login (graph.instagram.com). " +
              "Meta offers it only on graph.facebook.com.",
            action: "Switch to Unified Login: `instacli auth setup`.",
          });
        }

        const account = shapeDiscovery(await getBusinessDiscovery(config, fields));
        const result = {
          ok: true,
          command: "discover",
          account,
          fetched_at: new Date().toISOString(),
        };
        if (o.json) return console.log(JSON.stringify(result, null, 2));

        console.log(chalk.bold(`\n@${account.username ?? username}`));
        console.log(`  Followers:  ${account.followers_count ?? "-"}`);
        console.log(`  Posts:      ${account.media_count ?? "-"}`);
        if (account.website) console.log(`  Website:    ${account.website}`);
        if (account.biography) console.log(`  Bio:        ${truncate(account.biography, 100)}`);
        if (account.media.length) {
          const table = new Table({
            head: ["ID", "Type", "Caption", "Likes", "Comments", "Views", "Date"].map((h) =>
              chalk.bold(h)
            ),
          });
          for (const m of account.media) {
            table.push([
              m.id,
              m.media_product_type || m.media_type || "",
              truncate(m.caption, 30),
              m.like_count ?? "-",
              m.comments_count ?? "-",
              m.view_count ?? "-",
              m.timestamp ? formatDate(m.timestamp) : "",
            ]);
          }
          console.log(table.toString());
        }
        if (account.next_cursor) console.log(chalk.dim(`  More: --after ${account.next_cursor}`));
        console.log();
      });
    });
}
