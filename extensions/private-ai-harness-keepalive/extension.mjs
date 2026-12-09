// private-ai-harness keepalive — GitHub Copilot CLI extension.
//
// Keeps the main session's prompt cache warm while you are away, so your next
// message pays a cache read instead of a full cache rebuild, and compacts while
// the cache is still warm once keeping it warm stops paying off. The harness
// plugin is loaded live from its checkout, so there is no install step.
//
// Modules (under ../lib/keepalive/, never started as extensions on their own):
//   constants.mjs  paths, defaults, timing constants, replay event list
//   policy.mjs     pure pricing (5m, 1h, implicit), model/HydraFusion tracking,
//                  ski-rental decision, wait capping, config, compaction predicates
//   state.mjs      atomic per-session state persistence across extension reloads
//   compaction.mjs compaction lifecycle, adoption across reloads, /break:exit
//   reconcile.mjs  state restore + eventLog tail replay + isProcessing sync
//   report.mjs     savings aggregation, formatting, and --report CLI
//   runtime.mjs    session wiring, event dispatch, tick loop, commands
//   selftest.mjs   unit + end-to-end runtime integration test suite
//
// Commands: /break:long     compact now; keepalives pause until you type again.
//           /break:exit     compact now, then exit Copilot CLI (cancelled on failure
//                           or if you send a new message while compacting).
//           /break:off      no keepalives or wait capping for the rest of this session.
//           /break:savings  keepalive savings over the live window (last 30 days).
//           /break:cleanup  show the event log's disk use; --confirm erases the archive.
// Config:   PRIVATE_AI_HARNESS_KEEPALIVE=off disables the extension.
//           ~/.private-ai-harness/keepalive.json or PRIVATE_AI_HARNESS_KEEPALIVE_*
//           (_CAP_USD, _LEAD_SECONDS, _IMPLICIT_TTL_SECONDS, _TTL_SECONDS, _ARM).
// Report:   node extension.mjs --report [--json] [--days N] [log file]
// Selftest: node extension.mjs --selftest
export * from "../lib/keepalive/policy.mjs";
export * from "../lib/keepalive/state.mjs";
export * from "../lib/keepalive/report.mjs";
export { runKeepalive } from "../lib/keepalive/runtime.mjs";

import { report } from "../lib/keepalive/report.mjs";
import { runKeepalive } from "../lib/keepalive/runtime.mjs";

if (process.argv.includes("--selftest")) {
  const { selftest } = await import("../lib/keepalive/selftest.mjs");
  process.exit(await selftest());
} else if (process.argv.includes("--report")) {
  process.exit(report(process.argv.slice(2).filter((a) => a !== "--report")));
} else {
  await runKeepalive();
}
