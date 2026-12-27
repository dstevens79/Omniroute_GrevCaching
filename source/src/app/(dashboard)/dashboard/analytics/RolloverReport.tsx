"use client";
import { useState, useEffect } from "react";
import type { Sample } from "@/lib/db/rolloverReport";
import { contextBar, reuse, totals } from "./rolloverMetrics";
import styles from "./rollover.module.css";

type Settings = {
  grevCachingEnabled?: boolean;
  enabled: boolean;
  contextRollover?: {
    enabled: boolean;
    triggerPercent: number;
    preserveRecentPercent: number;
    minRetainedMessages: number;
    minArchiveChars?: number;
    maxArchiveSectionChars?: number;
    excludedModelKeys?: string[];
  };
};
const fmt = (x: number | null) => (x == null ? "—" : Math.round(x).toLocaleString());
const percent = (x: number | null) => {
  if (x == null) return "—";
  if (x > 99.95 && x < 100) return ">99.9%";
  if (x > 0 && x < 0.05) return "<0.1%";
  return x.toFixed(1) + "%";
};
const keyOf = (s: Sample) => s.provider + "/" + s.model;
const reason: Record<string, string> = {
  archived: "History archived",
  "no-tool": "Rollover skipped · no compatible retrieval route",
  "gateway-ready": "Gateway retrieval ready · no archive needed",
  inactive: "Rollover off",
  "no-limit": "Window unknown",
  "no-input-budget": "Rollover skipped · output reservation leaves no input space",
  "opt-out": "Request opted out",
  excluded: "Model excluded",
  "prompt-only": "Prompt cleanup only",
  "no-change": "History unchanged",
};
function reuseTone(rate: number | null) {
  return rate == null
    ? undefined
    : rate >= 80
      ? styles.good
      : rate >= 50
        ? styles.mixed
        : styles.poor;
}
function Status({ title }: { title: "Measured" | "Baseline" | "Unmeasured" }) {
  const measured = title === "Measured",
    baseline = title === "Baseline";
  return (
    <svg
      role="img"
      aria-label={title}
      width="15"
      height="15"
      viewBox="0 0 20 20"
      fill="none"
      stroke={measured ? "#12ad94" : baseline ? "#6496ef" : "#929aaa"}
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <title>{title}</title>
      <circle cx="10" cy="10" r="8" />
      <path d={measured ? "M6 10l3 3 5-6" : baseline ? "M10 6v8M6 10h8" : "M7 10h6"} />
    </svg>
  );
}

function CacheSummary({ rows }: { rows: Sample[] }) {
  const stats = totals(rows);
  const recent = rows.filter((s) => reuse(s)).slice(0, 5);
  return (
    <>
      <div className={styles.top}>
        <h3>KV cache reuse</h3>
        <small>
          {fmt(stats.count)} of {fmt(rows.length)} turns measured
        </small>
      </div>
      <div className={styles.overview}>
        <div className={styles.bars}>
          <div className={styles.top}>
            <h4>Recent windows</h4>
            <small>
              <i />
              Reused <i />
              Reread
            </small>
          </div>
          {recent.length ? (
            recent.map((s, i) => {
              const t = reuse(s)!;
              const detail =
                keyOf(s) +
                " · " +
                new Date(s.at).toLocaleString() +
                " · " +
                fmt(t.reused) +
                " reused · " +
                fmt(t.reread) +
                " reread · " +
                (t.added == null ? "rebuilt window · " : fmt(t.added) + " new · ") +
                fmt(t.processed) +
                " processed";
              return (
                <div key={s.at + "-" + i} className={styles.barRow} title={detail}>
                  <time>{clock(s.at)}</time>
                  <div className={styles.reuseTrack} role="img" aria-label={detail}>
                    <div style={{ width: t.rate + "%" }} />
                  </div>
                  <b className={reuseTone(t.rate)}>{percent(t.rate)}</b>
                  <span>{fmt(t.prior)}</span>
                </div>
              );
            })
          ) : (
            <p className={styles.blank}>
              Waiting for two comparable turns with provider usage counts.
            </p>
          )}
          <small>Newest first · window sizes in tokens</small>
        </div>
        <div className={styles.summary}>
          <div>
            <small>Weighted reuse</small>
            <strong className={reuseTone(stats.rate)}>{percent(stats.rate)}</strong>
          </div>
          <div>
            <small>Tokens saved</small>
            <strong>{fmt(stats.count ? stats.reused : null)}</strong>
            <span>of {fmt(stats.prior)} measured tokens</span>
          </div>
          <div>
            <small>Tokens reread</small>
            <strong>{fmt(stats.count ? stats.reread : null)}</strong>
            <span>{percent(stats.rate == null ? null : 100 - stats.rate)} of measured tokens</span>
          </div>
        </div>
      </div>
      <details className={styles.explain}>
        <summary>How reuse is measured</summary>
        <p>
          Weighted reuse divides all reused tokens by all measured tokens. Ordinary turns compare
          against the previous prompt and reply, excluding new input. When the window rolls over, compacts or
          shrinks, the rebuilt prompt counts instead. All uncached tokens in it count as reread,
          including any new input. The provider does not separate those, so New shows a dash.
        </p>
      </details>
    </>
  );
}
const clock = (at: number) =>
  new Date(at).toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
