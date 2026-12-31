# Context rollover in GrevCaching 1.0.5

## Ordinary turns

GrevCaching keeps the beginning of the prompt stable so the provider can reuse its KV cache. If the last window held 50,000 tokens and the next turn adds 6,000, processing only those 6,000 means 100% reuse. If the provider rereads 10,000 old tokens, reuse is 80%. Provider eviction, prompt edits and rollover can all cause rereads.

**Weighted reuse** divides total reused tokens by total previous tokens across measured turns. Rereads during rollover count. A missing cache measurement contributes neither a hit nor a miss.

## Memory and goals

Use an authenticated OpenAI-compatible llama-cpp chat with tool support, automatic tool choice, a stable session ID and rollover enabled. The gateway checks the owner, IDs and timestamps of injected memories before reusing them. Edits, expiry and deletion refresh the injection on the next request. An unrelated addition leaves the prefix intact. Deletion does not remove words the client sends in conversation history.

The model can register an ongoing assignment through the private `context_objective` tool. A goal keeps its original wording and user request. The model can replace its progress note and close a finished goal. At rollover the gateway brings the assignment and latest progress into the active window. Use `/cancel 2` to clear goal 2 or `/cancel` to clear all.

Below 128,000 tokens, each chat can have one goal. Larger windows support as many as fit. Goals, requests and notes use up to 1.25% of the model window. Memory injection retains its independent limits. Working context is process-local and expires after an hour of inactivity.

The dashboard displays the number of active goals and an estimated capacity for large windows. The local report table retains the latest 4,096 measurements without prompt, goal or memory text. No-log requests skip reporting. Uninstall restores source files and leaves the database intact.

## When the window fills

The trigger uses the input budget after reserving output and applying the model’s input cap. With a 100,000-token window and 10,000 reserved for output, a 90% trigger starts at 81,000 input tokens if no lower cap applies.

- **Keep recent** targets a share of the prior active conversation, capped at one input budget. Existing tags and the incoming turn are outside that calculation. The cutoff moves back to keep complete user turns, tool results and the minimum message count.
- Older exchanges become ordered CCR references. Every 12 new rollover batches form one index. Packing preserves labels and excerpts and leaves earlier packed groups alone.
- At a 90% trigger, if a proposed rollover still occupies at least 85% of the input budget, GrevCaching stops instead of dropping old tags. Start a new chat or increase the window.

**Rollover space** measures the live footprint of the references. **Effective window** adds the original history they represent to active input and free space. It describes represented history. Only the live prompt is available to the model without retrieval.

## Looking up an earlier answer

For a short recall question, GrevCaching can match keywords and identifiers against the chat’s references and append matching passages before the first model call. The model can also request an archived passage through a private gateway tool. No client MCP setup is required.

Private retrieval and goal calls share a limit of three continuation rounds. If a provider rejects a named goal choice with HTTP 400 or 422, the gateway can retry once with automatic tool choice. These calls add latency and can incur provider charges. If the model mixes client and archive calls, the gateway forwards the client calls once. The model can request the archive again after the client returns results.

**Delivered** counts successful passage deliveries. To check recall, compare the answer with the original passage. A successful lookup alone cannot establish accuracy.

Use authenticated OpenAI-compatible Chat Completions with automatic tool choice. No-log requests and models known to lack tool support skip rollover. The archive lives in gateway memory, with a 16 MiB limit per API key and a default 24-hour expiry. Restarts, eviction or routing to a different instance can make earlier passages unavailable.

[Install, configure and test locally](../README.md#install-or-update)
