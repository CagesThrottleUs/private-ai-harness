// Shared constants and paths for the keepalive extension.
// Lives under extensions/lib/ so Copilot CLI never starts it as an extension.
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DAY_MS } from "../event-log.mjs";

export const SOURCE = "agent-keepalive";
export const TAG = "[keepalive]";
export const PROMPT = `${TAG} Cache keepalive while the user is away. Reply with exactly: ok. ` +
  `If a task_complete tool is available, call it with summary "ok (keepalive)". Call no other tools.`;
export const COMPACT_INSTRUCTIONS = "The user stepped away. Preserve open tasks, agreed decisions, " +
  "file paths, commands, and the next step so work resumes without re-explaining.";

export const DEFAULTS = Object.freeze({
  capUsd: 1,
  leadSeconds: 30,
  ttlSeconds: null,
  implicitTtlSeconds: 600,
  arm: "challenger",
});
export const ARMS = Object.freeze(["challenger", "control"]);
export const ARM_CHOICES = Object.freeze([...ARMS, "random"]);

// The stop rule's own compaction plus extension-driven break compactions.
export const LIMIT_COMPACT_REASON = "keepalive limit";
export const OWN_COMPACT_REASONS = Object.freeze([LIMIT_COMPACT_REASON, "break:long", "break:exit"]);

// Blocking-wait arguments per tool, with the tool's own minimum and default (seconds).
export const WAIT_ARGS = Object.freeze({
  bash: { key: "initial_wait", min: 30, fallback: 30 },
  read_bash: { key: "delay", min: 1, fallback: 0 },
  read_agent: { key: "timeout", min: 1, fallback: 30 },
});

// A sync subagent's run time is unknown. Below this much cache life (Claude's
// 5-minute cache) it likely outlives the cache; above it (GPT's 30 minutes) the
// extra background round trip is not worth it.
export const TASK_BACKGROUND_BELOW_MS = 10 * 60_000;
// An autopilot continuation can follow a turn end; never fire right after one.
export const MIN_QUIET_MS = 15_000;
// Copilot compactions take 30-80s and finish even when slow, so this only
// reports; it never fails one (a false failure led to a second, manual /compact).
export const COMPACT_SLOW_MS = 90_000;
// Watchdog for an external or reload-adopted compaction that never emits complete.
export const COMPACT_WATCHDOG_MS = 5 * 60_000;
// How long a finished history.compact call waits for its compaction_complete event.
export const COMPACT_EVENT_WAIT_MS = 10_000;
// Small grace before SIGTERM so the final timeline note and flush settle.
export const EXIT_FLUSH_MS = 150;
// Estimated summary output tokens for deciding whether auto-compaction beats a rebuild.
export const EST_COMPACT_OUTPUT_TOKENS = 2_000;

export const CONFIG_REFRESH_MS = 15_000;
export const RECONCILE_RPC_TIMEOUT_MS = 3_000;
export const STALE_STATE_MS = 7 * DAY_MS;
export const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export const REPLAY_TYPES = Object.freeze([
  "session.model_change",
  "session.usage_record",
  "session.usage_checkpoint",
  "session.fusion_completed",
  "session.compaction_start",
  "session.compaction_complete",
  "assistant.turn_start",
  "assistant.turn_end",
  "user.message",
  "abort",
]);

export const NANO_AIU_PER_USD = 1e11;
export const LIVE_WINDOW_DAYS = 30;

export const HOME = join(homedir(), ".private-ai-harness");
export const LOG_DIR = join(HOME, "keepalive");
export const STATE_DIR = join(LOG_DIR, "state");
export const LEGACY_LOG_FILE = join(HOME, "keepalive.jsonl");
export const CONFIG_FILE = join(HOME, "keepalive.json");
export const OFF_DIR = join(HOME, "keepalive-off");
export const BEEP_DISABLED_FILE = join(HOME, "beep-disabled");
export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
