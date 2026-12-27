import { createHash } from "node:crypto";
import { getMemorySettings } from "@/lib/memory/settings";
import { skillRegistry } from "@/lib/skills/registry";
import { allowsAutomaticPrefixCaching } from "../../utils/cacheControlPolicy.ts";
import type { injectMemoryAndSkills } from "./memorySkillsInjection.ts";

type Inject = typeof injectMemoryAndSkills;
type Input = Parameters<Inject>[0];
type Scope = {
  session?: string | null;
  principal?: string | null;
  enabled: boolean;
};
type Snapshot = { stamp: string; expires: number; data: string };
const prefixes = new Map<string, Snapshot>();
const idle = 60 * 60 * 1000;
const hash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

async function policy(owner: string) {
  const settings = await getMemorySettings();
  if (settings.skillsEnabled) await skillRegistry.loadFromDatabase(owner);
  const skills = settings.skillsEnabled
    ? skillRegistry
        .list(owner)
        .map((s) => [s.id, s.version, s.enabled, s.mode, s.updatedAt])
    : [];
  return { settings, revision: hash([settings, skills]) };
}

// Only snapshot additions made by the injector. Never retain the client's history,
// promote messages by matching their text, or reuse a previous request body.
export async function grevPrefix(
  inject: Inject,
  scope: Scope,
  input: Input,
  check = policy,
): ReturnType<Inject> {
  const { body, memoryOwnerId: owner, provider, effectiveModel } = input;
  const messages = body.messages;
  if (
    !scope.enabled ||
    input.grevCachingEnabled === false ||
    !scope.principal ||
    !scope.session ||
    !owner ||
    input.backgroundReason ||
    provider !== "llama-cpp" ||
    input.sourceFormat !== "openai" ||
    input.targetFormat !== "openai" ||
    !allowsAutomaticPrefixCaching(input.connectionCacheOverride) ||
    body.cache_prompt === false ||
    !Array.isArray(messages) ||
    body.system != null ||
    body.input != null ||
    (body.tools != null && !Array.isArray(body.tools))
  )
    return inject(input);
  const first = messages.findIndex((m) => m?.role === "user");
  if (first < 0) return inject(input);
  const content = messages.findLast((m) => m?.role === "user")?.content;
  const latest = Array.isArray(content)
    ? content.map((p) => p?.text ?? "").join("")
    : content;
  if (typeof latest === "string" && /^\s*\/skills?\b/i.test(latest))
    return inject(input);
  const now = Date.now();
  for (const [key, entry] of prefixes)
    if (entry.expires <= now) prefixes.delete(key);
  const key = hash([
    scope.principal,
    owner,
    scope.session,
    provider,
    effectiveModel,
    body.stream === true,
  ]);
  const current = await check(owner).catch(() => null);
  if (!current) {
    prefixes.delete(key);
    return inject(input);
  }
  const tools = Array.isArray(body.tools) ? body.tools : [];
  const stamp = hash([current.revision, messages.slice(0, first + 1), tools]);
  const cached = prefixes.get(key);
  let data: string;
  if (cached?.stamp === stamp) {
    data = cached.data;
  } else {
    prefixes.delete(key);
    const result = await inject(input);
    const { messages: out, tools: merged = [] } = result.body;
    if (
      !Array.isArray(out) ||
      !Array.isArray(merged) ||
      !result.memorySettings ||
      result.memorySettings.enabled !== current.settings.enabled ||
      result.memorySettings.skillsEnabled !== current.settings.skillsEnabled ||
      merged.length < tools.length ||
      tools.some((tool, i) => tool !== merged[i])
    )
      return result;
    let cursor = 0;
    const extra: unknown[] = [];
    for (const m of out) {
      if (cursor < messages.length && m === messages[cursor]) cursor++;
      else if (m?.role === "system" && typeof m.content === "string")
        extra.push(m);
      else return result;
    }
    if (cursor !== messages.length) return result;
    data = JSON.stringify({
      extra,
      added: merged.slice(tools.length),
      memoryText: result.memoryText,
      builtinToolNames: result.builtinToolNames,
      injectedCustomSkillNames: result.injectedCustomSkillNames,
    });
    if (Buffer.byteLength(data) > 128 * 1024) return result;
  }
  prefixes.delete(key);
  if (prefixes.size >= 128) prefixes.delete(prefixes.keys().next().value!);
  prefixes.set(key, { stamp, data, expires: now + idle });
  const { extra, added, ...metadata } = JSON.parse(data);
  return {
    ...metadata,
    memorySettings: current.settings,
    body: {
      ...body,
      messages: [
        ...messages.slice(0, first),
        ...extra,
        ...messages.slice(first),
      ],
      ...(added.length ? { tools: [...tools, ...added] } : {}),
    },
  };
}
