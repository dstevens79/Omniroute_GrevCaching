import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const data = fs.mkdtempSync(path.join(os.tmpdir(), "grev-packed-"));
process.env.DATA_DIR = data;
const { appendPreservingCcrEngine: engine, archivePermission } =
  await import("../../open-sse/services/compression/engines/appendPreservingCcr/index.ts");
const { PACK_HEADER, packedEntries } =
  await import("../../open-sse/services/compression/engines/appendPreservingCcr/packedIndex.ts");
const { attachRetrieval, runRetrieval, checkRetrievalWire } =
  await import("../../open-sse/handlers/chatCore/gatewayRetrieval.ts");
const { startWindow, markerCount } =
  await import("../../open-sse/handlers/chatCore/rolloverObservation.ts");
const core = await import("../../src/lib/db/core.ts");
test.after(() => {
  core.resetDbInstance();
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 4 });
});

test("pack batches 12 and 24 once, keep the prefix stable, and retrieve two original leaves", async () => {
  const owner = "pack-test";
  const messages = [{ role: "user", content: "Chapter 1 " + "words ".repeat(360) + "fact-1" }];
  const options = {
    principalId: owner,
    modelContextLimit: 10000,
    stepConfig: {
      archivePermission,
      rolloverScope: owner,
      triggerPercent: 1,
      preserveRecentPercent: 1,
      minRetainedMessages: 1,
    },
  };
  const estimate = (x: unknown) => Math.ceil(JSON.stringify(x).length / 4);
  const render = () => engine.apply({ messages }, options).body as { messages: typeof messages };
  let first = "",
    initialHashes: string[] = [];
  for (let i = 1; i <= 25; i++) {
    messages.push(
      { role: "assistant", content: "answer" },
      {
        role: "user",
        content: "Chapter " + (i + 1) + " " + "words ".repeat(360) + "fact-" + (i + 1),
      }
    );
    const out = render();
    assert.deepEqual(render(), out);
    assert.equal(markerCount(out), i);
    assert.equal(out.messages.at(-1)?.content, messages.at(-1)?.content);
    const obs = startWindow([owner], out, estimate);
    const snap = obs.snapshot;
    assert.equal(snap.newReferences, 1);
    assert.equal(snap.rolloverGroups.length, i < 12 ? i : 1 + (i % 12));
    assert.equal(snap.packedReferences ?? 0, Math.floor(i / 12) * 12);
    obs.finish({ outcome: "direct", prompt: 3000, completion: 10, ttft: null, cache: 0 });
    const index = out.messages.find((m) => m.content.startsWith(PACK_HEADER))?.content ?? "";
    const auth = attachRetrieval({ messages }, out, owner, 60000, estimate)!;
    checkRetrievalWire(auth.body, auth.state);
    const hashes = [...auth.state.allowed];
    assert.equal(hashes.length, i);
    assert.deepEqual(hashes.slice(0, -1), initialHashes);
    initialHashes = hashes;
    if (i === 12) {
      first = index;
      assert.ok(first.length < 12 * 240);
    }
    if (i > 12 && i < 24) assert.equal(index, first);
    if (i === 24) {
      assert.ok(index.startsWith(first + "\n"));
      const entries = packedEntries(index);
      assert.deepEqual(
        entries.map((x) => x.hash),
        hashes
      );
      let rounds = 0;
      await runRetrieval(auth.body, auth.state, async (body) => {
        rounds++;
        if (rounds === 2) {
          const results = (body.messages as typeof messages).filter((x) => x.role === "tool");
          assert.equal(results.length, 2);
          assert.equal(results[0].content, messages[0].content + "\n\nanswer");
          assert.equal(results[1].content, messages[42].content + "\n\nanswer");
        }
        const message =
          rounds === 1
            ? {
                role: "assistant",
                tool_calls: [0, 21].map((n) => ({
                  id: "read" + n,
                  type: "function",
                  function: {
                    name: "grevcaching_retrieve",
                    arguments: JSON.stringify({ hash: hashes[n] }),
                  },
                })),
              }
            : { role: "assistant", content: "done" };
        return { response: Response.json({ choices: [{ message }] }) } as Awaited<
          ReturnType<Parameters<typeof runRetrieval>[2]>
        >;
      });
      assert.equal(auth.state.delivered, 2);
      assert.equal(attachRetrieval(out, out, owner, 60000, estimate), null);
    }
  }
});
