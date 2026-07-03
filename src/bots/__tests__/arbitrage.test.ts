import { describe, it, expect } from "vitest";
import { createDefaultConfig } from "../../engine/config";
import { GreedyBot } from "../greedyBot";
import { RandomBot } from "../randomBot";
import { runBotSim } from "../harness";
import type { BotResult } from "../harness";

/**
 * test:arbitrage (H1, §6) — kör GreedyBot och RandomBot 2000 tickar var.
 *
 * RÄTTVISA VILLKOR (BA-krav, explicit): båda får IDENTISK startkassa, IDENTISKA
 * fraktvillkor och IDENTISKT seedat marknadstillstånd. Enda skillnaden är
 * beslutslogiken. Kör i separata engine-instanser så de inte stör varandra.
 *
 * Kriterium: GreedyBot slutar med signifikant mer förmögenhet än RandomBot,
 * annars finns ingen skill att uttrycka → H1 falsifierad.
 */

const TICKS = 2000;
const START_CASH = 1000;

function buildConfig(seed: number) {
  const config = createDefaultConfig(seed);
  config.traders = [{ id: "t1", startCash: START_CASH, startCity: "A" }];
  return config;
}

function report(name: string, r: BotResult): void {
  console.log(
    `\n${name}: netWorth ${r.netWorth.toFixed(0)} | cash ${r.finalCash.toFixed(0)} | ` +
      `trades ${r.trades} | travels ${r.travels}`,
  );
  const top = Object.entries(r.rationaleCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  for (const [k, n] of top) console.log(`   ${n}×  ${k}`);
}

describe("M4 — test:arbitrage (H1)", () => {
  const seed = 1;
  const config = buildConfig(seed);

  const greedy = runBotSim(config, new GreedyBot(), "t1", TICKS);
  const random = runBotSim(config, new RandomBot(12345), "t1", TICKS);

  report("GreedyBot", greedy);
  report("RandomBot", random);

  it("GreedyBot går med vinst (utnyttjar spread trots frakt + egen påverkan)", () => {
    expect(greedy.netWorth).toBeGreaterThan(START_CASH);
  });

  it("GreedyBot slår RandomBot signifikant (H1 håller)", () => {
    expect(greedy.netWorth).toBeGreaterThan(random.netWorth * 1.2);
  });

  it("RandomBot slår inte marknaden (slumphandel + frakt lönar sig inte)", () => {
    // Skill ska krävas: ren slump ska inte kunna mjölka spreaden.
    expect(random.netWorth).toBeLessThan(greedy.netWorth);
  });

  it("håller över flera seeds (inte en lyckträff)", () => {
    for (const s of [2, 7, 99]) {
      const cfg = buildConfig(s);
      const g = runBotSim(cfg, new GreedyBot(), "t1", TICKS);
      const r = runBotSim(cfg, new RandomBot(s * 3 + 1), "t1", TICKS);
      expect(g.netWorth, `seed ${s}: greedy ${g.netWorth.toFixed(0)} vs random ${r.netWorth.toFixed(0)}`)
        .toBeGreaterThan(r.netWorth);
      expect(g.netWorth, `seed ${s}: greedy olönsam`).toBeGreaterThan(START_CASH);
    }
  });
});
