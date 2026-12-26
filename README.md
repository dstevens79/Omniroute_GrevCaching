# GrevCaching

GrevCaching does two things for OmniRoute conversations.

1. **Preserves prior turns for 1:1 KV cache reuse.** With 50,000 tokens cached and 6,000 new tokens, the model only needs to process the new 6,000 if the server kept the cache. The dashboard shows how much it actually reused and reread.
2. **Extends conversation history with CCR rollover.** At your chosen percentage of the input budget, GrevCaching replaces older exchanges with compact CCR tags. Recent messages stay in the window. The gateway gives the model a built-in tool to retrieve original text on demand.

Local tests suggest **roughly 22× the usual conversation length** and **about 20 MB of cumulative text** with a 768K-token window. The live window stays at 768K tokens, and the in-memory archive holds up to 16 MiB per API key.

## Install

Save the [single patch](https://raw.githubusercontent.com/dstevens79/Omniroute_GrevCaching/main/patches/grevcaching-v3.8.56.patch) as `grevcaching.patch` in a clean [OmniRoute v3.8.56 checkout](https://github.com/cheaper-inference/OmniRoute/commit/1644dcc888f310047d4938f003ea535579475485). Run these commands there.

```sh
git apply --check grevcaching.patch
git apply grevcaching.patch
npm run dev
```

## Set up

1. In **Compression Settings**, enable global compression, set **Default mode** to **Off** and disable other compressors. GrevCaching includes CCR tagging.
2. Open **OmniProxy → GrevCaching**. Enable rollover, set **Trigger** to **90%**, **Keep recent** to **10%** and **Minimum messages** to **2**. Select **Apply settings**.

## Quick local test

1. Use an OmniRoute API key with a tool-capable local model through OpenAI-compatible Chat Completions. Set an 8K context and confirm the dashboard shows it.
2. Send two messages in one chat. Check **KV cache reuse** on the second turn if your server reports cached tokens.
3. Temporarily set **Trigger** to **10%** and **Keep recent** to **1%**. Put a unique code halfway through 2,000 tokens of text. Ask for just “OK”, then send two short follow-ups.
4. Once **Rollover space** grows, ask for the code. Verify the exact answer and a delivered **Gateway retrieval**. Restore your settings.

![GrevCaching context window, KV reuse and turn history](docs/grevcaching-dashboard.png)
