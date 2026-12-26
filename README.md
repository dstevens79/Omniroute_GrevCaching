# GrevCaching

**How much of your conversation did the model have to read again per turn?**
**How big can your context window actually be if treated properly?**

GrevCaching ensures KV cache reuse on every chat turn and helps longer conversations fit in any model's limited context windows. It runs inside OmniRoute. Open **OmniProxy → GrevCaching** to see both measurements and manage rollover.

You can use the cache report with compression turned off. Rollover is optional. Archive retrieval comes into play when the model needs an older detail.

** *HIGHLY SUGGESTED TO DISABLE ALL OTHER COMPRESSION TYPES WHILE USING GREVCACHING - CCR TAGGING IS EMBEDDED IT DOES NOT NEED TO BE "ON" TO WORK PROPERLY FOR THIS. OMNIROUTE STANDARD COMPRESSION METHODS TREATS THE WHOLE CONTEXT STACK BREAKING GREVCACHING* **

*The gains from the rollover compression engine far outweigh any potential per turn recompression that causes the kv cache to be different per turn in both performance and token counts - also standard omniroute compression destroys the work underlying the primary function of Grevcaching 100%*

[Install the dashboard](#install-the-dashboard) · [Configure rollover](#configure-rollover) · [Inspect the calculations](reporting/src/app/%28dashboard%29/dashboard/analytics/rolloverMetrics.ts)

![GrevCaching dashboard showing context occupancy, five recent KV reuse bars, running totals and turn history grouped by model](docs/grevcaching-dashboard.png)

## Read two turns from the screenshot

Look at **02:39:36** and **02:39:59**. Both prompts were around 215,000 tokens. Both grew by less than 650 tokens. The work required to process them was very different.

| Time | Previous window | New input | Reused from KV | Reread | Total processed | First token |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 02:39:36 | 214,182 | 418 | 214,181 | 1 | **419** | 3.72 s |
| 02:39:59 | 214,760 | 643 | 13,327 | 201,433 | **202,076** | 106.33 s |

On the first turn, the model reused almost the entire previous window. On the second, it reused only **6.2%**. Add the 643 new tokens to the 201,433 it reread and you get 202,076 processed tokens.

The screenshot also shows **zero rollover space**. The client hadn't offered archive retrieval, so GrevCaching left the history in place. KV reuse was still measurable. These timings come from one session and don't establish why reuse changed or predict latency on another system.

## 1. Normal turns and KV cache reuse

When a client sends a growing conversation, the inference server can reuse the attention keys and values it already computed for an unchanged beginning of the prompt. Sending the full conversation again doesn't mean the model processed every token again.

Suppose the previous window contained **50,000 tokens** and the next request adds **6,000**. The provider reports a 56,000-token prompt.

| Cached tokens | Previous context reused | Previous context reread | Tokens processed |
| ---: | ---: | ---: | ---: |
| 50,000 | 100% | 0 | 6,000 |
| 49,000 | 98% | 1,000 | 7,000 |
| 40,000 | 80% | 10,000 | 16,000 |
| 0 | 0% | 50,000 | 56,000 |

**Why divide by 50,000?** The 6,000 new tokens weren't in the previous window. Counting them against reuse would make perfect reuse look like 89.3%.

GrevCaching infers the split from provider usage counts for successive turns in the same conversation, scoped by caller, provider and model.

```text
Previous window = previous prompt + generated reply
New input       = current prompt − previous window
Reused          = smaller of reported cached tokens and previous window
Reread          = previous window − reused
Processed       = current prompt − reported cached tokens
Reuse %         = 100 × reused / previous window
```

The five bars show the latest comparable turns, newest first. The totals cover the selected model and time range. **Tokens saved** counts previous tokens reused across measured turns. **Weighted reuse** divides total reused tokens by total previous tokens. In the screenshot, 859,891 ÷ 1,062,230 gives **81.0%** across five measured turns. A long conversation contributes proportionally more than a short one.

A first turn establishes a baseline. A dash means the measurement is unavailable. An explicit zero cache count means zero reuse on a comparable turn. Failed requests stay out of history. Missing usage, overlapping requests, shorter windows, changed rollover batches and last-resort compaction can leave a turn unmeasured. The comparison state lives in memory, so a restart needs a fresh baseline. The report retains up to 4,096 request samples.

## 2. Rollover and context space

Rollover answers a different question. **How much of the window is still available for the conversation?** Near the configured threshold, GrevCaching can replace eligible older exchanges with ordered references and previews. Recent messages stay directly in the prompt.

Here is an illustrative 100,000-token window at three points in a conversation.

```text
Before rollover    [             Active 90k              ][Free 10k]
After rollover 1   [R1 10k][ Active 20k ][        Free 70k         ]
After rollover 2   [R1 10k][R2 10k][ Active 20k ][     Free 60k    ]
```

Rollover references **occupy space**. After the second rollover, 20k of references plus 20k of active context use 40k. The history table shows **20,000 + 20,000** under Active. With no rollover it shows just the active count.

The bar estimates the footprint of references, previews and shared retrieval instructions. Original archive size and compression ratio are reported separately in characters. Free space is the window limit minus the entire input, including references. Some of that space is needed for the reply.

Keeping earlier references stable matters because changing an early token can force the inference server to recompute what follows. The engine keeps references in conversation order. Actual KV reuse depends on the final prompt and the inference server.

## 3. Archive retrieval

A model may need a detail that only exists in an archived exchange. It can request the relevant block through `omniroute_ccr_retrieve`. The client must advertise and execute that tool under the same authenticated identity that stored the block.

The report separates **new references**, **turns requesting retrieval**, and **successful MCP retrievals**. The last figure comes from the gateway's CCR tool audit across all models. A retrieval can happen on a turn with excellent KV reuse. A direct answer can require a full reread.

## Install the dashboard

Use a fresh checkout with Git, npm and Node.js 22.22.2 or later in the 22.x line, or Node.js 24–26. The [full patch](patches/grevcaching-v3.8.56.patch) includes the engine, dashboard navigation, settings, telemetry and tests. It targets the exact OmniRoute v3.8.56 base below.

```sh
git clone --single-branch -b main https://github.com/dstevens79/Omniroute_GrevCaching.git GrevCaching
git clone --filter=blob:none https://github.com/cheaper-inference/OmniRoute.git gateway
cd gateway
git checkout --detach 1644dcc888f310047d4938f003ea535579475485
git apply --check ../GrevCaching/patches/grevcaching-v3.8.56.patch
git apply ../GrevCaching/patches/grevcaching-v3.8.56.patch
npm ci
```

Run the focused checks from the patched gateway directory.

```sh
node --import tsx/esm --test tests/unit/chatcore-context-rollover.test.ts tests/unit/rollover-observation.test.ts
npx vitest run tests/unit/ui/rollover-report.test.tsx
```

Set `DATA_DIR` to a fresh private directory and choose an unused `PORT` before running `npm run dev`. Back up existing profiles before upgrading. Sign in and open **OmniProxy → GrevCaching** or `/dashboard/grevcaching`.

To check KV reporting first, send two turns in one conversation using a provider that reports prompt, completion and cached-token counts. Logging must be enabled. Leave rollover off for this check.

## Configure rollover

1. Enable global compression in **Compression Settings**. On the GrevCaching page, select **Enable rollover**.
** again.... *HIGHLY SUGGESTED TO DISABLE ALL OTHER COMPRESSION TYPES WHILE USING GREVCACHING - CCR TAGGING IS EMBEDDED IT DOES NOT NEED TO BE "ON" TO WORK PROPERLY FOR THIS* **
2. Choose a trigger and the recent history to preserve.
  2.a A 90% trigger applies to the input budget after reserving output space.
  2.b Keeping a recent percentage preserves that end share of the cache and reattaches it at the end of the compressed section for recalling recent messages in the conversation and not leave it forced to dig up tags right away.
  2.c The minimum message count protects x number of newest turns at minimum.
3. Under **Archive size and model exclusions**, adjust the minimum archive size, section limit and any excluded `provider/model` entries. Select **Apply settings**.
4. Connect a client with `omniroute_ccr_retrieve`. Test with a distinctive fact early in a long conversation. After rollover, ask for that fact and check both the retrieval request and the MCP result.

Without the tool, rollover is skipped. The gateway's final over-limit compaction guard still applies. Treat archives as sensitive conversation data and check retention before relying on them. Turning off rollover stops new rollovers. Keep retrieval available while conversations still contain references.

## Source and upstream work

- [Engine](engine/open-sse/handlers/chatCore/contextRollover.ts) and [ordered archive implementation](engine/open-sse/services/compression/engines/appendPreservingCcr/index.ts)
- [Turn observations](reporting/open-sse/handlers/chatCore/rolloverObservation.ts), [dashboard](reporting/src/app/%28dashboard%29/dashboard/grevcaching/page.tsx) and [report](reporting/src/app/%28dashboard%29/dashboard/analytics/RolloverReport.tsx)
- [Integration tests](reporting/tests/unit/chatcore-context-rollover.test.ts) and [metric tests](reporting/tests/unit/rollover-observation.test.ts)

The source folders are for review. The patches include the changes that connect them to OmniRoute. The [separate engine-only proposal](https://github.com/cheaper-inference/OmniRoute/pull/24188) targets v3.8.57 at `d4b0bcd4b8f2cb236bea754813a86f0a0dd7a356`. Its [engine patch](patches/context-rollover-v3.8.57.patch) omits the dashboard. Apply only one edition per checkout.

[MIT license](LICENSE) · Maintained by [@dstevens79](https://github.com/dstevens79)
