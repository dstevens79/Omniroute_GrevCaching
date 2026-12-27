import { createHash } from "node:crypto";

import type { Decision, Result } from "@/lib/db/rolloverReport";

type Obj = Record<string, unknown>;
const record = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(record) : []);
const number = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
function parts(m: Obj) {
  return [
    ...list(m.tool_calls),
    ...list(m.content).filter((c) => c.type === "tool_use"),
    ...(m.function_call ? [m.function_call] : []),
  ];
}
function fetchTool(calls: unknown[]) {
  return calls
    .map(record)
    .some((c) => (record(c.function).name ?? c.name) === "grevcaching_retrieve");
}
export function priorFetch(body: Obj) {
  const history = list(body.messages ?? body.input);
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m.role === "user" && !list(m.content).some((c) => c.type === "tool_result")) break;
    if (fetchTool(parts(m)) || (m.type === "function_call" && fetchTool([m]))) return true;
  }
  return false;
}
export function markerCount(body: Obj) {
  let n = 0;
  for (const m of list(body.messages ?? body.input)) {
    const c = m.content;
    if (m.role !== "assistant") continue;
    if (
      typeof c === "string"
        ? c.startsWith("[CCR retrieve hash=")
        : list(c).some(
            (p) => typeof p.text === "string" && p.text.startsWith("[CCR retrieve hash=")
          )
    )
      n++;
  }
  return n;
}
function text(v: unknown): boolean {
  return typeof v === "string"
    ? !!v.trim()
    : list(v).some(
        (x) =>
          (x.type === "text" || x.type === "output_text") &&
          typeof x.text === "string" &&
          !!x.text.trim()
      );
}
function classify(value: unknown): Decision {
  const r = record(value),
    choices = list(r.choices),
    first = choices[0],
    msg = record(first?.message);
  const outputs = list(r.output);
  const calls = [
    ...choices.flatMap((c) => parts(record(c.message))),
    ...parts(r),
    ...outputs.filter((o) => o.type === "function_call"),
  ];
  if (fetchTool(calls)) return "fetch";
  if (calls.length || first?.finish_reason === "tool_calls" || r.stop_reason === "tool_use")
    return "other";
  if (choices.length === 1 && first.finish_reason === "stop" && text(msg.content) && !msg.refusal)
    return "direct";
  if (r.stop_reason === "end_turn" && text(r.content)) return "direct";
  if (
    r.status === "completed" &&
    outputs.every((o) => o.type === "message" || o.type === "reasoning") &&
    outputs.some((o) => o.type === "message" && text(o.content))
  )
    return "direct";
  return "unknown";
}
export function observation(
  body: unknown,
  usage: unknown,
  ttft: unknown,
  failed = false,
  followup = false,
  internal = false
): Result {
  const u = record(usage),
    outcome = classify(body);
  return {
    outcome: failed
      ? "failed"
      : followup
        ? "followup"
        : internal && outcome !== "fetch"
          ? "unknown"
          : outcome,
    completion:
      internal || failed || u.estimated === true
        ? null
        : number(u.completion_tokens ?? u.output_tokens),
    prompt: internal || u.estimated === true ? null : number(u.prompt_tokens ?? u.input_tokens),
    cache:
      internal || u.estimated === true
        ? null
        : number(
            u.cache_read_input_tokens ??
              u.cached_tokens ??
              record(u.prompt_tokens_details).cached_tokens ??
              record(u.input_tokens_details).cached_tokens
          ),
    ttft: number(ttft),
  };
}

// Link only successive requests within one principal, conversation, provider and model.
// Keep identifiers and marker identities in memory only. An overlapping request has no baseline.
type Previous = {
  markers: string[];
  sizes: number[];
  window: number | null;
  waiting: boolean;
  overlap: boolean;
};
const histories = new Map<string, Previous>();
export function resetWindowHistory() {
  histories.clear();
}
export function startWindow(scope: unknown[] | null, body: Obj, estimate: (v: unknown) => number) {
  const key = scope ? createHash("sha256").update(JSON.stringify(scope)).digest("hex") : null;
  const last = key ? histories.get(key) : undefined;
  const markers: string[] = [],
    weights: number[] = [];
  let referenceChars = 0;
  let originalChars = 0,
    instruction = 0;
  for (const m of list(body.messages ?? body.input)) {
    const c =
      typeof m.content === "string"
        ? m.content
        : list(m.content)
            .map((p) => p.text)
            .join("");
    if (m.role === "system" && c.startsWith("[CCR context rollover]")) {
      instruction += estimate([m]);
      referenceChars += c.length;
    }
    const match = m.role === "assistant" && /^\[CCR retrieve hash=([^ \]]+) chars=(\d+)\]/.exec(c);
    if (!match) continue;
    markers.push(match[1]);
    referenceChars += c.length;
    weights.push(estimate([m]));
    originalChars += Number(match[2]);
  }
  // Repeated markers are still present in the current prompt. Group only newly appended
  // references as the next rollover, never count the same old batch twice.
  const extendsLast =
    !!last &&
    last.markers.length <= markers.length &&
    last.markers.every((m, i) => m === markers[i]);
  // A front trim can hide the first tags for one request. Only carry the
  // original boundaries forward if every visible hash matches the exact suffix.
  // Never put a missing tag back into the prompt or count it as currently visible.
  const gap = last ? last.markers.length - markers.length : 0;
  const missing =
    last && gap > 0 && markers.length > 0 && markers.every((m, i) => m === last.markers[gap + i])
      ? gap
      : 0;
  const sizes = last && (extendsLast || missing) ? [...last.sizes] : [];
  const added = missing ? 0 : markers.length - (extendsLast ? last.markers.length : 0);
  if (added) sizes.push(added);
  if (weights.length) weights[0] += instruction;
  let offset = -missing;
  const rolloverGroups: number[] = [];
  for (const n of sizes) {
    const start = Math.max(0, offset);
    offset += n;
    if (offset > start)
      rolloverGroups.push(weights.slice(start, offset).reduce((a, b) => a + b, 0));
  }
  const comparable = last && !last.waiting && (extendsLast || missing) && !added;
  const priorWindow = comparable ? last.window : null;
  const state: Previous = {
    markers: last && missing ? last.markers : markers,
    sizes,
    window: null,
    waiting: true,
    overlap: !!last?.waiting,
  };
  if (key) {
    histories.delete(key);
    histories.set(key, state);
    if (histories.size > 512) histories.delete(histories.keys().next().value!);
  }
  return {
    snapshot: { rolloverGroups, originalChars, referenceChars, newReferences: added, priorWindow },
    finish(r: Result) {
      if (!state.waiting) return;
      state.waiting = false;
      if (
        r.outcome === "failed" &&
        key &&
        histories.get(key) === state &&
        last &&
        !last.waiting &&
        !state.overlap
      ) {
        histories.set(key, last);
        return;
      }
      if (!state.overlap && r.outcome !== "failed" && r.prompt && r.completion != null)
        state.window = r.prompt + r.completion;
    },
  };
}
