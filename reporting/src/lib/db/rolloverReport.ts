import { getDbInstance } from "./core";

export type Decision = "direct" | "fetch" | "other" | "unknown" | "followup" | "failed";
export type Snapshot = {
  provider: string;
  model: string;
  limit: number | null;
  input: number;
  reclaimed: number;
  blocks: number;
  rolloverGroups?: number[];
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

// Count completed MCP operations separately from model tool-call requests.
// An oversized "try a smaller query" reply did not deliver any archive content.
export function retrievalCounts(range: string, now = Date.now()) {
  const days = range === "all" ? null : range === "30d" ? 30 : range === "7d" ? 7 : 1;
  try {
    return store()
      .prepare(
        `SELECT COUNT(*) AS attempts,
      COUNT(CASE WHEN success=1 AND COALESCE(output_summary,'') NOT LIKE '%"tooLargeForFull":true%' THEN 1 END) AS delivered
      FROM mcp_tool_audit WHERE tool_name='omniroute_ccr_retrieve' AND created_at >= datetime(?, 'unixepoch')`
      )
      .get(days === null ? 0 : Math.floor(now / 1000) - days * 86400) as {
      attempts: number;
      delivered: number;
    };
  } catch {
    return null;
  }
}
