#!/usr/bin/env node

import { Command } from "commander";
import { registerAuthCommands } from "./commands/auth";
import { registerPostCommands } from "./commands/post";
import { registerStoryCommands } from "./commands/story";
import { registerMediaCommands } from "./commands/media";
import { registerMeCommand } from "./commands/me";
import { registerDmCommands } from "./commands/dm";
import { registerInsightsCommands } from "./commands/insights";
import { registerDiscoverCommand } from "./commands/discover";

// Single source of truth for the version: package.json (sits next to dist/).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { version } = require("../package.json") as { version: string };

const program = new Command();

program
  .name("instacli")
  .description("Instagram CLI using the Meta Graph API")
  .version(version);

registerAuthCommands(program);
registerPostCommands(program);
registerStoryCommands(program);
registerMediaCommands(program);
registerMeCommand(program);
registerDmCommands(program);
registerInsightsCommands(program);
registerDiscoverCommand(program);

program.parseAsync(process.argv).catch((err) => {
  console.error(err.message);
  process.exit(1);
});
