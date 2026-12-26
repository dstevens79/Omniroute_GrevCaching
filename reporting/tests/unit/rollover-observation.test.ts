import test from "node:test";
import assert from "node:assert/strict";
import {
  observation,
  priorFetch,
  markerCount,
} from "../../open-sse/handlers/chatCore/rolloverObservation.ts";
import { wins, contextBar } from "../../src/app/(dashboard)/dashboard/analytics/rolloverMetrics.ts";
import type { Sample } from "../../src/lib/db/rolloverReport.ts";

const answer = { choices: [{ finish_reason: "stop", message: { content: "the answer" } }] };
const call = { function: { name: "omni__omniroute_ccr_retrieve" } };
const tool = { choices: [{ finish_reason: "tool_calls", message: { tool_calls: [call] } }] };
const row: Sample = {
  at: 1,
  provider: "local",
  model: "text",
  input: 450,
  limit: 1000,
  reclaimed: 350,
  blocks: 2,
  compacted: false,
  followup: false,
  trigger: 900,
  reason: "archived",
  ...observation(answer, { prompt_tokens_details: { cached_tokens: 0 } }, 10),
};
test("zero or missing KV reads still allow a no-fetch win", () => {
  assert.equal(row.outcome, "direct");
  assert.equal(row.cache, 0);
  const samples = [
    row,
    { ...row, ...observation(answer, {}, 20) },
    { ...row, ...observation(tool, { cached_tokens: 40 }, 50) },
    { ...row, blocks: 0 },
    { ...row, followup: true },
    { ...row, ...observation({}, null, null) },
  ];
  const stats = wins(samples);
  assert.deepEqual(
    [stats.direct, stats.fetches, stats.unscored, stats.scored, stats.cache],
    [2, 1, 1, 3, 40]
  );
  assert.equal(wins([]).rate, null);
  assert.equal(wins([row]).rate, 100);
});
test("unknown, failed, incomplete and unrelated tool responses never become wins", () => {
  for (const r of [
    {},
    { choices: [{ finish_reason: "length", message: { content: "partial" } }] },
    { choices: [{ finish_reason: "stop", message: { content: "" } }] },
    { stop_reason: "tool_use", content: [{ type: "tool_use", name: "search" }] },
  ]) {
    assert.notEqual(observation(r, null, null).outcome, "direct");
  }
  assert.equal(observation(answer, null, null, true).outcome, "failed");
  assert.equal(observation(answer, null, null, false, true).outcome, "followup");
  assert.equal(observation(answer, null, null, false, false, true).outcome, "unknown");
  assert.equal(
    observation(
      { status: "completed", output: [{ type: "function_call", name: "omniroute_ccr_retrieve" }] },
      null,
      null
    ).outcome,
    "fetch"
  );
  assert.equal(
    observation({ stop_reason: "end_turn", content: [{ type: "text", text: "done" }] }, null, null)
      .outcome,
    "direct"
  );
});
test("a continuation after CCR stays unscored until the next user question", () => {
  const messages = [
    { role: "assistant", tool_calls: [call] },
    { role: "tool", content: "data" },
  ];
  assert.ok(priorFetch({ messages }));
  assert.ok(!priorFetch({ messages: [...messages, { role: "user", content: "next" }] }));
  assert.equal(
    markerCount({ messages: [{ role: "assistant", content: "[CCR retrieve hash=abc]" }] }),
    1
  );
});
test("reclaimed coverage is a subset of free headroom and never overflows", () => {
  const b = contextBar(row);
  assert.equal(b.free, 550);
  assert.equal(b.untouched, 200);
  assert.equal(b.recovered, 350);
  assert.equal(contextBar({ ...row, reclaimed: 900 }).recovered, 550);
  assert.equal(contextBar({ ...row, input: 1200 }).free, 0);
  assert.equal(contextBar({ ...row, limit: null }).free, null);
});

test("the Strata bar uses reported prompt tokens including template overhead", () => {
  const b = contextBar({ ...row, provider: "llama-cpp", prompt: 510 });
  assert.equal(b.used,510);
  assert.equal(b.free,490);
  assert.equal(b.usedPct,51);
});