function History({ rows }: { rows: Sample[] }) {
  const groups = new Map<string, Sample[]>();
  for (const s of rows.slice(0, 20)) {
    const key = keyOf(s);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(s);
  }
  if (!rows.length) return null;
  return (
    <>
      <div className={styles.top}>
        <h3>Turn history</h3>
        <small>
          Latest {Math.min(rows.length, 20)} of {fmt(rows.length)} turns
        </small>
      </div>
      {Array.from(groups, ([key, group]) => {
        const columns = ["Time", "Active", "Reused", "Reread", "New", "Processed", "First token"];
        return (
          <section key={key} className={styles.history} aria-label={key}>
            <div className={styles.model}>
              <h4>{group[0].model}</h4>
              <small>
                {group[0].provider} · {group.length} {group.length === 1 ? "turn" : "turns"}
              </small>
            </div>
            <table>
              <thead>
                <tr>
                  {columns.map((c) => (
                    <th scope="col" key={c}>
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {group.map((s, i) => {
                  const t = reuse(s),
                    bar = contextBar(s);
                  const counts =
                    s.prompt != null && s.cache != null && s.prompt >= s.cache
                      ? s.prompt - s.cache
                      : null;
                  const prior = t
                    ? (t.added == null ? "Rebuilt window · " : "Previous window · ") +
                      fmt(t.prior) + " tokens"
                    : undefined;
                  const cells = [
                    bar.rollover ? (
                      <span
                        key="active"
                        className={styles.activeSplit}
                        title={"Rollover + active context · " + fmt(bar.used) + " tokens total"}
                      >
                        {fmt(bar.rollover) + " + " + fmt(bar.active)}
                      </span>
                    ) : (
                      fmt(bar.active)
                    ),
                    <b title={prior} key="reuse">
                      {fmt(t?.reused ?? null)}
                      {t && <span className={reuseTone(t.rate)}>{percent(t.rate)}</span>}
                    </b>,
                    <b title={prior} key="read">
                      {fmt(t?.reread ?? null)}
                      {t && <span className={reuseTone(t.rate)}>{percent(100 - t.rate)}</span>}
                    </b>,
                    fmt(t?.added ?? null),
                    fmt(counts),
                    s.ttft == null
                      ? "—"
                      : s.ttft >= 1000
                        ? (s.ttft / 1000).toFixed(2) + " s"
                        : fmt(s.ttft) + " ms",
                  ];
                  return (
                    <tr key={s.at + "-" + i}>
                      <th scope="row" title={new Date(s.at).toLocaleString()}>
                        <div>
                          <Status
                            title={
                              t
                                ? "Measured"
                                : s.prompt && !s.priorWindow
                                  ? "Baseline"
                                  : "Unmeasured"
                            }
                          />
                          <time>{clock(s.at)}</time>
                        </div>
                      </th>
                      {cells.map((cell, n) => (
                        <td key={columns[n + 1]} data-label={columns[n + 1]}>
                          {cell}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        );
      })}
      <div className={styles.legend}>
        {(["Measured", "Baseline", "Unmeasured"] as const).map((label) => (
          <small key={label}>
            <Status title={label} />
            {label}
          </small>
        ))}
      </div>
    </>
  );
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
      {s.limit ? (
        <div
          role="img"
          aria-label={
            fmt(bar.rollover) +
            " rollover, " +
            fmt(bar.active) +
            " active, " +
            fmt(bar.free) +
            " free"
          }
          className={styles.track}
        >
          {bar.groups.map((g, i) => (
            <div
              key={i}
              className={styles.saved}
              style={{ width: g.width + "%", backgroundColor: i % 2 ? "#0d9488" : "#2dbdaf" }}
              title={"Rollover " + (i + 1) + " · ≈" + fmt(g.tokens) + " tokens"}
            />
          ))}
          <div className={styles.used} style={{ width: bar.activePct + "%" }} />
          {bar.triggerPct != null && (
            <i
              style={{ left: bar.triggerPct + "%" }}
              title={"Trigger at " + fmt(s.trigger) + " tokens"}
            />
          )}
        </div>
      ) : (
        <p>Window unavailable. Set a model context limit to measure headroom.</p>
      )}
      <div className={styles.grid}>
        <div>
          <small>
            <b className={styles.saved} />
            Rollover space
          </small>
          <strong>
            {bar.rollover ? "≈" : ""}
            {fmt(bar.rollover)}
          </strong>
          <span>
            {bar.rollover == null
              ? "Footprint unavailable for older sample"
              : bar.groups.length
                ? bar.groups.map((g, i) => "R" + (i + 1) + " ≈" + fmt(g.tokens)).join(" + ")
                : "No references in context"}
          </span>
        </div>
        <div>
          <small>
            <b className={styles.used} />
            Current active context
          </small>
          <strong>
            {bar.rollover ? "≈" : ""}
            {fmt(bar.active)}
          </strong>
          <span>
            {bar.active == null ? "Only total usage recorded" : "Input outside rollover blocks"}
          </span>
        </div>
        <div>
          <small>
            <b className={styles.free} />
            Remaining free
          </small>
          <strong>{fmt(bar.free)}</strong>
          <span>
            {s.limit && bar.free != null
              ? percent((100 * bar.free) / s.limit) + " of the window"
              : "Unknown window"}
          </span>
        </div>
      </div>
      {s.originalChars ? (
        <p className={styles.note}>
          Original archive · {fmt(s.originalChars)} characters across {fmt(s.blocks)} references.
          {s.referenceChars
            ? " Compressed to " +
              fmt(s.referenceChars) +
              " characters · " +
              (s.originalChars / s.referenceChars).toFixed(2) +
              "× compression by character count. "
            : " "}
          Rollover space includes previews and shared retrieval instructions.
        </p>
      ) : null}
      <div className={styles.note}>
        {reason[s.reason] ?? "Inactive"}
        {s.compacted ? " · Last-resort compaction attempted" : ""}
        {s.trigger > 0 ? " · Trigger at " + fmt(s.trigger) + " tokens" : ""}
      </div>
    </div>
  );
}
export function ReportBody({ samples }: { samples: Sample[] }) {
  const [filter, setFilter] = useState("");
  const turns = samples.filter(
    (s) => s.outcome !== "failed" && (s.outcome !== "unknown" || s.prompt != null)
  );
  const options = [...new Set(turns.map(keyOf))];
  const rows = filter ? turns.filter((s) => keyOf(s) === filter) : turns;
  const tracked = rows.filter((s) => s.newReferences != null);
  const created = tracked.reduce((sum, s) => sum + (s.newReferences ?? 0), 0);
  const requests = rows.filter((s) => s.outcome === "fetch").length;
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
      <h3 className={styles.section}>Context window</h3>
      {rows.length ? (
        <Gauge sample={rows[0]} />
      ) : (
        <div className={styles.blank}>
          <h3>Waiting for a request</h3>
          <p>Send a chat through this gateway. KV tracking requires GrevCaching to be on.</p>
        </div>
      )}
      <div className={styles.section}>
        <CacheSummary rows={rows} />
      </div>
      <History rows={rows} />
      <h3 className={styles.section}>Archive retrieval</h3>
      <div className={styles.results}>
        <div>
          <small>New references observed</small>
          <strong>{fmt(tracked.length ? created : null)}</strong>
          <span>First appearances in tracked windows</span>
        </div>
        <div>
          <small>Turns requesting retrieval</small>
          <strong>{fmt(requests)}</strong>
          <span>Model calls to the CCR tool</span>
        </div>
        <div>
          <small>Gateway retrievals</small>
          <strong>
            {fmt(rows.reduce((n, s) => n + (s.gatewayDelivered ?? 0), 0))} /{" "}
            {fmt(rows.reduce((n, s) => n + (s.gatewayAttempts ?? 0), 0))}
          </strong>
          <span>Delivered / requested</span>
        </div>
      </div>
    </>
  );
}
export default function RolloverReport({
  since,
  manage = false,
}: {
  since: string;
  manage?: boolean;
}) {
  const [saved, setSaved] = useState(false);

  const [samples, setSamples] = useState<Sample[]>([]);
  const [config, setConfig] = useState<Settings>();
  const [error, setError] = useState(false),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [auto, setAuto] = useState(true);
  const [stamp, setStamp] = useState(0);
  const [loadedSince, setLoadedSince] = useState("");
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
        if (!r.ok) throw Error();
        const data = await r.json(),
          settings = c.ok ? await c.json() : undefined;
        if (controller.signal.aborted) return;
        setConfig(settings);
        setSamples(data.samples ?? []);

        setLoadedSince(since);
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
    setSaved(false);
    setBusy(true);
    setFailed(false);
    try {
      const r = await fetch("/api/settings/compression", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contextRollover: {
            ...cfg,
            ...(manage
              ? {
                  minArchiveChars: Number(values.get("archive")),
                  maxArchiveSectionChars: Number(values.get("section")),
                  excludedModelKeys: Array.from(
                    new Set(
                      String(values.get("exclude") ?? "")
                        .split(/[\n,]/)
                        .map((x) => x.trim())
                        .filter(Boolean)
                    )
                  ),
                }
              : {}),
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
      setSaved(true);
      if (!manage) form.closest("details")?.removeAttribute("open");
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
              ? config.grevCachingEnabled === false
                ? "GrevCaching off"
                : config.enabled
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
          {!manage && (
            <a className="underline text-sm" href="/dashboard/grevcaching">
              Manage GrevCaching
            </a>
          )}
          <button onClick={() => setRefresh((n) => n + 1)}>Refresh</button>
        </div>
      </div>
      {config?.grevCachingEnabled === false && (
        <p role="status">
          KV tracking and rollover are off. Previous reports and settings are retained.{" "}
          <a className="underline" href="/dashboard/context/settings">
            Enable GrevCaching in Compression Settings
          </a>
        </p>
      )}
      {config && (
        <details open={manage || undefined} className={manage ? styles.manage : undefined}>
          <summary>
            Settings · Trigger {cfg?.triggerPercent ?? 90}% · Keep recent{" "}
            {cfg?.preserveRecentPercent ?? 10}%
          </summary>
          <form
            key={JSON.stringify(cfg)}
            onChange={() => setSaved(false)}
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
            {manage && (
              <details className={styles.advanced}>
                <summary>Archive size and model exclusions</summary>
                <div>
                  <label>
                    Minimum archive (characters)
                    <input
                      type="number"
                      name="archive"
                      required
                      min={1}
                      max={1000000}
                      defaultValue={cfg?.minArchiveChars ?? 600}
                    />
                  </label>
                  <label>
                    Section limit (characters)
                    <input
                      type="number"
                      name="section"
                      required
                      min={1000}
                      max={1000000}
                      defaultValue={cfg?.maxArchiveSectionChars ?? 32000}
                    />
                  </label>
                  <label>
                    Excluded models
                    <textarea
                      name="exclude"
                      rows={2}
                      defaultValue={cfg?.excludedModelKeys?.join("\n") ?? ""}
                      placeholder="provider/model, one per line"
                    />
                  </label>
                </div>
              </details>
            )}
            <button disabled={busy}>{busy ? "Saving…" : "Apply settings"}</button>
            {manage && saved && <span role="status">Settings saved</span>}
          </form>
          {manage && (
            <p className={styles.note}>
              Trigger sets when older turns can be archived. Keep recent reserves a share of the
              input budget for direct messages. On compatible authenticated chat requests the
              gateway supplies retrieval when history rolls over.
            </p>
          )}
          {!config.enabled && (
            <p>
              Global compression is disabled.{" "}
              <a className="underline" href="/dashboard/context/settings">
                Open compression settings
              </a>{" "}
              to enable it.
            </p>
          )}
          {failed && (
            <p role="alert">
              Settings could not be saved. Check the values and your session, then try again.
            </p>
          )}
        </details>
      )}
      {error && (
        <p role="alert">Couldn’t refresh the report. Check your dashboard session and retry.</p>
      )}
      {loadedSince === since && stamp > 0 && (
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
