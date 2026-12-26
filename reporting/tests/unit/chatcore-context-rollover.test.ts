// Context rollover (append-preserving-ccr) through handleChatCore: with the feature on, old
// history is archived into ordered CCR markers past the trigger, and a request whose retained
// tail alone still exceeds the input budget is NOT left unhandled — the last-resort compaction
// pass still runs, so the request succeeds instead of being rejected or sent oversized.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "omniroute-context-rollover-"));
process.env.DATA_DIR = TEST_DATA_DIR;

const core = await import("../../src/lib/db/core.ts");
const { updateCompressionSettings } = await import("../../src/lib/db/compression.ts");
const { handleChatCore } = await import("../../open-sse/handlers/chatCore.ts");
const { DEFAULT_CONTEXT_ROLLOVER_CONFIG } =
  await import("../../open-sse/services/compression/types.ts");

const TEST_PROVIDER = "test-rollover-prov";
const TEST_MODEL = "test-rollover-model";
const ENV_CONTEXT_LIMIT = "CONTEXT_LENGTH_TEST_ROLLOVER_PROV";

const originalFetch = globalThis.fetch;
const originalEnvContext = process.env[ENV_CONTEXT_LIMIT];
let upstreamPayload: { messages?: Array<{ role?: string; content?: unknown }> } | null = null;

