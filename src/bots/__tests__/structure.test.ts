import { describe, it, expect } from "vitest";
import { createDefaultConfig } from "../../engine/config";
import { StructureBot, RandomRouteBot } from "../routeBots";
import { runBotSim } from "../harness";
import type { BotResult } from "../harness";

/**
 * test:structure (H1v2 del 1, prototyp 0.2) — STRUKTUR-SKILL.
 *
 * StructureBot (aktiverar de mest lönsamma rutterna, mätt på observerad spread
 * minus frakt) vs RandomRouteBot (aktiverar slumpade rutter). Samma budget,
 * samma kapacitet, samma seed, samma uppvärmning — bara STRUKTURVALET skiljer.
 *
 * Krav: StructureBot signifikant högre netWorth över seeds. GAPETS storlek
 * rapporteras (multipel) — det säger hur mycket strukturskill spelet rymmer.
 */

const TICKS = 3000;
const START_CASH = 50_000;
const NUM_ROUTES = 2; // av 12 kandidater — knappt strukturkapital jagar ~4–5 feta spreadar
const WARMUP = 300;

function buildConfig(seed: number) {
  const config = createDefaultConfig(seed);
  config.traders = [{ id: "bot", startCash: START_CASH, startCity: "A" }];
  return config;
}

function profit(r: BotResult): number {
  return r.netWorth - START_CASH;
}

function report(name: string, r: BotResult): void {
  console.log(
    `${name.padEnd(16)} netWorth ${r.netWorth.toFixed(0).padStart(8)} | vinst ${profit(r)
      .toFixed(0)
      .padStart(8)}`,
  );
  const top = Object.entries(r.rationaleCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2);
  for (const [k, n] of top) console.log(`   ${n}×  ${k}`);
}

describe("M4.5b — test:structure (H1v2: struktur-skill)", () => {
  const seeds = [1, 2, 7];
  const gaps: number[] = [];

  for (const seed of seeds) {
    const cfg = buildConfig(seed);
    const structure = runBotSim(cfg, new StructureBot(NUM_ROUTES, WARMUP), "bot", TICKS);
    const random = runBotSim(cfg, new RandomRouteBot(seed * 101 + 3, NUM_ROUTES, WARMUP), "bot", TICKS);

    const gap = profit(structure) / Math.max(1, profit(random));
    gaps.push(gap);

    console.log(`\n— seed ${seed} —`);
    report("StructureBot", structure);
    report("RandomRouteBot", random);
    console.log(`   GAP (struktur/slump vinst): ${gap.toFixed(2)}×`);

    it(`seed ${seed}: StructureBot slår RandomRouteBot`, () => {
      expect(
        profit(structure),
        `struktur ${profit(structure).toFixed(0)} vs slump ${profit(random).toFixed(0)}`,
      ).toBeGreaterThan(profit(random));
    });

    it(`seed ${seed}: StructureBot går med vinst (strukturen lönar sig)`, () => {
      expect(profit(structure)).toBeGreaterThan(0);
    });
  }

  it("gapet är materiellt över seeds (strukturskill finns, marknaden ej för effektiv)", () => {
    const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    console.log(`\nGENOMSNITTLIGT GAP: ${avg.toFixed(2)}×  (seeds: ${gaps.map((g) => g.toFixed(2)).join(", ")})`);
    // Om StructureBot bara marginellt slår slump är marknaden för effektiv.
    expect(avg).toBeGreaterThan(1.25);
  });
});
