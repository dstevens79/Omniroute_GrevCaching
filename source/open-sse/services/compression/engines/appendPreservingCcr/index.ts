import { PACK_AFTER, PACK_HEADER, indexLine } from "./packedIndex.ts";
import { createHash } from "node:crypto";
import { rolloverInputBudget } from "../../contextRollover/inputBudget.ts";
import { ROLLOVER_REPLACEMENT, responseInputIndex } from "../../bodyAdapter.ts";
import { createCompressionStats, estimateCompressionTokens } from "../../stats.ts";
import { DEFAULT_APPEND_PRESERVING_CCR_CONFIG, type CompressionResult } from "../../types.ts";
import { tryStoreBlock } from "../ccr/index.ts";
import { CCR_PROTOCOL_MARKER_SENTINEL } from "../ccr/protocolInstruction.ts";
import type {
  CompressionEngine,
  CompressionEngineApplyOptions,
  EngineConfigField,
  EngineValidationResult,
} from "../types.ts";

const ENGINE_ID = "append-preserving-ccr";

type MessageLike = {
  role?: unknown;
  content?: unknown;
  tool_calls?: unknown;
  [key: string]: unknown;
};

function isCcrMarker(content: unknown): content is string {
  return (
    typeof content === "string" &&
    (content.startsWith(PACK_HEADER) ||
      /^\[CCR (?:retrieve|archive) hash=[0-9a-f]{24} chars=\d+\]/.test(content))
  );
}

function hasToolCall(message: MessageLike): boolean {
  return (
    Array.isArray(message.tool_calls) ||
    Boolean(message.function_call && typeof message.function_call === "object")
  );
}

function isToolResult(message: MessageLike | undefined): boolean {
  return message?.role === "tool" || message?.role === "function";
}

function isArchivableMessage(message: MessageLike): boolean {
  return (
    ["user", "assistant", "tool", "function"].includes(String(message.role)) &&
    (message.content !== undefined || (message.role === "assistant" && hasToolCall(message))) &&
    !(isToolResult(message) && responseInputIndex(message) !== undefined) &&
    !isCcrMarker(textContent(message.content)) &&
    !(
      typeof message.content === "string" &&
      (message.content.startsWith(CCR_PROTOCOL_MARKER_SENTINEL) ||
        message.content.startsWith(CCR_ROLLOVER_SENTINEL))
    )
  );
}

function buildArchiveMarker(hash: string, chars: number): string {
  return `[CCR retrieve hash=${hash} chars=${chars}]`;
}

function splitArchiveSections(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const sections: string[] = [];
  let start = 0;
  while (start < text.length) {
    const tentativeEnd = Math.min(text.length, start + maxChars);
    if (tentativeEnd === text.length) {
      sections.push(text.slice(start));
      break;
    }
    const whitespace = text.lastIndexOf(" ", tentativeEnd);
    const newline = text.lastIndexOf("\n", tentativeEnd);
    const boundary = Math.max(whitespace, newline);
    const end = boundary > start + Math.floor(maxChars / 2) ? boundary + 1 : tentativeEnd;
    sections.push(text.slice(start, end));
    start = end;
  }
  return sections;
}

function sectionPreview(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 360);
}

type ArchiveUnit = { kind: "exchange" | "special"; messages: MessageLike[] };

function textContent(content: unknown): string | null {
  if (typeof content === "string") return content;
  if (!Array.isArray(content) || !content.length) return null;
  if (
    !content.every(
      (p) =>
        p && ["text", "input_text", "output_text"].includes(p.type) && typeof p.text === "string"
    )
  )
    return null;
  return content.map((p) => p.text).join("");
}

function isPlainConversationMessage(message: MessageLike): boolean {
  return (
    (message.role === "user" || message.role === "assistant") &&
    textContent(message.content) !== null &&
    !hasToolCall(message)
  );
}