let requestFetch = false;
let kvReceipt: Record<string, unknown> | undefined;
test.before(async () => {
  core.resetDbInstance();
  globalThis.fetch = async (url: RequestInfo | URL, init: RequestInit = {}) => {
    if (String(url instanceof Request ? url.url : url).includes("/__omniroute_event")) {
      return new Response(null, { status: 204 });
    }
    upstreamPayload = init.body ? JSON.parse(String(init.body)) : null;
    const hash = JSON.stringify(upstreamPayload).match(/retrieve hash=([0-9a-f]{24})/)?.[1];
    const tool = {
      id: "read_1",
      type: "function",
      function: { name: RETRIEVE_TOOL.function.name, arguments: JSON.stringify({ hash }) },
    };
    if ((upstreamPayload as { stream?: boolean })?.stream) {
      const chunks = [
        {
          choices: [{ index: 0, delta: { role: "assistant", content: "ok" }, finish_reason: null }],
        },
        {
          choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
          usage: kvReceipt ?? { prompt_tokens: 100, completion_tokens: 1, total_tokens: 101 },
        },
      ];
      return new Response(
        chunks
          .map(
            (c) =>
              "data: " +
              JSON.stringify({
                id: "chatcmpl-test",
                object: "chat.completion.chunk",
                model: TEST_MODEL,
                ...c,
              }) +
              "\n\n"
          )
          .join("") + "data: [DONE]\n\n",
        { status: 200, headers: { "content-type": "text/event-stream" } }
      );
    }
    return new Response(
      JSON.stringify({
        id: "chatcmpl-rollover",
        object: "chat.completion",
        created: Date.now(),
        model: TEST_MODEL,
        choices: [
          requestFetch
            ? {
                index: 0,
                message: { role: "assistant", content: null, tool_calls: [tool] },
                finish_reason: "tool_calls",
              }
            : { index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" },
        ],
        usage: kvReceipt ?? { prompt_tokens: 100, completion_tokens: 1, total_tokens: 101 },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  };
});

test.after(async () => {
  globalThis.fetch = originalFetch;
  if (originalEnvContext === undefined) delete process.env[ENV_CONTEXT_LIMIT];
  else process.env[ENV_CONTEXT_LIMIT] = originalEnvContext;
  await new Promise((r) => setTimeout(r, 200));
  (await import("../../open-sse/mcp-server/audit.ts")).closeAuditDb();
  core.resetDbInstance();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function buildHistory(turns: number) {
  const messages: Array<{ role: string; content: string }> = [];
  for (let i = 0; i < turns; i++) {
    messages.push({ role: "user", content: `Turn ${i} user request: ` + "word ".repeat(250) });
    messages.push({
      role: "assistant",
      content: `Turn ${i} assistant reply: ` + "answer ".repeat(250),
    });
  }
  messages.push({ role: "user", content: "What did we decide in turn 0?" });
  return messages;
}

// Archived turns are only recoverable through omniroute_ccr_retrieve, so the rollover only
// takes over for callers that advertise it (the OmniRoute MCP tool).
const RETRIEVE_TOOL = { type: "function", function: { name: "omniroute_ccr_retrieve" } };

function run(
  messages: Array<{ role: string; content: string }>,
  {
    conversationId,
    withRetrieveTool = true,
    compressionHeader,
    stream = false,
  }: {
    conversationId?: string;
    stream?: boolean;
    withRetrieveTool?: boolean;
    compressionHeader?: string;
  } = {}
) {
  const headers = new Headers({ accept: "application/json" });
  if (compressionHeader !== undefined) headers.set("x-omniroute-compression", compressionHeader);
  const body = {
    model: TEST_MODEL,
    messages,
    stream,
    ...(withRetrieveTool ? { tools: [RETRIEVE_TOOL] } : {}),
  };
  return handleChatCore({
    conversationId,
    body,
    modelInfo: { provider: TEST_PROVIDER, model: TEST_MODEL, extendedContext: false },
    credentials: {
      apiKey: "sk-test",
      providerSpecificData: { baseUrl: "https://test-rollover.example.test" },
    },
    clientRawRequest: {
      endpoint: "/v1/chat/completions",
      body,
      headers,
    },
    apiKeyInfo: { id: "rollover-test" },
    userAgent: "unit-test",
    isCombo: false,
    log: { debug() {}, info() {}, warn() {}, error() {} },
  });
}

function upstreamText() {
  return JSON.stringify(upstreamPayload?.messages ?? []);
}

test("past the trigger, old history is archived into ordered CCR markers upstream", async () => {
  process.env[ENV_CONTEXT_LIMIT] = "10000";
  await updateCompressionSettings({
    enabled: true,
    defaultMode: "off",
    contextRollover: { ...DEFAULT_CONTEXT_ROLLOVER_CONFIG, enabled: true },
  });
  upstreamPayload = null;
  const messages = buildHistory(15);

  const result = await run(messages);

  assert.equal(result.success, true, String((result as { error?: string }).error));
  assert.ok(upstreamPayload, "expected an upstream dispatch");
  assert.match(upstreamText(), /\[CCR retrieve hash=[0-9a-f]{24} chars=\d+\]/);
  assert.match(upstreamText(), /\[CCR context rollover\]/);
  assert.equal(
    upstreamPayload.messages?.at(-1)?.content,
    "What did we decide in turn 0?",
    "the newest prompt stays direct"
  );
});

test("a request whose retained tail exceeds the window is still compacted, not rejected", async () => {
  process.env[ENV_CONTEXT_LIMIT] = "4000";
  // minRetainedMessages=100 keeps every message direct, so the rollover cannot archive
  // anything and the body stays above the 4000-token window.
  await updateCompressionSettings({
    enabled: true,
    defaultMode: "off",
    contextRollover: {
      ...DEFAULT_CONTEXT_ROLLOVER_CONFIG,
      enabled: true,
      minRetainedMessages: 100,
    },
  });
  upstreamPayload = null;
  const messages = buildHistory(10);

  const result = await run(messages);

  assert.equal(
    result.success,
    true,
    `expected last-resort compaction to rescue the request, got: ${
      (result as { error?: string }).error
    }`
  );
  assert.ok(upstreamPayload, "expected an upstream dispatch");
  assert.ok(
    (upstreamPayload.messages?.length ?? 0) < messages.length,
    "the oversized history must be compacted before dispatch"
  );
});

test("an excluded model keeps the normal pipeline (no CCR archive markers)", async () => {
  process.env[ENV_CONTEXT_LIMIT] = "10000";
  await updateCompressionSettings({
    enabled: true,
    defaultMode: "off",
    contextRollover: {
      ...DEFAULT_CONTEXT_ROLLOVER_CONFIG,
      enabled: true,
      excludedModelKeys: [`${TEST_PROVIDER}/${TEST_MODEL}`],
    },
  });
  upstreamPayload = null;

  const result = await run(buildHistory(15));

  assert.equal(result.success, true, String((result as { error?: string }).error));
  assert.doesNotMatch(upstreamText(), /\[CCR context rollover\]/);
});

test("a caller without the CCR retrieve tool keeps the normal pipeline", async () => {
  process.env[ENV_CONTEXT_LIMIT] = "10000";
  await updateCompressionSettings({
    enabled: true,
    defaultMode: "off",
    contextRollover: { ...DEFAULT_CONTEXT_ROLLOVER_CONFIG, enabled: true },
  });
  upstreamPayload = null;

  const result = await run(buildHistory(15), { withRetrieveTool: false });

  assert.equal(result.success, true, String((result as { error?: string }).error));
  assert.doesNotMatch(upstreamText(), /\[CCR context rollover\]/);
});

test("the request compression opt-out prevents context rollover", async () => {
  process.env[ENV_CONTEXT_LIMIT] = "10000";
  await updateCompressionSettings({
    enabled: true,
    defaultMode: "off",
    contextRollover: { ...DEFAULT_CONTEXT_ROLLOVER_CONFIG, enabled: true },
  });
  upstreamPayload = null;
  const messages = buildHistory(15);

  const result = await run(messages, { compressionHeader: "off" });

  assert.equal(result.success, true, String((result as { error?: string }).error));
  assert.ok(upstreamPayload, "expected an upstream dispatch");
  assert.doesNotMatch(upstreamText(), /\[CCR (?:context rollover|retrieve hash=)/);
  assert.equal(upstreamPayload.messages?.at(-1)?.content, messages.at(-1)?.content);
});

test("global compression off leaves the history intact even with rollover configured", async () => {
  process.env[ENV_CONTEXT_LIMIT] = "30000";
  await updateCompressionSettings({
    enabled: false,
    defaultMode: "off",
    contextRollover: { ...DEFAULT_CONTEXT_ROLLOVER_CONFIG, enabled: true, triggerPercent: 10 },
  });
  upstreamPayload = null;
  const messages = buildHistory(15);
  const result = await run(messages);
  assert.equal(result.success, true);
  assert.ok(upstreamPayload, "expected an upstream dispatch");
  assert.doesNotMatch(upstreamText(), /\[CCR (?:context rollover|retrieve hash=)/);
  assert.equal(upstreamPayload.messages?.length, messages.length);
});

test("one receipt target covers archiving and prompt cleanup, using the advertised tool name", async () => {
  process.env[ENV_CONTEXT_LIMIT] = "10000";
  await updateCompressionSettings({
    enabled: true,
    defaultMode: "off",
    contextRollover: {
      ...DEFAULT_CONTEXT_ROLLOVER_CONFIG,
      enabled: true,
      currentPromptPipeline: ["lite"],
    },
  });
  const db = core.getDbInstance();
  const count = () =>
    (
      db
        .prepare("SELECT count(*) AS n FROM compression_analytics WHERE mode='context-rollover'")
        .get() as { n: number }
    ).n;
  const before = count();
  const messages = buildHistory(15);
  messages.at(-1)!.content = "question  \n\n\nanswer";
  const original = RETRIEVE_TOOL.function.name;
  try {
    RETRIEVE_TOOL.function.name = "omni_tools__omniroute_ccr_retrieve";
    assert.equal((await run(messages)).success, true);
    assert.match(upstreamText(), /actual omni_tools__omniroute_ccr_retrieve tool call/);
    assert.equal(count() - before, 1);
    const { readRolloverReport } = await import("../../src/lib/db/rolloverReport.ts");
    const [sample] = readRolloverReport("24h");
    assert.equal(sample.outcome, "direct");
    assert.ok(sample.blocks > 0 && sample.reclaimed > 0);
    assert.equal(sample.limit, 10000);
    assert.equal(sample.trigger, 9000);
    assert.ok(!JSON.stringify(sample).includes("question"));
    assert.equal(upstreamPayload?.messages?.at(-1)?.content, "question\n\nanswer");
  } finally {
    RETRIEVE_TOOL.function.name = original;
  }
});

test("a provider fetch request is tracked separately and MCP recovers the original exchange", async () => {
  process.env[ENV_CONTEXT_LIMIT] = "10000";
  await updateCompressionSettings({
    enabled: true,
    defaultMode: "off",
    contextRollover: { ...DEFAULT_CONTEXT_ROLLOVER_CONFIG, enabled: true },
  });
  requestFetch = true;
  const messages = buildHistory(15);
  try {
    const result = await run(messages);
    assert.equal(result.success, true);
    const { readRolloverReport } = await import("../../src/lib/db/rolloverReport.ts");
    assert.equal(readRolloverReport("24h")[0].outcome, "fetch");
    const hash = upstreamText().match(/retrieve hash=([0-9a-f]{24})/)?.[1];
    assert.ok(hash);
    const { handleCcrRetrieveTool } =
      await import("../../open-sse/mcp-server/tools/compressionTools.ts");
    const value = await handleCcrRetrieveTool(
      { hash, mode: "full" },
      { authInfo: { clientId: "rollover-test", scopes: ["read:compression"] } }
    );
    assert.ok("content" in value && String(value.content).includes(messages[0].content));
  } finally {
    requestFetch = false;
  }
});
test("streamed answer without cache counts stays unmeasured", async () => {
  process.env[ENV_CONTEXT_LIMIT] = "10000";
  await updateCompressionSettings({
    enabled: true,
    defaultMode: "off",
    contextRollover: { ...DEFAULT_CONTEXT_ROLLOVER_CONFIG, enabled: true },
  });
  const result = await run(buildHistory(15), { stream: true });
  assert.equal(result.success, true);
  const text = await result.response.text();
  assert.ok(text.includes("ok"));
  const { readRolloverReport } = await import("../../src/lib/db/rolloverReport.ts");
  const samples = readRolloverReport("24h");
  assert.equal(samples[0].outcome, "direct");
  assert.ok(samples[0].blocks > 0);
});

test("ordinary turns report partial KV reuse without compression, CCR or tools", async () => {
  const { readRolloverReport } = await import("../../src/lib/db/rolloverReport.ts");
  const { reuse } =
    await import("../../src/app/(dashboard)/dashboard/analytics/rolloverMetrics.ts");
  await updateCompressionSettings({
    enabled: false,
    contextRollover: { ...DEFAULT_CONTEXT_ROLLOVER_CONFIG, enabled: false },
  });
  const opts = { withRetrieveTool: false, conversationId: "normal-kv" };
  process.env[ENV_CONTEXT_LIMIT] = "128000";
  const first = [{ role: "user", content: "word ".repeat(39000) }];
  try {
    kvReceipt = { prompt_tokens: 49000, completion_tokens: 1000, total_tokens: 50000 };
    assert.ok((await run(first, opts)).success);
    const row = readRolloverReport("24h")[0];
    assert.equal(row.prompt, 49000);
    assert.equal(row.completion, 1000);
    assert.equal(reuse(row), null);
    kvReceipt = {
      prompt_tokens: 56000,
      completion_tokens: 7,
      total_tokens: 56007,
      prompt_tokens_details: { cached_tokens: 49000 },
    };
    const result = await run(
      [
        ...first,
        { role: "assistant", content: "ok ".repeat(1200) },
        { role: "user", content: "word ".repeat(4900) },
      ],
      { ...opts, stream: true }
    );
    assert.ok(result.success);
    await result.response.text();
    const next = readRolloverReport("24h")[0];
    assert.equal(next.blocks, 0);
    assert.equal(next.priorWindow, 50000);
    assert.equal(next.cache, 49000);
    assert.equal(reuse(next)?.rate, 98);
    assert.equal(reuse(next)?.processed, 7000);
  } finally {
    kvReceipt = undefined;
  }
});
