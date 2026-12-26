// @vitest-environment jsdom
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect } from "vitest";
import { ReportBody } from "../../../src/app/(dashboard)/dashboard/analytics/RolloverReport";
it("explains net headroom and scores direct answers without a KV hit", () => {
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
          cache: 0,
        },
      ]}
    />
  );
  expect(html).toContain("430 used, 570 free including 350 reclaimed");
  expect(html).toContain("100.0%");
  expect(html).toContain("No fetch · win");
  expect(html).toContain("Provider KV cache reads");
});
it("does not show a made-up hit rate for an idle server", () => {
  const html = renderToStaticMarkup(<ReportBody samples={[]} />);
  expect(html).toContain("Waiting for a request");
  expect(html).not.toContain("100.0%");
});