/** Keep exchanges intact; leave instructions live and preserve tool-call chains. */
function buildArchiveUnits(messages: MessageLike[]): Array<{ start: number; unit: ArchiveUnit }> {
  const units: Array<{ start: number; unit: ArchiveUnit }> = [];
  for (let index = 0; index < messages.length; index++) {
    const current = messages[index];
    if (!isArchivableMessage(current)) continue;

    const next = messages[index + 1];
    if (
      current.role === "user" &&
      isPlainConversationMessage(current) &&
      next?.role === "assistant" &&
      isArchivableMessage(next) &&
      (responseInputIndex(current) === undefined ||
        responseInputIndex(next) === responseInputIndex(current)! + 1) &&
      isPlainConversationMessage(next)
    ) {
      units.push({ start: index, unit: { kind: "exchange", messages: [current, next] } });
      index++;
      continue;
    }

    if (isPlainConversationMessage(current)) {
      // A boundary may cut between the user prompt and assistant reply (or a
      // tool call may sit between them). Preserve that message as its own
      // role-aware block rather than leaving an arbitrarily large orphan live.
      units.push({ start: index, unit: { kind: "special", messages: [current] } });
      continue;
    }

    if (hasToolCall(current)) {
      const chain = [current];
      let cursor = index + 1;
      while (cursor < messages.length && isToolResult(messages[cursor])) {
        chain.push(messages[cursor]);
        cursor++;
      }
      units.push({ start: index, unit: { kind: "special", messages: chain } });
      while (index + 1 < cursor) index++;
      continue;
    }

    if (isToolResult(current)) {
      const start = index;
      const chain = [current];
      while (isToolResult(messages[index + 1])) chain.push(messages[++index]);
      units.push({ start, unit: { kind: "special", messages: chain } });
      continue;
    }
  }
  return units;
}

function encodeArchiveUnit(unit: ArchiveUnit): { text: string; preview: string } {
  if (unit.kind === "exchange") {
    const [user, assistant] = unit.messages;
    const text = `${textContent(user.content)!}\n\n${textContent(assistant.content)!}`;
    return { text, preview: sectionPreview(textContent(user.content)!) };
  }
  const text = JSON.stringify({
    format: "omniroute-ccr-message-block-v1",
    messages: unit.messages,
  });
  const preview = unit.messages
    .map((message) => {
      const content =
        typeof message.content === "string"
          ? message.content
          : Array.isArray(message.content)
            ? message.content
                .map((part) =>
                  part &&
                  typeof part === "object" &&
                  typeof (part as Record<string, unknown>).text === "string"
                    ? (part as Record<string, unknown>).text
                    : ""
                )
                .filter(Boolean)
                .join(" ")
            : "";
      const toolNames = Array.isArray(message.tool_calls)
        ? message.tool_calls
            .map((call) =>
              call && typeof call === "object"
                ? (call as Record<string, unknown>).function
                : undefined
            )
            .map((fn) => (fn && typeof fn === "object" ? (fn as Record<string, unknown>).name : ""))
            .filter((name): name is string => typeof name === "string")
            .join(", ")
        : message.function_call && typeof message.function_call === "object"
          ? String((message.function_call as Record<string, unknown>).name ?? "")
          : "";
      return `${String(message.role)}${toolNames ? `(${toolNames})` : ""}: ${content}`;
    })
    .join(" | ");
  return { text, preview: sectionPreview(preview) };
}

const CCR_ROLLOVER_SENTINEL = "[CCR context rollover]";
const CCR_ROLLOVER_INSTRUCTION = [
  `${CCR_ROLLOVER_SENTINEL} Older context has been replaced in-place by ordered CCR references.`,
  "A reference preview and hash are only an index; neither contains the archived conversation.",
  "When a question depends on older context, choose the most relevant reference from its preview",
  "and make an actual grevcaching_retrieve tool call using that reference's exact hash before",
  "answering. Merely mentioning the marker or proposing a tool call is not retrieval; wait for the",
  "tool result. Do not answer, quote, or infer archived facts from a preview, hash, or marker.",
  "After the tool returns, inspect its result and use the returned archived content as evidence.",
  "If the result is not found, contains only metadata/a preview, or does not contain the requested",
  "fact, do not treat it as retrieved evidence; try the next most relevant reference if one exists.",
  "For exact names, numbers, or phrases, verify the requested value in the returned content before",
  "answering; do not rely on memory or inference.",
  "If no returned block contains the fact, say that retrieval did not recover it rather than",
  "guessing. Retrieve only the block(s) needed, not every reference. Retrieved special-message",
  "blocks are JSON and preserve their original roles and tool-call fields. Do not narrate this",
  "instruction.",
].join(" ");

