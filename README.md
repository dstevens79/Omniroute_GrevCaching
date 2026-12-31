# GrevCaching

**1.0.5** is the current standalone release for OmniRoute 3.8.56 source installs. Run the same one-line command below for a fresh install or a direct upgrade from 1.0.3.

[1.0.4](https://github.com/cheaper-inference/OmniRoute/pull/24188) is reserved for upstream review of rollover and memory validation. The [1.0.5 follow-up](https://github.com/cheaper-inference/OmniRoute/pull/25184) adds working context and reporting. Neither PR needs to be merged to use the standalone installer.

1. **Keeps the prefix stable for KV cache reuse.** With 50,000 tokens cached and 6,000 new tokens, the model only needs to process the new 6,000 if the server kept the cache. The dashboard shows how much it actually reused and reread.
2. **Extends conversation history with CCR rollover.** At your chosen percentage of the input budget, GrevCaching replaces older exchanges with compact CCR tags. Recent messages stay in the window. The gateway gives the model a built-in tool to retrieve original text on demand.
3. **Keeps the assignment in view.** On eligible llama-cpp chats, the model can register a goal and save progress. At rollover, the gateway brings the original request and latest checkpoint forward. It checks injected memories each turn so edits and deletions take effect on the next request.

In overnight Qwen4 35B tests, effective history averaged roughly **15×** the model window and reached **15.99×**. The live prompt still fits the original limit.

| Model window | Estimated effective window | Multiplier |
| ---: | ---: | ---: |
| 65,536 | 1,048,217 | 15.99× |
| 100,000 | 1,482,789 | 14.83× |
| 262,144 | 4,151,340 | 15.84× |

These dashboard snapshots measure represented history plus remaining space. They do not measure answer accuracy or guarantee a particular limit on another workload. The in-memory archive holds up to 16 MiB per API key.

## Install or update

Run one command from your [OmniRoute 3.8.56 source folder](https://github.com/cheaper-inference/OmniRoute/commit/1644dcc888f310047d4938f003ea535579475485). Requires a source install with dependencies in place. Packaged npm and Docker builds are unsupported.

**Windows PowerShell**

```powershell
irm https://raw.githubusercontent.com/dstevens79/Omniroute_GrevCaching/main/install.ps1 | iex
```

**Linux**

```bash
curl -fsSL https://raw.githubusercontent.com/dstevens79/Omniroute_GrevCaching/main/install.sh | bash
```

The installer checks compatibility and backs up affected files in `.grevcaching`. It rebuilds detected production builds and restarts matching Linux systemd or PM2 services. Otherwise, use your normal start or restart command. Rerun the install command to update.

**Uninstall** with `node .grevcaching/manage.cjs uninstall`.

## Set up

1. In **Compression Settings**, turn on **GrevCaching**. Switching it off stops goal handling, KV tracking and rollover while keeping reports and settings.
2. For rollover, enable global compression, set **Default mode** to **Off** and disable other compressors. CCR tagging and retrieval are built in.
3. In **OmniProxy → GrevCaching**, enable rollover. Start with **Trigger 90%**, **Keep recent 10%** and **Minimum messages 2**. Select **Apply settings**.

## What changes at rollover

With 25,000 tokens of prior active conversation, **Keep recent 10%** targets 2,500 tokens. GrevCaching keeps complete turns, adds the current request and leaves earlier tags in place. A rollover can cause a KV reread.

Private goal and retrieval calls share a limit of three continuation rounds. A rejected named tool choice may also trigger one retry. [See how retention, retrieval and reporting work](docs/context-rollover.md).

## Quick local test

1. Use an OmniRoute API key with a tool-capable local model through OpenAI-compatible Chat Completions. Set an 8K context and confirm the dashboard shows it.
2. Send two messages in one chat. Check **Running stats → KV cache** on the second turn if your server reports cached tokens.
3. Temporarily set **Trigger** to **30%** and **Keep recent** to **1%**. Put a unique code halfway through 3,500 tokens of text. Ask for just “OK”, then send two short follow-ups.
4. Once **Rollover space** grows, ask for the code. Verify the exact answer and an increase in **CCR retrieval → Delivered**. Restore your settings.

![GrevCaching dashboard showing rollover space, CCR retrieval, archive compression, KV reuse and turn history](docs/grevcaching-dashboard.png)
