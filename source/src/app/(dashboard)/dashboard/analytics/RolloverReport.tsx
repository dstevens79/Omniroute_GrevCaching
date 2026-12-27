"use client";
import { useState, useEffect } from "react";
import { Tags, Search, CircleCheck, CircleX } from "lucide-react";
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
          against the previous prompt and reply, excluding new input. When the window rolls over,
          compacts or shrinks, the rebuilt prompt counts instead. All uncached tokens in it count as
          reread, including any new input. The provider does not separate those, so New shows a
          dash.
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
                      fmt(t.prior) +
                      " tokens"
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
function CcrHits({ sample, rows }: { sample: Sample; rows: Sample[] }) {
  // Count calls in this chat, not references seen repeatedly in successive prompts.
  let attempts = 0,
    hits = 0;
  for (const row of rows) {
    if (row.outcome === "failed" || row.outcome === "unknown") continue;
    attempts += row.gatewayAttempts ?? 0;
    hits += row.gatewayDelivered ?? 0;
  }
  const rate = attempts ? (100 * hits) / attempts : null;
  const pct = rate == null ? "—" : Number.isInteger(rate) ? rate + "%" : percent(rate);
  const counts = [
    {
      label: "Tags",
      value: sample.blocks,
      Icon: Tags,
      color: "var(--ccr-tags)",
      hint: "References in the current prompt",
    },
    {
      label: "Lookups",
      value: attempts,
      Icon: Search,
      color: "var(--ccr-lookups)",
      hint: "CCR calls processed for this chat in the selected period",
    },
    {
      label: "Hits",
      value: hits,
      Icon: CircleCheck,
      color: "var(--ccr-hit)",
      hint: "Archive blocks delivered to the model",
    },
    {
      label: "Misses",
      value: attempts - hits,
      Icon: CircleX,
      color: "var(--ccr-miss)",
      hint: "Lookups that returned no archive text",
    },
  ];
  return (
    <div className={styles.ccrPanel}>
      <div
        className={styles.ccrRate}
        title="Hits divided by lookups in the selected period. A hit confirms delivery of archive text."
      >
        <svg
          viewBox="0 0 52 52"
          width="54"
          height="54"
          role="img"
          aria-label={rate == null ? "No CCR lookups yet" : pct + " CCR hit rate"}
        >
          <circle
            cx="26"
            cy="26"
            r="21"
            fill="none"
            stroke={rate == null ? "#94a3b842" : "var(--ccr-miss)"}
            strokeWidth="6"
          />
          {hits > 0 && (
            <circle
              cx="26"
              cy="26"
              r="21"
              fill="none"
              stroke="var(--ccr-hit)"
              strokeWidth="6"
              pathLength="100"
              strokeDasharray={String(rate) + " 100"}
              transform="rotate(-90 26 26)"
            />
          )}
        </svg>
        <div>
          <small>CCR hit rate</small>
          <strong className={reuseTone(rate)}>{pct}</strong>
        </div>
      </div>
      <div className={styles.ccrCounts}>
        {counts.map(({ label, value, Icon, color, hint }) => (
          <div key={label} title={hint}>
            <small>
              <Icon size={15} strokeWidth={2} color={color} aria-hidden="true" />
              {label}
            </small>
            <strong>{fmt(value)}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}
const segmentColors = ["#36c6b3", "#65d8e4", "#5ad59c", "#a1e5cf"];
function segmentColor(index: number) {
  return segmentColors[index % segmentColors.length];
}

// The engine measures the whole transcript before and after archival. This is
// already cumulative, so adding successive samples would count old turns again.
function archiveSavings(s: Sample, rows: Sample[]) {
  if (!s.blocks && !s.rolloverGroups?.length) return 0;
  if (s.compacted || s.reason !== "archived" || !Number.isFinite(s.reclaimed)) return null;
  // Keep the estimate stable between cuts despite whole-prompt token rounding.
  if (s.chatKey && s.newReferences === 0 && s.originalChars) {
    for (const previous of rows) {
      if (previous.at > s.at || previous.chatKey !== s.chatKey) continue;
      if (
        previous.originalChars !== s.originalChars ||
        previous.referenceChars !== s.referenceChars ||
        previous.blocks !== s.blocks ||
        previous.limit !== s.limit
      )
        break;
      if (
        previous.newReferences &&
        previous.reason === "archived" &&
        !previous.compacted &&
        Math.abs(previous.reclaimed - s.reclaimed) <= 1
      )
        return previous.reclaimed;
    }
  }
  return s.reclaimed;
}

function Gauge({
  sample: s,
  label = "Latest request",
  rows,
}: {
  sample: Sample;
  label?: string;
  rows: Sample[];
}) {
  const bar = contextBar(s);
  const saved = archiveSavings(s, rows);
  const limit = s.limit && s.limit > 0 ? s.limit : null;
  const represented = saved != null && bar.rollover ? saved + bar.rollover : null;
  const effective = limit != null && saved != null ? limit + saved : null;
  const share = (tokens: number | null) =>
    limit && tokens != null ? <span>{percent((100 * tokens) / limit)}</span> : null;
  const effectiveHint =
    effective != null && saved != null && bar.rollover != null
      ? fmt(saved + bar.rollover) +
        " original archived tokens + " +
        fmt(bar.active) +
        " active + " +
        fmt(bar.free) +
        " free. Estimated capacity including referenced history."
      : "Effective capacity unavailable for this sample";
  return (
    <div>
      <div className={styles.top}>
        <div>
          <small>{label}</small>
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
          data-segmented={bar.groups.length > 1 || undefined}
        >
          {bar.groups.map((g, i) => (
            <div
              key={i}
              className={styles.segment}
              style={{ width: g.width + "%", backgroundColor: segmentColor(i) }}
              title={
                (i === 0 && s.packedReferences ? "Packed rollover " : "Rollover ") +
                (i + 1) +
                " · ≈" +
                fmt(g.tokens) +
                " tokens · " +
                percent(g.width) +
                " of the window"
              }
            >
              <b aria-hidden="true">R{i + 1}</b>
            </div>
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
      {bar.groups.length > 1 && (
        <ol
          className={styles.segmentKey}
          aria-label="Rollover footprints in tokens"
          title={fmt(bar.groups.length) + " rollover segments"}
        >
          {bar.groups.map((g, i) => (
            <li key={i}>
              <b style={{ backgroundColor: segmentColor(i) }}>
                {i === 0 && s.packedReferences ? "Packed" : "R" + (i + 1)}
              </b>
              ≈{fmt(g.tokens)}
            </li>
          ))}
        </ol>
      )}
      <div className={styles.grid}>
        <div title={reason[s.reason] ?? "Rollover"}>
          <small>
            <b className={styles.saved} />
            Rollover space
          </small>
          <strong>
            {bar.rollover ? "≈" : ""}
            {fmt(bar.rollover)}
            {share(bar.rollover)}
          </strong>
          {represented != null && saved != null && (
            <div
              className={styles.stored}
              title="Estimated original tokens represented by all CCR references"
            >
              <span>{"\u2248" + fmt(represented)} stored</span>
              <span>{"\u2248" + fmt(saved)} saved</span>
            </div>
          )}
        </div>
        <div>
          <small>
            <b className={styles.used} />
            Current active context
          </small>
          <strong>
            {bar.rollover ? "≈" : ""}
            {fmt(bar.active)}
            {share(bar.active)}
          </strong>
        </div>
        <div>
          <small>
            <b className={styles.free} />
            Remaining free
          </small>
          <strong>
            {fmt(bar.free)}
            {share(bar.free)}
          </strong>
        </div>
        <div className={styles.effective} title={effectiveHint}>
          <small>Effective window</small>
          <strong>
            {saved && effective != null ? "≈" : ""}
            {fmt(effective)}
            {effective != null && limit && <span>{(effective / limit).toFixed(2)}×</span>}
          </strong>
        </div>
      </div>
      {bar.rollover ? <CcrHits sample={s} rows={rows} /> : null}
      {s.compacted && <p className={styles.note}>Last-resort compaction attempted</p>}
    </div>
  );
}
const ACTIVE_MS = 15 * 60 * 1000;

export function ActiveChats({ samples, now }: { samples: Sample[]; now: number }) {
  const groups = new Map<string, Sample[]>();
  // The API returns newest first. Include earlier turns only for a currently active chat.
  for (const s of samples) {
    if (!s.chatKey || s.outcome === "failed") continue;
    const chat = groups.get(s.chatKey);
    if (chat) chat.push(s);
    else if (s.at >= now - ACTIVE_MS) groups.set(s.chatKey, [s]);
  }
  // Stable ordering keeps alternating requests from swapping the bars.
  const chats = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  return (
    <>
      <div className={styles.top}>
        <h3>Active chats · {chats.length}</h3>
        <small>Activity in the last 15 minutes</small>
      </div>
      {!chats.length && <div className={styles.blank}>No active chats with a session ID.</div>}
      {chats.map(([id, rows]) => {
        const pending = rows[0].outcome === "unknown" && rows[0].prompt == null;
        const latest = rows.find((r) => r.outcome !== "unknown" || r.prompt != null) ?? rows[0];
        const label = "Chat " + id.slice(0, 8) + (pending ? " · In progress" : "");
        return (
          <section className={styles.section} key={id} aria-label={label}>
            <Gauge sample={latest} label={label} rows={rows} />
            <details>
              <summary>KV reuse, turns and retrieval for this chat</summary>
              <ReportBody samples={rows} detailsOnly />
            </details>
          </section>
        );
      })}
      <details className={styles.section}>
        <summary>All turn history · includes older and unidentified requests</summary>
        <ReportBody samples={samples} detailsOnly />
      </details>
    </>
  );
}

export function ReportBody({
  samples,
  detailsOnly = false,
}: {
  samples: Sample[];
  detailsOnly?: boolean;
}) {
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
      {!detailsOnly && (
        <>
          <h3 className={styles.section}>Context window</h3>
          {rows.length ? (
            <Gauge sample={rows[0]} rows={rows.filter((r) => r.chatKey === rows[0].chatKey)} />
          ) : (
            <div className={styles.blank}>
              <h3>Waiting for a request</h3>
              <p>Send a chat through this gateway. KV tracking requires GrevCaching to be on.</p>
            </div>
          )}
        </>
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
          <ActiveChats samples={samples} now={stamp} />
          <span>
            Updated {new Date(stamp).toLocaleTimeString()} · Latest 4,096 records retained locally
          </span>
        </>
      )}
    </section>
  );
}
