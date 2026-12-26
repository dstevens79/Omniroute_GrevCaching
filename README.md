# GrevCaching

**Keep long conversations usable. See when the model has enough information to answer.**

GrevCaching moves older turns out of the active prompt as a conversation fills its context window. Recent turns stay in view. Ordered references let the model retrieve earlier details when it needs them.

The question behind the reporting page is simple. *How often can the model finish with just the prompt we sent?*

![Illustrative 100k window with 58k active, 24k recovered and 18k other free](window.svg)

In this example, **42k tokens are free**. The estimated 24k recovered by rollover are already part of that free space. Adding them again would overstate the headroom.

## What counts as a win?

A completed answer with rollover references and no observed archive retrieval counts as a **direct answer**. The direct-answer rate is direct answers divided by direct answers plus observed retrievals. For example, eight direct answers and two retrievals give 80%. Unknown outcomes and unrelated tool steps stay out of the calculation. No scored requests means no rate.

A retrieval is useful when an older detail matters. This metric measures reliance on the archive, not answer correctness. Provider KV cache reads measure a different operation and never decide whether a direct answer counts.

[Read the reporting logic](reporting/src/app/%28dashboard%29/dashboard/analytics/rolloverMetrics.ts) · [Inspect the rollover engine](engine/open-sse/handlers/chatCore/contextRollover.ts) · [Review the upstream proposal](https://github.com/cheaper-inference/OmniRoute/pull/24188)

## Try it in an isolated checkout

GrevCaching currently integrates with OmniRoute. Pick **one** patch. Each includes its integration points and tests. The source folders here show the new files for review.

| Edition | Contents | Tested base |
| --- | --- | --- |
| [GrevCaching](patches/grevcaching-v3.8.56.patch) | Engine, observations and reporting UI | `1644dcc888f310047d4938f003ea535579475485` |
| [Engine only](patches/context-rollover-v3.8.57.patch) | Rollover, settings and tests for upstream review | `d4b0bcd4b8f2cb236bea754813a86f0a0dd7a356` |

Run these commands in a fresh directory with Git, Node.js and npm. For the engine edition, substitute the second commit and patch filename in both apply commands.

```sh
git clone --single-branch -b main https://github.com/dstevens79/Omniroute_GrevCaching.git GrevCaching
git clone --filter=blob:none https://github.com/cheaper-inference/OmniRoute.git gateway
cd gateway
git checkout --detach 1644dcc888f310047d4938f003ea535579475485
git apply --check ../GrevCaching/patches/grevcaching-v3.8.56.patch
git apply ../GrevCaching/patches/grevcaching-v3.8.56.patch
npm ci
node --import tsx/esm --test tests/unit/chatcore-context-rollover.test.ts tests/unit/compression/contextRolloverLongWindow.test.ts
```

Before launching with `npm run dev`, set `DATA_DIR` to a fresh private directory and choose an unused port. Back up existing profiles before experimenting. Treat archived conversation text as sensitive and check CCR retention settings before relying on older references.

## Enable and verify

1. In the authenticated compression settings, merge the following fields into your current configuration. Rollover defaults to off.
   ```json
   { "enabled": true, "contextRollover": { "enabled": true, "triggerPercent": 90 } }
   ```
2. Connect a client that advertises `omniroute_ccr_retrieve` and can execute it under the same identity as the chat request. Without that tool, requests follow the existing compression path.
3. Use a long test conversation with a distinctive fact early on. Cross the trigger, ask a question about the most recent turn, then ask for the early fact. Inspect references and retrieval calls. On the full edition, check the compression analytics report for active context, recovered space and the two outcomes.
4. Set `contextRollover.enabled` to false to stop new rollovers. Keep retrieval available for conversations that still contain references.

The final over-limit compaction guard remains in place. For implementation details, see the [engine branch](https://github.com/dstevens79/Omniroute_GrevCaching/tree/feat/context-rollover). Earlier work is preserved under `archive/` branches.

[MIT license](LICENSE) · Maintained by [@dstevens79](https://github.com/dstevens79)

