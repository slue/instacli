import chalk from "chalk";
import { Feature, StructuredError, toStructuredError } from "./errors";
import { LoginType } from "./config";

export interface Notice {
  code: string;
  message: string;
}

/**
 * Runs a command body with uniform failure handling:
 *  --json  → `{ "ok": false, "error": {...} }` on stdout, exit code 1
 *  default → one red line (+ action) on stderr, exit code 1
 * Never a stack trace — agents call this without a TTY and parse stdout.
 */
export async function runCommand(
  opts: { json?: boolean },
  ctx: { feature: Feature; loginType: () => LoginType | undefined },
  body: () => Promise<void>
): Promise<void> {
  try {
    await body();
  } catch (err) {
    const structured = toStructuredError(err, {
      feature: ctx.feature,
      loginType: ctx.loginType(),
    });
    printError(structured, opts.json);
    process.exitCode = 1;
  }
}

export function printError(error: StructuredError, json?: boolean): void {
  if (json) {
    console.log(JSON.stringify({ ok: false, error }, null, 2));
    return;
  }
  console.error(chalk.red(`Error [${error.code}]: ${error.message}`));
  if (error.action) console.error(chalk.yellow(`→ ${error.action}`));
}

export function printNotices(notices: Notice[]): void {
  for (const n of notices) console.log(chalk.yellow(`Note [${n.code}]: ${n.message}`));
}
