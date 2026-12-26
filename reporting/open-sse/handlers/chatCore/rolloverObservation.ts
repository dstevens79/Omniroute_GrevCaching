import { resolveCcrRetrieveToolName } from "../../services/compression/engines/ccr/protocolInstruction.ts";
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
  return !!resolveCcrRetrieveToolName({ tools: calls });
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
    ...outputs.filter((o) => o.type === "function_call" || o.type === "mcp_call"),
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
    prompt: number(u.prompt_tokens ?? u.input_tokens),
    cache: number(
      u.cache_read_input_tokens ??
        u.cached_tokens ??
        record(u.prompt_tokens_details).cached_tokens ??
        record(u.input_tokens_details).cached_tokens
    ),
    ttft: number(ttft),
  };
}
