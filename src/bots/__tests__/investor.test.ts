import { describe, it, expect } from "vitest";
import { createDefaultConfig } from "../../engine/config";
import { InvestorBot, RouteOnlyBot } from "../routeBots";
import { runBotSim } from "../harness";
import type { BotResult } from "../harness";

/**
 * test:investor (H1v3, OMPRÖVAD M7) — TRADE vs INVESTERING i den öppna
 * knapphetsekonomin.
 *
 * Efter interdependens-pivoten (M7) är handelsräntorna enorma: bristvarorna
 * pegar högt och rutterna skördar en fet, permanent spread. I den världen kan
 * INGEN produktionsinvestering slå ren handel — varje byggnad ADDERAR utbud som
 * KOMPRIMERAR just den knapphet rutterna lever på. Investering är därför en
 * DISCIPLINERAD diversifierare (livskraftig, går plus), inte en multiplikator.
 * Den giriga "investering ger alfa" från 0.3 återkommer först i 0.4, när
 * befolkningstillväxt/stadsgrundande höjer efterfrågan så att produktion blir en
 * knapphet i sig.
 *
 * InvestorBot är nu disciplinerad ("gaffel 1 light", M7): bygger bara native-varor,
 * aldrig i marknader den själv importerar till, tak på antal byggen — den
 * självförstör alltså inte maniskt (gamla giriga boten tappade mer). Krav:
 *   1. RouteOnly går plus (golvet: rutter räcker).
 *   2. InvestorBot går plus (disciplinerad investering är livskraftig, ej fälla).
 *   3. Handeln dominerar investeringen i denna fas (RouteOnly ≥ Investor) — stabilt
 *      över seeds. GAPET rapporteras (nu < 1×: dokumenterad inversion mot 0.3).
 */

const TICKS = 3000;
const START_CASH = 50_000;
const NUM_ROUTES = 2;
const WARMUP = 300;

function buildConfig(seed: number) {
  const config = createDefaultConfig(seed);
  config.traders = [{ id: "bot", startCash: START_CASH, startCity: "A" }];
  return config;
}

function profit(r: BotResult): number {
  return r.netWorth - START_CASH;
}

describe("0.3/M7 — test:investor (handel vs investering, omprövad)", () => {
  const seeds = [1, 2, 7];
  const gaps: number[] = [];

  for (const seed of seeds) {
    const cfg = buildConfig(seed);
    const routeOnly = runBotSim(cfg, new RouteOnlyBot(NUM_ROUTES, WARMUP), "bot", TICKS);
    const investor = runBotSim(cfg, new InvestorBot(NUM_ROUTES, WARMUP), "bot", TICKS);

    const gap = profit(investor) / Math.max(1, profit(routeOnly));
    gaps.push(gap);

    console.log(`\n— seed ${seed} —`);
    console.log(`RouteOnly  vinst ${profit(routeOnly).toFixed(0).padStart(8)}`);
    console.log(`Investor   vinst ${profit(investor).toFixed(0).padStart(8)}`);
    console.log(`   GAP (investor/route-only): ${gap.toFixed(2)}×`);

    it(`seed ${seed}: RouteOnlyBot går plus (golvet håller)`, () => {
      expect(profit(routeOnly), `route-only ${profit(routeOnly).toFixed(0)}`).toBeGreaterThan(0);
    });

    it(`seed ${seed}: InvestorBot går plus (disciplinerad investering är livskraftig)`, () => {
      expect(profit(investor), `investor ${profit(investor).toFixed(0)}`).toBeGreaterThan(0);
    });

    it(`seed ${seed}: handeln dominerar investeringen (öppen knapphetsekonomi)`, () => {
      expect(
        profit(routeOnly),
        `route-only ${profit(routeOnly).toFixed(0)} vs investor ${profit(investor).toFixed(0)}`,
      ).toBeGreaterThanOrEqual(profit(investor));
    });
  }

  it("gapet är stabilt < 1× över seeds (dokumenterad inversion — produktion väntar på 0.4)", () => {
    const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    console.log(`\nGENOMSNITTLIGT GAP: ${avg.toFixed(2)}×  (seeds: ${gaps.map((g) => g.toFixed(2)).join(", ")})`);
    expect(avg).toBeLessThan(1.0);
  });
});
