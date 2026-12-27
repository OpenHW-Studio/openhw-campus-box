#!/usr/bin/env node
/**
 * Unified CLI entrypoint for OpenHW Campus Box standalone executables (.exe / Linux binary).
 * Usage:
 *   openhw-campus wizard [wizard-flags...]
 *   openhw-campus sync [sync-flags...]
 *   openhw-campus --help
 */
import { runWizard } from '../setup-wizard.mjs';
import { parseSyncArgs, syncToCloud } from '../sync-to-cloud.mjs';

const [subcommand, ...rest] = process.argv.slice(2);

function printHelp() {
  console.log(`OpenHW Campus Box CLI

Usage:
  openhw-campus wizard [options]   Run setup wizard (.env + QR + projector-join.html)
  openhw-campus sync [options]     Dry-run-safe grade/submission sync to OpenHW Cloud
  openhw-campus --help             Show this help message
`);
}

if (!subcommand || subcommand === '--help' || subcommand === '-h') {
  printHelp();
  process.exit(0);
}

if (subcommand === 'wizard') {
  runWizard(rest).catch((err) => {
    console.error(`[wizard] ${err.message}`);
    process.exit(1);
  });
} else if (subcommand === 'sync') {
  const opts = parseSyncArgs(rest);
  syncToCloud(opts)
    .then((summary) => {
      console.log(JSON.stringify(summary, null, 2));
      if (summary.failedBatches > 0) process.exit(2);
    })
    .catch((err) => {
      console.error(`[sync] ${err.message}`);
      process.exit(1);
    });
} else {
  console.error(`Unknown subcommand: ${subcommand}`);
  printHelp();
  process.exit(1);
}
