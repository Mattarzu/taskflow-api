#!/usr/bin/env node
import { runCli } from "../src/graph/cli.js";

const code = await runCli(process.argv.slice(2));
process.exit(code);
