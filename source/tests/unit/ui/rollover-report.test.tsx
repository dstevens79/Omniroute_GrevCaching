// @vitest-environment jsdom
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect } from "vitest";
import { ReportBody } from "../../../src/app/(dashboard)/dashboard/analytics/RolloverReport";
it("reports occupied rollover segments and partial prefix reuse", () => {
  const html = renderToStaticMarkup(
    <ReportBody
      samples={[
        {
          at: 1,
          provider: "local",
          model: "test",
          limit: 1000,
          input: 430,
          reclaimed: 350,
          blocks: 3,
          reason: "archived",
          trigger: 900,
          compacted: false,
          followup: false,
          outcome: "direct",
          ttft: 19,
          prompt: 430,
          cache: 360,
          priorWindow: 400,
          rolloverGroups: [40, 30],
          originalChars: 3000,
        },
      ]}
    />
  );
  expect(html).toContain("70 rollover, 360 active, 570 free");
  expect(html).toContain("90.0%");
  expect(html).toContain("10.0%");
  expect(html).toContain("R1 ≈40 + R2 ≈30");
  expect(html).toContain("Original archive");
  expect(html).toContain("70 + 360");
  expect(html).not.toContain(">Free<");
  expect(html).not.toContain(">Rollover<");
});
it("does not show a made-up hit rate for an idle server", () => {
  const html = renderToStaticMarkup(<ReportBody samples={[]} />);
  expect(html).toContain("Waiting for a request");
  expect(html).not.toContain("100.0%");
});

it("keeps ordinary KV measurements independent of archive reports", () => {
  const sample = {
    at: 1,
    provider: "local",
    model: "test",
    limit: 100000,
    input: 56000,
    reclaimed: 0,
    blocks: 0,
    reason: "inactive",
    trigger: 0,
    compacted: false,
    followup: false,
    outcome: "other" as const,
    ttft: 12,
    prompt: 56000,
    cache: 49000,
    priorWindow: 50000,
    newReferences: 0,
  };
  const html = renderToStaticMarkup(
    <ReportBody samples={[{ ...sample, gatewayAttempts: 3, gatewayDelivered: 2 }]} />
  );
  expect(html).toContain("98.0%");
  expect(html).toContain("2.0%");
  expect(html).toContain("7,000");
  expect(html).toContain("2 / 3");
  expect(html.indexOf("Rollover space")).toBeLessThan(html.indexOf("Current active context"));
  expect(html.indexOf("Current active context")).toBeLessThan(html.indexOf("Remaining free"));
  expect(html).not.toContain("Retrieval tool missing");
  const history = renderToStaticMarkup(
    <ReportBody
      samples={[
        { ...sample, model: "failed-only", outcome: "failed" },
        { ...sample, model: "pending-only", outcome: "unknown", prompt: null },
        sample,
        { ...sample, at: 2 },
        { ...sample, model: "another", at: 3 },
      ]}
    />
  );
  expect(history).not.toContain("failed-only");
  expect(history).not.toContain("pending-only");
  expect(history.match(/<table/g)).toHaveLength(2);
  expect(history.match(/<tbody/g)).toHaveLength(2);
  expect(history.match(/scope="row"/g)).toHaveLength(3);
  expect(history).toContain("147,000");
  expect(history).not.toContain(">Previous<");
  expect(history).toContain('data-label="Active">56,000</td>');
  expect(history).not.toContain("0 + 56,000");
  expect(history).toContain('aria-label="Measured"');
});

it("shows a zero-hit rollover as a reread in bars, history and weighted reuse", () => {
  const sample = {
    at: 2, provider: "local", model: "test", limit: 65536, input: 22040, reclaimed: 30000,
    blocks: 75, reason: "archived", trigger: 58522, compacted: false, followup: false,
    outcome: "direct" as const, ttft: 9721, prompt: 22040, cache: 0,
    priorWindow: null, newReferences: 12,
  };
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(
    <ReportBody samples={[sample, { ...sample, at: 1, newReferences: 0,
      priorWindow: 22040, prompt: 23000, cache: 22040 }]} />
  );
  expect(root.textContent).toContain("Weighted reuse50.0%");
  expect(root.textContent).toContain("Tokens reread22,040");
  expect(root.querySelector('[role="img"][aria-label*="22,040 reread"]')).toBeTruthy();
  const row = root.querySelector("tbody tr")!;
  expect(row.querySelector('[data-label="Reread"]')?.textContent).toBe("22,040100.0%");
  expect(row.querySelector('[data-label="New"]')?.textContent).toBe("\u2014");
});
