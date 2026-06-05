#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import { runQualityGate } from "./quality-gate-lib.mjs";

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const gateName = args.find((arg) => !arg.startsWith("-"));
  const quiet = args.includes("--quiet") || process.env.VELA_QUALITY_GATE_QUIET === "1";
  const result = runQualityGate(gateName, { quiet });
  process.exit(result.status);
}
