#!/usr/bin/env node

import { formatP0ApiAcceptanceSummary, runP0ApiAcceptance } from "../dist/acceptance.js";

try {
  const summary = await runP0ApiAcceptance({ disallowFakeRuntime: true });
  console.log(formatP0ApiAcceptanceSummary(summary));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
