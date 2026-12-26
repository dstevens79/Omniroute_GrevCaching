import type { Sample } from "@/lib/db/rolloverReport";
export function contextBar(s: Sample) {
  const limit = s.limit && s.limit > 0 ? s.limit : null;
  // llama.cpp reports the complete evaluated prompt including template and tool overhead.
  const measured = s.provider === "llama-cpp" && s.prompt != null && s.prompt > 0;
  const used = measured ? s.prompt! : s.input;
  const free = limit === null ? null : Math.max(0, limit - used);
  const recovered = free === null ? 0 : Math.min(free, Math.max(0, s.reclaimed));
  return {
    free,
    used,
    measured,
    recovered,
    untouched: free === null ? 0 : free - recovered,
    usedPct: limit ? Math.min(100, (used / limit) * 100) : null,
    coveredPct: limit ? (recovered / limit) * 100 : 0,
    triggerPct: limit && s.trigger > 0 ? Math.min(100, (s.trigger / limit) * 100) : null,
  };
}
export function wins(samples: Sample[]) {
  const eligible = samples.filter((s) => s.blocks > 0 && !s.followup);
  const direct = eligible.filter((s) => s.outcome === "direct").length;
  const fetches = eligible.filter((s) => s.outcome === "fetch").length;
  const scored = direct + fetches;
  const receipts = samples.filter((s) => s.cache != null);
  return {
    direct,
    fetches,
    scored,
    unscored: eligible.length - scored,
    rate: scored ? (100 * direct) / scored : null,
    reported: receipts.length,
    cache: receipts.reduce((t, s) => t + (s.cache ?? 0), 0),
  };
}
