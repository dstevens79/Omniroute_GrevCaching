"use client";
import { useState, useEffect } from "react";
import type { Sample } from "@/lib/db/rolloverReport";
import { contextBar, wins } from "./rolloverMetrics";
import styles from "./rollover.module.css";

type Settings = {
  enabled: boolean;
  contextRollover?: {
    enabled: boolean;
    triggerPercent: number;
    preserveRecentPercent: number;
    minRetainedMessages: number;
  };
};
const fmt = (x: number | null) => (x == null ? "—" : Math.round(x).toLocaleString());
const percent = (x: number | null) => (x == null ? "—" : x.toFixed(1) + "%");
const keyOf = (s: Sample) => s.provider + "/" + s.model;
const reason: Record<string, string> = {
  archived: "History archived",
  "no-tool": "Retrieval tool missing",
  "no-limit": "Window unknown",
  "opt-out": "Request opted out",
  excluded: "Model excluded",
  "prompt-only": "Prompt cleanup only",
  "no-change": "History unchanged",
};
function outcome(s: Sample) {
  if (!s.blocks) return reason[s.reason] ?? "No archive";
  return {
    direct: "No fetch · win",
    fetch: "Fetch requested",
    followup: "After fetch",
    other: "Other tool",
    unknown: "Unverified",
    failed: "Incomplete",
  }[s.outcome];
}
function Gauge({ sample: s }: { sample: Sample }) {
  const bar = contextBar(s);
  return (
    <div>
      <div className={styles.top}>
        <div>
          <small>Latest request</small>
          <h3>{s.model}</h3>
          <span>
            {s.provider} · {new Date(s.at).toLocaleString()}
          </span>
        </div>
        <div className={styles.right}>
          <strong>
            {fmt(bar.used)} <span>/ {fmt(s.limit)}</span>
          </strong>
          <span>{bar.measured ? "provider-reported prompt tokens" : "estimated input tokens"}</span>
        </div>
      </div>
      {s.limit && bar.usedPct != null ? (
        <div
          role="img"
          aria-label={
            fmt(bar.used) +
            " used, " +
            fmt(bar.free) +
            " free including " +
            fmt(bar.recovered) +
            " reclaimed"
          }
          className={styles.track}
        >
          <div className={styles.used} style={{ width: bar.usedPct + "%" }} />
          <div className={styles.saved} style={{ width: bar.coveredPct + "%" }} />
          {bar.triggerPct != null && (
            <i
              style={{ left: bar.triggerPct + "%" }}
              title={"Archive trigger at " + fmt(s.trigger) + " tokens"}
            />
          )}
        </div>
      ) : (
        <p>Window unavailable. Set a model context limit to measure headroom.</p>
      )}
      <div className={styles.grid}>
        <div>
          <small>
            <b className={styles.used} />
            Current context
          </small>
          <strong>{fmt(bar.used)}</strong>
          <span>{percent(bar.usedPct)} of the window</span>
        </div>
        <div>
          <small>
            <b className={styles.saved} />
            Rollover coverage
          </small>
          <strong>{fmt(s.reclaimed)}</strong>
          <span>
            {s.blocks} references ·{" "}
            {s.reclaimed < 0 ? "added overhead" : "estimated tokens removed"}
          </span>
        </div>
        <div>
          <small>
            <b className={styles.free} />
            Free context
          </small>
          <strong>{fmt(bar.free)}</strong>
          <span>
            {bar.free === null
              ? "Unknown window"
              : fmt(bar.untouched) + " unused + " + fmt(bar.recovered) + " reclaimed"}
          </span>
        </div>
      </div>
      <div className={styles.note}>
        {reason[s.reason] ?? "Inactive"}
        {s.compacted ? " · Last-resort compaction attempted" : ""}
        {s.trigger > 0 ? " · Trigger at " + fmt(s.trigger) + " tokens" : ""}
        {s.reason === "no-tool"
          ? " · Advertise omniroute_ccr_retrieve in the request to enable rollover."
          : ""}
        {s.reclaimed > bar.recovered && s.limit
          ? " · Only reclaimed tokens inside the window are shaded."
          : ""}{" "}
        Free space includes room for the reply.
      </div>
    </div>
  );
}
export function ReportBody({ samples }: { samples: Sample[] }) {
  const [filter, setFilter] = useState("");
  const options = [...new Set(samples.map(keyOf))];
  const rows = filter ? samples.filter((s) => keyOf(s) === filter) : samples;
  const stats = wins(rows);
  return (
    <>
      {(options.length > 1 || filter) && (
        <select aria-label="Model" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All models</option>
          {options.map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
      )}
      {rows.length ? (
        <Gauge sample={rows[0]} />
      ) : (
        <div className={styles.blank}>
          <h3>Waiting for a request</h3>
          <p>
            Send a chat through this instance with rollover enabled. The latest input, archive
            coverage and remaining space will appear here.
          </p>
        </div>
      )}
      <div className={styles.results}>
        <div>
          <small>No-fetch win rate</small>
          <strong>{percent(stats.rate)}</strong>
          <span>
            {stats.direct} direct answers · {stats.fetches} fetch requests
          </span>
        </div>
        <div>
          <small>Unscored archive requests</small>
          <strong>{fmt(stats.unscored)}</strong>
          <span>Other tools, incomplete or unverified</span>
        </div>
        <div>
          <small>Provider KV cache reads</small>
          <strong>{stats.reported ? fmt(stats.cache) : "—"}</strong>
          <span>
            {stats.reported
              ? "Tokens across " + fmt(stats.reported) + " usage reports"
              : "No cache usage reported"}
          </span>
        </div>
      </div>
      <p className={styles.note}>
        A win is a completed answer with archive references and no observed retrieval call. The rate
        uses wins and fetch requests only. Follow-ups after a fetch are excluded. A provider cache
        read does not affect this score.
      </p>
      {rows.length > 0 && (
        <>
          <div className={styles.top}>
            <h4>Recent requests</h4>
            <span>
              Latest {Math.min(20, rows.length)} of {fmt(rows.length)} recorded
            </span>
          </div>
          <div
            className={styles.scroll}
            tabIndex={0}
            role="region"
            aria-label="Recent rollover requests"
          >
            <table>
              <thead>
                <tr>
                  {[
                    "Time",
                    "Model",
                    "Used",
                    "Removed",
                    "Free",
                    "References",
                    "KV read",
                    "First token",
                    "Result",
                  ].map((x) => (
                    <th key={x}>{x}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 20).map((s, i) => (
                  <tr key={s.at + "-" + i}>
                    <td title={new Date(s.at).toLocaleString()}>
                      {new Date(s.at).toLocaleTimeString()}
                    </td>
                    <td title={keyOf(s)}>{s.model}</td>
                    <td>{fmt(contextBar(s).used)}</td>
                    <td>{fmt(s.reclaimed)}</td>
                    <td>{fmt(contextBar(s).free)}</td>
                    <td>{fmt(s.blocks)}</td>
                    <td>{fmt(s.cache)}</td>
                    <td>{s.ttft == null ? "—" : fmt(s.ttft) + " ms"}</td>
                    <td>{outcome(s)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
export default function RolloverReport({ since }: { since: string }) {
  const [samples, setSamples] = useState<Sample[]>([]);
  const [config, setConfig] = useState<Settings>();
  const [error, setError] = useState(false),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [auto, setAuto] = useState(true);
  const [stamp, setStamp] = useState(0);
  useEffect(() => {
    setSamples([]);
    setStamp(0);
  }, [since]);
  useEffect(() => {
    const controller = new AbortController();
    let fetching = false;
    async function load() {
      if (fetching) return;
      fetching = true;
      try {
        const [r, c] = await Promise.all(
          [
            "/api/analytics/compression?view=rollover&since=" + since,
            "/api/settings/compression",
          ].map((url) => fetch(url, { signal: controller.signal, cache: "no-store" }))
        );
        if (!r.ok || !c.ok) throw Error();
        const data = await r.json(),
          settings = await c.json();
        if (controller.signal.aborted) return;
        setConfig(settings);
        setSamples(data.samples ?? []);
        setStamp(Date.now());
        setError(false);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        fetching = false;
      }
    }
    void load();
    const id = auto
      ? setInterval(() => {
          if (!document.hidden) void load();
        }, 10000)
      : undefined;
    return () => {
      clearInterval(id);
      controller.abort();
    };
  }, [since, refresh, auto]);
  const cfg = config?.contextRollover;
  async function save(form: HTMLFormElement) {
    const values = new FormData(form);
    setBusy(true);
    setFailed(false);
    try {
      const r = await fetch("/api/settings/compression", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contextRollover: {
            ...cfg,
            enabled: values.has("enabled"),
            triggerPercent: Number(values.get("trigger")),
            preserveRecentPercent: Number(values.get("keep")),
            minRetainedMessages: Number(values.get("min")),
          },
        }),
      });
      if (!r.ok) throw Error();
      setConfig(await r.json());
      setRefresh((v) => v + 1);
      form.closest("details")?.removeAttribute("open");
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={styles.panel} aria-label="Context rollover">
      <div className={styles.top}>
        <h2>
          Context rollover{" "}
          <span className={styles.badge}>
            {config
              ? config.enabled
                ? cfg?.enabled
                  ? "Enabled"
                  : "Off"
                : "Compression off"
              : "Connecting"}
          </span>
        </h2>
        <div className={styles.controls}>
          <label>
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />{" "}
            Live · 10s
          </label>
          <button onClick={() => setRefresh((n) => n + 1)}>Refresh</button>
        </div>
      </div>
      {config && (
        <details>
          <summary>
            Settings · Trigger {cfg?.triggerPercent ?? 90}% · Keep recent{" "}
            {cfg?.preserveRecentPercent ?? 10}%
          </summary>
          <form
            key={JSON.stringify(cfg)}
            onSubmit={(e) => {
              e.preventDefault();
              void save(e.currentTarget);
            }}
          >
            <label>
              <input type="checkbox" name="enabled" defaultChecked={cfg?.enabled} /> Enable rollover
            </label>
            <label>
              Trigger %
              <input
                type="number"
                name="trigger"
                min={1}
                max={100}
                defaultValue={cfg?.triggerPercent ?? 90}
                required
              />
            </label>
            <label>
              Keep recent %
              <input
                type="number"
                name="keep"
                min={1}
                max={90}
                defaultValue={cfg?.preserveRecentPercent ?? 10}
                required
              />
            </label>
            <label>
              Minimum messages
              <input
                type="number"
                name="min"
                min={1}
                max={100}
                defaultValue={cfg?.minRetainedMessages ?? 2}
                required
              />
            </label>
            <button disabled={busy}>{busy ? "Saving…" : "Apply settings"}</button>
          </form>
          {!config.enabled && (
            <p>Global compression is disabled. Enable it in compression settings first.</p>
          )}
          {failed && <p role="alert">Settings could not be saved. Retry after signing in.</p>}
        </details>
      )}
      {error && (
        <p role="alert">Couldn’t refresh the report. Check your dashboard session and retry.</p>
      )}
      {stamp > 0 && (
        <>
          <ReportBody samples={samples} />
          <span>
            Updated {new Date(stamp).toLocaleTimeString()} · Latest 4,096 records retained locally
          </span>
        </>
      )}
    </section>
  );
}