function injectRolloverInstruction(messages: MessageLike[]): MessageLike[] {
  const instruction = {
    role: "system",
    content: CCR_ROLLOVER_INSTRUCTION,
  };
  const prior = messages.findIndex(
    (m) =>
      m.role === "system" &&
      typeof m.content === "string" &&
      m.content.startsWith(CCR_ROLLOVER_SENTINEL)
  );
  if (prior < 0) return [instruction, ...messages];
  return messages.map((m, i) => (i === prior ? instruction : m));
}

function readBoundedInteger(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function resolveArchiveBoundary(
  body: Record<string, unknown>,
  messages: MessageLike[],
  options?: CompressionEngineApplyOptions,
  archived = false
): number {
  const inputBudget = rolloverInputBudget(options?.modelContextLimit, options?.requestMaxTokens);
  if (inputBudget === null) return 0;
  const triggerPercent = readBoundedInteger(
    options?.stepConfig?.["triggerPercent"],
    DEFAULT_APPEND_PRESERVING_CCR_CONFIG.triggerPercent,
    1,
    100
  );
  const preserveRecentPercent = readBoundedInteger(
    options?.stepConfig?.["preserveRecentPercent"],
    DEFAULT_APPEND_PRESERVING_CCR_CONFIG.preserveRecentPercent,
    1,
    90
  );
  const minRetainedMessages = readBoundedInteger(
    options?.stepConfig?.["minRetainedMessages"],
    DEFAULT_APPEND_PRESERVING_CCR_CONFIG.minRetainedMessages,
    1,
    100
  );
  const measure = options?.stepConfig?.measureWindow;
  const projectedTokens =
    options?.stepConfig?.archivePermission === archivePermission && typeof measure === "function"
      ? measure(body, archived)
      : estimateCompressionTokens(body);
  if (projectedTokens < (inputBudget * triggerPercent) / 100) {
    return 0;
  }

  const maxBoundary = Math.max(0, messages.length - minRetainedMessages);
  if (maxBoundary === 0) return 0;

  const tailBudget = inputBudget * (preserveRecentPercent / 100);
  let tailTokens = 0;
  for (let index = messages.length - 1; index >= 0; index--) {
    tailTokens += estimateCompressionTokens({ messages: [messages[index]] });
    if (tailTokens < tailBudget) continue;
    // Retain the crossing message and the whole user turn containing it. Count
    // limits can push the cut further back, never past the current question.
    let cut = Math.min(index, maxBoundary);
    while (cut > 0 && messages[cut].role !== "user") cut--;
    return cut;
  }
  return 0;
}

const SCHEMA: EngineConfigField[] = [
  {
    key: "triggerPercent",
    type: "number",
    label: "Archive trigger percent",
    description: "Start archiving when the input reaches this percent of the context budget.",
    defaultValue: 90,
    min: 1,
    max: 100,
  },
  {
    key: "preserveRecentPercent",
    type: "number",
    label: "Direct tail percent",
    description: "Keep this recent portion of the input context as direct messages.",
    defaultValue: 10,
    min: 1,
    max: 90,
  },
  {
    key: "minArchiveChars",
    type: "number",
    label: "Minimum archive characters",
    description: "Only replace eligible history when the resulting archive is at least this large.",
    defaultValue: DEFAULT_APPEND_PRESERVING_CCR_CONFIG.minArchiveChars,
    min: 1,
    max: 1_000_000,
  },
  {
    key: "minRetainedMessages",
    type: "number",
    label: "Minimum direct messages",
    description:
      "Keep at least this many recent messages direct, even when the tail budget is small.",
    defaultValue: DEFAULT_APPEND_PRESERVING_CCR_CONFIG.minRetainedMessages,
    min: 1,
    max: 100,
  },
  {
    key: "maxArchiveSectionChars",
    type: "number",
    label: "Archive section size",
    description: "Split older exchanges into independently retrievable CCR sections.",
    defaultValue: DEFAULT_APPEND_PRESERVING_CCR_CONFIG.maxArchiveSectionChars,
    min: 1_000,
    max: 1_000_000,
  },
];

function validateConfig(config: Record<string, unknown>): EngineValidationResult {
  for (const [key, min, max] of [
    ["triggerPercent", 1, 100],
    ["preserveRecentPercent", 1, 90],
    ["minArchiveChars", 1, 1_000_000],
    ["minRetainedMessages", 1, 100],
    ["maxArchiveSectionChars", 1_000, 1_000_000],
  ] as const) {
    const percentage = config[key];
    if (
      percentage !== undefined &&
      (typeof percentage !== "number" || percentage < min || percentage > max)
    ) {
      return { valid: false, errors: [`${key} must be between ${min} and ${max}`] };
    }
  }
  return { valid: true, errors: [] };
}

// Generic compression plans cannot authorize persistence. Only the authenticated
// rollover handler supplies this in-process token after checking privacy and tools.
export const archivePermission = Symbol("rollover permission");

// Store only a position and fingerprints. Rebuild references from the authenticated
// request, never grant retrieval rights from a prior request or keep its messages.
type Cut = { count: number; digest: string; packedThrough: number; batches: number };
const cuts = new Map<string, Cut>();
function digestPrefix(messages: MessageLike[], count: number) {
  const hash = createHash("sha256");
  for (let i = 0; i < count; i++) hash.update(JSON.stringify(messages[i])).update("\n");
  return hash.digest("hex");
}

function materialize(
  messages: MessageLike[],
  boundary: number,
  options?: CompressionEngineApplyOptions,
  previous?: Cut
) {
  const candidates = messages.slice(0, boundary) as MessageLike[];
  const minArchiveChars = readBoundedInteger(
    options?.stepConfig?.["minArchiveChars"],
    DEFAULT_APPEND_PRESERVING_CCR_CONFIG.minArchiveChars,
    1,
    1_000_000
  );
  const maxArchiveSectionChars = readBoundedInteger(
    options?.stepConfig?.["maxArchiveSectionChars"],
    DEFAULT_APPEND_PRESERVING_CCR_CONFIG.maxArchiveSectionChars,
    1_000,
    1_000_000
  );
  const markersByStart = new Map<number, { count: number; markers: MessageLike[] }>();
  for (const { start, unit } of buildArchiveUnits(candidates)) {
    const { text: archivedText, preview } = encodeArchiveUnit(unit);
    if (archivedText.length < minArchiveChars) continue;
    // Special messages are atomic: never split a tool call from its result or
    // split a structured message into fragments that cannot be parsed.
    const sections =
      unit.kind === "special"
        ? [archivedText]
        : splitArchiveSections(archivedText, maxArchiveSectionChars);
    const markers: MessageLike[] = [];
    for (let sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
      const section = sections[sectionIndex];
      const stored = tryStoreBlock(section, options?.principalId, {
        source: "compression",
        contentType:
          unit.kind === "special"
            ? "application/json; purpose=append-preserving-message-block"
            : "text/plain; purpose=append-preserving-history-section",
      });
      if (!stored.stored) continue;
      const sectionLabel =
        sections.length > 1 ? `Section ${sectionIndex + 1}/${sections.length}. ` : "";
      const sectionPreviewText = sections.length > 1 ? sectionPreview(section) : preview;
      const detail = `\n${sectionLabel}Preview: ${sectionPreviewText}`;
      const source = responseInputIndex(unit.messages[0]);
      markers.push({
        ...(source === undefined
          ? {}
          : { [ROLLOVER_REPLACEMENT]: { start: source, count: unit.messages.length } }),
        role: "assistant",
        content: `${buildArchiveMarker(stored.hash, section.length)}${detail}`,
      });
    }
    // Never replace an exchange partially: an omitted section would make the
    // ordered archive lossy even though the remaining markers are valid.
    if (markers.length === sections.length) {
      markersByStart.set(start, { count: unit.messages.length, markers });
    }
  }
  if (!markersByStart.size) return null;

  // Count successful batches, never individual sections, retries or turns.
  const added = [...markersByStart.keys()].some((i) => i >= (previous?.count ?? 0));
  let batches = (previous?.batches ?? 0) + (added ? 1 : 0);
  let packedThrough = previous?.packedThrough ?? 0;
  if (batches >= PACK_AFTER) {
    packedThrough = boundary;
    batches = 0;
  }
  const newMessages: MessageLike[] = [];
  const lines: string[] = [];
  const flush = () => {
    if (!lines.length) return;
    newMessages.push({ role: "assistant", content: PACK_HEADER + lines.join("\n") });
    lines.length = 0;
  };
  for (let index = 0; index < messages.length; index++) {
    const replacement = markersByStart.get(index);
    if (replacement) {
      if (index < packedThrough) {
        for (const marker of replacement.markers) lines.push(indexLine(String(marker.content)));
      } else {
        flush();
        newMessages.push(...replacement.markers);
      }
      index += replacement.count - 1;
      continue;
    }
    // Never move references across a retained exchange or instruction.
    flush();
    newMessages.push(messages[index] as MessageLike);
  }

  flush();
  return { messages: injectRolloverInstruction(newMessages), packedThrough, batches };
}

export const appendPreservingCcrEngine: CompressionEngine = {
  id: ENGINE_ID,
  name: "Append-Preserving CCR",
  description: "Archives eligible old conversation segments into ordered CCR references.",
  icon: "archive",
  targets: ["messages"],
  stackable: true,
  stackPriority: 4,
  metadata: {
    id: ENGINE_ID,
    name: "Append-Preserving CCR",
    description:
      "Archives ordered conversation and special-message blocks while preserving the live tail.",
    inputScope: "messages",
    targetLatencyMs: 2,
    supportsPreview: true,
    stable: true,
  },

  apply(body: Record<string, unknown>, options?: CompressionEngineApplyOptions): CompressionResult {
    if (options?.config?.grevCachingEnabled === false)
      return { body, compressed: false, stats: null };
    const messages = body["messages"];
    if (!Array.isArray(messages)) return { body, compressed: false, stats: null };

    const config = options?.stepConfig;
    const scope =
      config?.archivePermission === archivePermission && typeof config.rolloverScope === "string"
        ? createHash("sha256")
            .update(
              JSON.stringify([
                config.rolloverScope,
                config.minArchiveChars,
                config.maxArchiveSectionChars,
              ])
            )
            .digest("hex")
        : undefined;
    const previous = scope ? cuts.get(scope) : undefined;
    let frozen = 0;
    let projected: MessageLike[] | null = null;
    if (
      previous &&
      previous.count < messages.length &&
      messages[previous.count]?.role === "user" &&
      digestPrefix(messages, previous.count) === previous.digest
    ) {
      frozen = previous.count;
      projected = materialize(messages, frozen, options, previous)?.messages ?? null;
      if (!projected) frozen = 0;
    }
    // Check the actual compacted prompt. Compute the whole-turn tail from the
    // original transcript so the cut remains in the client's coordinate system.
    const effective = projected ? { ...body, messages: projected } : body;
    let boundary = resolveArchiveBoundary(effective, messages, options, !!projected);
    if (boundary > frozen) {
      for (const { start, unit } of buildArchiveUnits(messages)) {
        if (start < boundary && boundary < start + unit.messages.length) {
          boundary = start;
          break;
        }
      }
    }
    if (boundary > frozen) {
      const updated = materialize(messages, boundary, options, frozen ? previous : undefined);
      if (updated) {
        projected = updated.messages;
        if (scope) {
          cuts.delete(scope);
          cuts.set(scope, {
            count: boundary,
            digest: digestPrefix(messages, boundary),
            batches: updated.batches,
            packedThrough: updated.packedThrough,
          });
          if (cuts.size > 512) cuts.delete(cuts.keys().next().value!);
        }
      }
    } else if (scope && previous && frozen) {
      cuts.delete(scope);
      cuts.set(scope, previous);
    }
    if (!projected) return { body, compressed: false, stats: null };
    const newBody = { ...body, messages: projected };
    return {
      body: newBody,
      compressed: true,
      stats: createCompressionStats(
        body,
        newBody,
        "stacked",
        [ENGINE_ID],
        ["append-preserving-ccr-archived-history"],
        0
      ),
    };
  },

  compress(body: Record<string, unknown>, config?: Record<string, unknown>): CompressionResult {
    return this.apply(body, { stepConfig: config ?? {} });
  },

  getConfigSchema(): EngineConfigField[] {
    return SCHEMA;
  },

  validateConfig,
};

export { resetCcrStore, retrieveBlock } from "../ccr/index.ts";
