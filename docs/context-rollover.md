# Context rollover in GrevCaching 1.0.3

## Ordinary turns

GrevCaching keeps the beginning of the prompt stable so the provider can reuse its KV cache. If the last window held 50,000 tokens and the next turn adds 6,000, processing only those 6,000 means 100% reuse. If the provider rereads 10,000 old tokens, reuse is 80%. Provider eviction, prompt edits and rollover can all cause rereads.

**Weighted reuse** divides total reused tokens by total previous tokens across measured turns. Rereads during rollover count. A missing cache measurement contributes neither a hit nor a miss.

## When the window fills

The trigger uses the input budget after reserving output and applying the model’s input cap. With a 100,000-token window and 10,000 reserved for output, a 90% trigger starts at 81,000 input tokens if no lower cap applies.

- **Keep recent** targets a share of the prior active conversation, capped at one input budget. Existing tags and the incoming turn are outside that calculation. The cutoff moves back to keep complete user turns, tool results and the minimum message count.
- Older exchanges become ordered CCR references. Every 12 new rollover batches form one index. Packing preserves labels and excerpts and leaves earlier packed groups alone.
- At a 90% trigger, if a proposed rollover still occupies at least 85% of the input budget, GrevCaching stops instead of dropping old tags. Start a new chat or increase the window.

**Rollover space** measures the live footprint of the references. **Effective window** adds the original history they represent to active input and free space. It describes represented history. Only the live prompt is available to the model without retrieval.

## Looking up an earlier answer

For a short recall question, GrevCaching can match keywords and identifiers against the chat’s references and append matching passages before the first model call. The model can also request an archived passage through a private gateway tool. No client MCP setup is required.

**Automatic retrieval can make up to three extra upstream calls per request.** These calls add latency and can incur provider charges. If the model mixes client and archive calls, the gateway forwards the client calls once. The model can request the archive again after the client returns results.

**Delivered** counts successful passage deliveries. To check recall, compare the answer with the original passage. A successful lookup alone cannot establish accuracy.

Use authenticated OpenAI-compatible Chat Completions with automatic tool choice. No-log requests and models known to lack tool support skip rollover. The archive lives in gateway memory, with a 16 MiB limit per API key and a default 24-hour expiry. Restarts, eviction or routing to a different instance can make earlier passages unavailable.

[Install, configure and test locally](../README.md#install-or-update)
