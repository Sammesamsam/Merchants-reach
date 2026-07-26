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

describe("0.4/0.14 — test:geography-matters (var du bygger avgör)", () => {
  // 0.14: kartan bytte projektion (axial-romb → offset-rektangel) → varje seed ger en NY
  // karta. Platsvalets värde är en STATISTISK sanning över geografier, inte en garanti på
  // varenda enskild karta: planerad placering har högre väntevärde OCH går aldrig back,
  // medan blind placering är en chansning (ibland tur, oftare sämre). Mät därför robustheten
  // över ett seed-spann (medel + median + golv + par-möten) i st.f. en spröd per-seed-vakt.
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

  function measure(): Array<{ seed: number; founder: number; random: number }> {
    return seeds.map((seed) => ({
      seed,
      founder: profit(runFounder(seed, new FounderBot(3, 3, 300))),
      random: profit(runFounder(seed, new RandomFounderBot(3, 3, 300))),
    }));
  }

  const median = (xs: number[]): number => {
    const s = [...xs].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

  it("planerad placering vinner robust: högre väntevärde + median, majoritet av möten, går aldrig back", () => {
    const rows = measure();
    const wins = rows.filter((r) => r.founder > r.random).length;
    const founders = rows.map((r) => r.founder);
    const randoms = rows.map((r) => r.random);
    // Strikt majoritet av par-möten (blind placering får ibland tur, men sällan).
    expect(wins).toBeGreaterThan(seeds.length / 2);
    // Högre väntevärde OCH median → planerad placering är systematiskt bättre.
    expect(mean(founders)).toBeGreaterThan(mean(randoms));
    expect(median(founders)).toBeGreaterThan(median(randoms));
    // Planerad placering går ALDRIG back (isolerings-/handelssvag geografi väljs bort).
    expect(Math.min(...founders)).toBeGreaterThan(0);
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
