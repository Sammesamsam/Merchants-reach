import { describe, it, expect } from "vitest";
import { createDefaultConfig } from "../../engine/config";
import { GOODS } from "../../engine/types";
import type { Good } from "../../engine/types";
import { runScenario } from "../scenarios";
import type { ScenarioHook } from "../scenarios";
import { priceSeries } from "../metrics";
import { mean } from "../metrics";

/**
 * test:convergence (prototyp 0.2, M4.5a) — bevisar SJÄLVREGLERING.
 *
 * Aktivera autonoma rutter mellan alla stadspar och kör 3 000 tickar. De
 * autonoma handlarna dränerar billiga städer och fyller dyra → spreadar
 * pressas ihop jämfört med en baslinje UTAN rutter. Men frakt + tröskel +
 * tröghet lämnar en KVARVARANDE spread: pressen går inte till noll.
 *
 * Krav (§3 pivot):
 *   1. Spread minskar signifikant för varor med reell spread (baslinje → rutter)
 *   2. Spread går INTE till noll (frakt/tröghet lämnar residual)
 */

const TICKS = 3000;
const WINDOW = 1000;
const OWNER_CASH = 1_000_000; // rikligt kapital: konvergens ska begränsas av frakt, ej råd

/** Genomsnittlig prisspread (max−min över städer) för en vara sista fönstret. */
function avgSpread(prices: Record<string, number[]>, good: Good, cityIds: string[]): number {
  const series = cityIds.map((id) => prices[`${id}:${good}`]);
  const n = series[0].length;
  const start = Math.max(0, n - WINDOW);
  const spreads: number[] = [];
  for (let t = start; t < n; t++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of series) {
      if (s[t] < lo) lo = s[t];
      if (s[t] > hi) hi = s[t];
    }
    spreads.push(hi - lo);
  }
  return mean(spreads);
}

/** Kör en simulering och plocka ut prisserier per stad:vara. */
function pricesOf(seed: number, withRoutes: boolean): { prices: Record<string, number[]>; cityIds: string[] } {
  const config = createDefaultConfig(seed);
  const cityIds = config.cities.map((c) => c.id);

  if (withRoutes) {
    // Ägare med rikligt kapital; rutterna bokförs mot denna kassa.
    config.traders = [{ id: "owner", startCash: OWNER_CASH, startCity: cityIds[0] }];
  }

  // Aktivera en rutt per stadspar vid tick 0 (bidirektionell: handlaren väljer riktning).
  const pairs: Array<[string, string]> = [];
  for (let i = 0; i < cityIds.length; i++) {
    for (let j = i + 1; j < cityIds.length; j++) pairs.push([cityIds[i], cityIds[j]]);
  }

  const hook: ScenarioHook | undefined = withRoutes
    ? (engine, tick) => {
        if (tick !== 0) return;
        for (const [a, b] of pairs) {
          engine.applyAction({ type: "activateRoute", routeId: `${a}-${b}`, ownerId: "owner", from: a, to: b });
        }
      }
    : undefined;

  const log = runScenario(config, TICKS, hook);
  const prices: Record<string, number[]> = {};
  for (const id of cityIds) {
    for (const g of GOODS) prices[`${id}:${g}`] = priceSeries(log, id, g);
  }
  return { prices, cityIds };
}

describe("M4.5a — test:convergence (självreglering)", () => {
  const seed = 1;
  const baseline = pricesOf(seed, false);
  const routed = pricesOf(seed, true);

  const rows = GOODS.map((g) => {
    const before = avgSpread(baseline.prices, g, baseline.cityIds);
    const after = avgSpread(routed.prices, g, routed.cityIds);
    return { g, before, after, reduction: before > 0 ? 1 - after / before : 0 };
  });

  for (const r of rows) {
    console.log(
      `${r.g.padEnd(7)} spread  baslinje ${r.before.toFixed(1).padStart(7)}  →  rutter ${r.after
        .toFixed(1)
        .padStart(7)}   (−${(r.reduction * 100).toFixed(0)}%)`,
    );
  }

  it("autonoma flöden pressar ihop spreadar signifikant", () => {
    // Varor med reell spread (>2 i baslinje) ska krympa. Efter interdependens-pivoten
    // (M7) komprimerar den DJUPASTE bristvaran (spannmål) minst — den är utbuds-
    // begränsad och rutterna hinner inte fylla den helt — medan lättare varor
    // (timmer/öl/verktyg) komprimerar kraftigt. Krav: varje vara ≥15 %, OCH
    // snittkompressionen är stark (≥25 %) → självregleringen är materiell.
    const meaningful = rows.filter((r) => r.before > 2);
    expect(meaningful.length).toBeGreaterThan(0);
    for (const r of meaningful) {
      expect(r.after, `${r.g}: spread ${r.before.toFixed(1)} → ${r.after.toFixed(1)}`).toBeLessThan(
        r.before * 0.85,
      );
    }
    const avgReduction = meaningful.reduce((a, r) => a + r.reduction, 0) / meaningful.length;
    expect(avgReduction, `snittkompression ${(avgReduction * 100).toFixed(0)}%`).toBeGreaterThan(0.25);
  });

  it("spread pressas INTE till noll (frakt + tröghet lämnar residual)", () => {
    // Minst en meningsfull vara ska behålla en tydlig kvarvarande spread.
    const meaningful = rows.filter((r) => r.before > 2);
    const anyResidual = meaningful.some((r) => r.after > r.before * 0.05);
    expect(anyResidual, "all spread försvann — rutterna över-konvergerar").toBe(true);
  });

  it("håller över flera seeds", () => {
    for (const s of [2, 7]) {
      const base = pricesOf(s, false);
      const rt = pricesOf(s, true);
      const meaningful = GOODS.map((g) => ({
        g,
        before: avgSpread(base.prices, g, base.cityIds),
        after: avgSpread(rt.prices, g, rt.cityIds),
      })).filter((r) => r.before > 2);
      for (const r of meaningful) {
        // Robust över seeds: varje meningsfull vara komprimerar ≥10 % (spannmål,
        // djupaste bristen, ligger nära denna gräns; övriga långt över).
        expect(r.after, `seed ${s} ${r.g}: ${r.before.toFixed(1)} → ${r.after.toFixed(1)}`).toBeLessThan(
          r.before * 0.9,
        );
      }
    }
  });
});
