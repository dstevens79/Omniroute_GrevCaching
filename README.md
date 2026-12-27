# GrevCaching

GrevCaching does two things for OmniRoute conversations.

1. **Preserves prior turns for 1:1 KV cache reuse.** With 50,000 tokens cached and 6,000 new tokens, the model only needs to process the new 6,000 if the server kept the cache. The dashboard shows how much it actually reused and reread.
2. **Extends conversation history with CCR rollover.** At your chosen percentage of the input budget, GrevCaching replaces older exchanges with compact CCR tags. Recent messages stay in the window. The gateway gives the model a built-in tool to retrieve original text on demand.

Local tests suggest **roughly 22× the usual conversation length** and **about 20 MB of cumulative text** with a 768K-token window. The live window stays at 768K tokens, and the in-memory archive holds up to 16 MiB per API key.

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

1. In **Compression Settings**, turn on **GrevCaching**. Switching it off stops KV tracking and rollover while keeping reports and settings.
2. For rollover, enable global compression, set **Default mode** to **Off** and disable other compressors. CCR tagging and retrieval are built in.
3. In **OmniProxy → GrevCaching**, enable rollover. Start with **Trigger 90%**, **Keep recent 10%** and **Minimum messages 2**. Select **Apply settings**.

## Turn boundaries

GrevCaching recalculates the retained percentage for each request. When the cutoff lands inside a turn, the entire turn stays live, including the user’s question and its tool results. No-log requests and models that explicitly lack tool support skip rollover.

If a model requests both an archive and a client tool, the client receives its own calls once. The model can request the archive again after the client returns results. Retrieval uses at most three additional model calls.

## Quick local test

1. Use an OmniRoute API key with a tool-capable local model through OpenAI-compatible Chat Completions. Set an 8K context and confirm the dashboard shows it.
2. Send two messages in one chat. Check **KV cache reuse** on the second turn if your server reports cached tokens.
3. Temporarily set **Trigger** to **10%** and **Keep recent** to **1%**. Put a unique code halfway through 2,000 tokens of text. Ask for just “OK”, then send two short follow-ups.
4. Once **Rollover space** grows, ask for the code. Verify the exact answer and a delivered **Gateway retrieval**. Restore your settings.

![GrevCaching context window, KV reuse and turn history](docs/grevcaching-dashboard.png)
