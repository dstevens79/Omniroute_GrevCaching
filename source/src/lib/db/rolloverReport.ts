import { getDbInstance } from "./core";

export type Decision = "direct" | "fetch" | "other" | "unknown" | "followup" | "failed";
export type Snapshot = {
  chatKey?: string; // Scoped fingerprint only, never the client session identifier.
  provider: string;
  model: string;
  limit: number | null;
  input: number;
  reclaimed: number;
  blocks: number;
  rolloverGroups?: number[];
  packedReferences?: number;
  packedGroups?: number;
  retainedAtCut?: number;
  originalChars?: number;
  referenceChars?: number;
  newReferences?: number;
  priorWindow?: number | null;
  trigger: number;
  reason: string;
  compacted: boolean;
  followup: boolean;
};
export type Result = {
  outcome: Decision;
  gatewayAttempts?: number;
  gatewayDelivered?: number;
  completion?: number | null;
  cache: number | null;
  prompt: number | null;
  ttft: number | null;
};
export type Sample = Snapshot & Result & { at: number };
let ready: unknown;
function store() {
  const db = getDbInstance();
  if (db !== ready) {
    db.exec(`CREATE TABLE IF NOT EXISTS rollover_samples (
   seq INTEGER PRIMARY KEY, request_id TEXT UNIQUE NOT NULL, at INTEGER NOT NULL,
   snapshot TEXT NOT NULL, result TEXT
 )`);
    ready = db;
  }
  return db;
}
// Keep only numeric measurements, model identifiers and classifications. No message bodies or hashes.
export function beginSample(id: string, snapshot: Snapshot, at = Date.now()) {
  const db = store();
  db.prepare("INSERT OR REPLACE INTO rollover_samples (request_id,at,snapshot) VALUES (?,?,?)").run(
    id,
    at,
    JSON.stringify(snapshot)
  );
  db.prepare(
    "DELETE FROM rollover_samples WHERE seq <= (SELECT MAX(seq)-4096 FROM rollover_samples)"
  ).run();
}
export function finishSample(id: string, result: Result) {
  store()
    .prepare("UPDATE rollover_samples SET result=? WHERE request_id=? AND result IS NULL")
    .run(JSON.stringify(result), id);
}
export function readRolloverReport(range: string, now = Date.now()): Sample[] {
  const days = range === "all" ? null : range === "30d" ? 30 : range === "7d" ? 7 : 1;
  const rows = store()
    .prepare(
      "SELECT at,snapshot,result FROM rollover_samples WHERE at>=? ORDER BY seq DESC LIMIT 4096"
    )
    .all(days === null ? 0 : now - days * 86400000) as {
    at: number;
    snapshot: string;
    result: string | null;
  }[];
  return rows.map((row) => ({
    ...JSON.parse(row.snapshot),
    at: row.at,
    ...(row.result
      ? JSON.parse(row.result)
      : { outcome: "unknown", cache: null, prompt: null, ttft: null }),
  }));
}
