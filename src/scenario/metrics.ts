import type { Good } from "../engine/types";
import type { TelemetryLog } from "./telemetry";

/** Enkla statistik-helpers (delas av runner och tester). */

export function mean(xs: number[]): number {
  if (xs.length === 0) return 0;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function stddev(xs: number[]): number {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
}

/** Variationskoefficient (std/medel) — måttet på hur mycket priset "andas". */
export function cv(xs: number[]): number {
  const m = mean(xs);
  return m === 0 ? 0 : stddev(xs) / m;
}

/** Längsta sträcka där priset låg mot tak eller golv. */
export function longestPegRun(prices: number[], floor: number, ceil: number): number {
  let longest = 0;
  let current = 0;
  for (const p of prices) {
    current = p <= floor * 1.001 || p >= ceil * 0.999 ? current + 1 : 0;
    if (current > longest) longest = current;
  }
  return longest;
}

/** Plockar ut prisserien för en stad/vara ur en telemetri-logg. */
export function priceSeries(log: TelemetryLog, cityId: string, good: Good): number[] {
  return log.frames.map((f) => f.cities.find((c) => c.id === cityId)!.prices[good]);
}

/** Plockar ut lagerserien för en stad/vara. */
export function stockSeries(log: TelemetryLog, cityId: string, good: Good): number[] {
  return log.frames.map((f) => f.cities.find((c) => c.id === cityId)!.inventory[good]);
}

/** Plockar ut bristserien för en stad/vara. */
export function shortageSeries(log: TelemetryLog, cityId: string, good: Good): number[] {
  return log.frames.map((f) => f.cities.find((c) => c.id === cityId)!.shortage[good]);
}
