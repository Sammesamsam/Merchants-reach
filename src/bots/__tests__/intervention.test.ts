import { describe, it, expect } from "vitest";
import { createDefaultConfig } from "../../engine/config";
import { PassiveBot, ActiveBot } from "../routeBots";
import { runBotSim } from "../harness";
import type { BotSimHook, BotResult } from "../harness";
import { makeShockHook } from "../../scenario/scenarios";

/**
 * test:intervention (H1v2 del 2, prototyp 0.2) — INGRIPANDE ger alfa.
 *
 * PassiveBot (bra rutter, rör aldrig något) vs ActiveBot (samma rutter, men
 * prioriterar högst-marginal-rutt och tvingar leverans vid observerbar brist).
 * Knapp kapacitet (1 samtidig leverans) gör prioritering meningsfull. Chocker
 * injiceras — de syns som marginalspikar, ActiveBot reagerar på det observerbara.
 *
 * ActiveBot läser ALDRIG chock-schemat: den agerar på priser/lager/brist som
 * även en människa ser. (Determinism/ärlighet: se routeBots.ts ActiveBot.)
 *
 * Krav (automationsparadoxen i mätbar form):
 *   - ActiveBot > PassiveBot  (ingripande ger alfa — TAK)
 *   - PassiveBot > 0          (automationen duger ändå — GOLV)
 * GAPETS storlek (active/passive) rapporteras.
 */

const TICKS = 3000;
const START_CASH = 50_000;
const NUM_ROUTES = 3;
const WARMUP = 300;

function buildConfig(seed: number) {
  const config = createDefaultConfig(seed);
  // Knapp kapacitet: bara EN leverans i taget → vilken rutt som får slottet betyder allt.
  config.routing.globalMaxConcurrent = 1;
  config.traders = [{ id: "bot", startCash: START_CASH, startCity: "A" }];
  return config;
}

/** Flera produktionschocker på handlade varor → observerbara marginalspikar. */
function shocks(): BotSimHook {
  const hooks = [
    makeShockHook({ cityId: "C", good: "grain", scale: 0, startTick: 700, duration: 150 }),
    makeShockHook({ cityId: "C", good: "timber", scale: 0.15, startTick: 1400, duration: 150 }),
    makeShockHook({ cityId: "A", good: "grain", scale: 0.15, startTick: 2100, duration: 150 }),
    makeShockHook({ cityId: "B", good: "grain", scale: 0, startTick: 2600, duration: 150 }),
  ];
  return (engine, tick) => hooks.forEach((h) => h(engine, tick));
}

function profit(r: BotResult): number {
  return r.netWorth - START_CASH;
}

function report(name: string, r: BotResult): void {
  console.log(
    `${name.padEnd(12)} netWorth ${r.netWorth.toFixed(0).padStart(8)} | vinst ${profit(r)
      .toFixed(0)
      .padStart(8)}`,
  );
}

describe("M4.5b — test:intervention (H1v2: ingripande ger alfa)", () => {
  const seeds = [1, 2, 7];
  const gaps: number[] = [];

  for (const seed of seeds) {
    const cfg = buildConfig(seed);
    const passive = runBotSim(cfg, new PassiveBot(NUM_ROUTES, WARMUP), "bot", TICKS, shocks());
    const active = runBotSim(cfg, new ActiveBot(NUM_ROUTES, WARMUP), "bot", TICKS, shocks());

    const gap = profit(active) / Math.max(1, profit(passive));
    gaps.push(gap);

    console.log(`\n— seed ${seed} —`);
    report("PassiveBot", passive);
    report("ActiveBot", active);
    console.log(`   GAP (active/passive vinst): ${gap.toFixed(2)}×`);

    it(`seed ${seed}: PassiveBot går plus (automationsgolvet håller)`, () => {
      expect(profit(passive), `passiv vinst ${profit(passive).toFixed(0)}`).toBeGreaterThan(0);
    });

    it(`seed ${seed}: ActiveBot slår PassiveBot (ingripande ger alfa)`, () => {
      expect(
        profit(active),
        `active ${profit(active).toFixed(0)} vs passive ${profit(passive).toFixed(0)}`,
      ).toBeGreaterThan(profit(passive));
    });
  }

  it("ingripande-alfan är materiell över seeds", () => {
    const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    console.log(`\nGENOMSNITTLIGT GAP: ${avg.toFixed(2)}×  (seeds: ${gaps.map((g) => g.toFixed(2)).join(", ")})`);
    expect(avg).toBeGreaterThan(1.05);
  });
});
