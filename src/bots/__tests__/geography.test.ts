import { describe, it, expect } from "vitest";
import { createMapConfig } from "../../engine/config";
import { FounderBot, RandomFounderBot } from "../founderBots";
import { runBotSim } from "../harness";
import type { BotResult } from "../harness";

/**
 * test:geography-matters (0.4, H1v4 — KÄRNTESTET) + test:no-island.
 *
 * Designdokumentets kärnpåstående: "var du bygger avgör." Gjort till mätbar
 * hypotes: FounderBot (poängsätter omland + komplementaritet, 0.3-principen räkna
 * in egen påverkan) mot RandomFounderBot (blint giltiga lägen). Samma budget, samma
 * seed, IDENTISK ruttlogik efter grundandet — enda skillnaden är PLATSVALET. Om
 * FounderBot vinner robust över seeds OCH flera kartseeds är påståendet bekräftat.
 *
 * test:no-island: en ensam stad utan handelsmöjlighet ska STAGNERA, inte blomstra —
 * isolering ska kosta. Motsatsbeviset till "geografi + handel = välstånd".
 */

const START = 100_000;
const TICKS = 3000;

function profit(r: BotResult): number {
  return r.netWorth - START;
}

function runFounder(seed: number, bot: FounderBot | RandomFounderBot): BotResult {
  // Fast karta (0.4-basen): platsvalet isoleras på EN karta oberoende av spelarantal.
  // Storleksformeln (0.6) har egna tester; här ska bara geografibeslutet mätas.
  const config = createMapConfig(seed, { sizing: false });
  config.traders = [{ id: "bot", startCash: START, startCity: "" }];
  return runBotSim(config, bot, "bot", TICKS);
}

describe("0.4 — test:geography-matters (var du bygger avgör)", () => {
  const seeds = [1, 2, 3, 7, 42];

  for (const seed of seeds) {
    it(`kartseed ${seed}: FounderBot slår RandomFounderBot`, () => {
      const founder = profit(runFounder(seed, new FounderBot(3, 3, 300)));
      const random = profit(runFounder(seed, new RandomFounderBot(3, 3, 300)));
      // Geografibeslutet ska löna sig: planerad placering > blind, och gå plus.
      expect(founder).toBeGreaterThan(random);
      expect(founder).toBeGreaterThan(0);
    });
  }

  it("FounderBot vinner robust över ALLA testade kartseeds", () => {
    let wins = 0;
    for (const seed of seeds) {
      const founder = profit(runFounder(seed, new FounderBot(3, 3, 300)));
      const random = profit(runFounder(seed, new RandomFounderBot(3, 3, 300)));
      if (founder > random) wins++;
    }
    expect(wins).toBe(seeds.length);
  });

  it("determinism: samma bot + seed ger identiskt nettovärde", () => {
    const a = runFounder(3, new FounderBot(3, 3, 300));
    const b = runFounder(3, new FounderBot(3, 3, 300));
    expect(a.netWorth).toBe(b.netWorth);
  });
});

describe("0.4 — test:no-island (isolering ska kosta)", () => {
  it("en ensam stad stagnerar (går inte plus) medan en nätverksgrundare blomstrar", () => {
    for (const seed of [1, 3, 42]) {
      // Ensam: bara EN stad → inga rutter möjliga → ingen handelsintäkt.
      const lone = profit(runFounder(seed, new FounderBot(1, 3, 300)));
      // Nätverk: tre komplementära städer + rutter.
      const network = profit(runFounder(seed, new FounderBot(3, 3, 300)));
      expect(network).toBeGreaterThan(0); // handel + geografi = välstånd
      expect(lone).toBeLessThan(network); // isolering underpresterar grovt
      expect(lone).toBeLessThanOrEqual(0); // ensamstaden blomstrar INTE (kostade netto)
    }
  });
});
