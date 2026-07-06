import { describe, it, expect } from "vitest";
import { createEngine } from "../engine";
import { createDefaultConfig } from "../config";
import { GOODS } from "../types";

/**
 * test:stability (§6, omramad M7) — kör 5 000 tickar i den ÖPPNA ekonomin (de tre
 * standardlederna aktiva) och verifierar H2:
 *   1. Inget pris fastnar i tak/golv > 500 tickar i sträck i JÄMVIKT (efter en
 *      uppvärmning då rutterna rampar) — marknaden andas av taket när handeln flyter
 *   2. Låg prisoscillation (variationskoefficient) senaste 1 000 tickarna
 *   3. Inget lager växer obegränsat (sänkan funkar)
 *
 * Varför öppen ekonomi: efter interdependens-pivoten (M7) är städerna medvetet
 * beroende — i en HANDELSLÖS sim pegar bristvarorna i taket permanent (det ÄR
 * knapphetssignalen, by design). Stabiliteten som spelaren möter är därför en
 * egenskap hos det handlande systemet, inte hos en isolerad stad.
 */

const TICKS = 5000;
const WINDOW = 1000;
const WARMUP = 1000; // rutterna rampar upp; peg mäts i jämvikt därefter
const MAX_PEG_RUN = 500;
const MAX_CV = 0.25; // diskreta leveranser (40 enh/order) ger lumpigare pris än en sluten sim
const MAX_STOCK = 50000; // absolut sanity-gräns
const MAX_GROWTH = 1.1; // medellager sista fönstret / föregående fönster

interface Series {
  price: number[];
  stock: number[];
}

function runSimulation() {
  const config = createDefaultConfig(1);
  // Öppen ekonomi: rik ägare aktiverar de tre standardlederna (bidirektionella).
  config.traders = [{ id: "owner", startCash: 1_000_000, startCity: "A" }];
  const engine = createEngine(config);
  const pairs: Array<[string, string]> = [
    ["A", "B"],
    ["A", "C"],
    ["B", "C"],
  ];
  for (const [a, b] of pairs) {
    engine.applyAction({ type: "activateRoute", routeId: `${a}-${b}`, ownerId: "owner", from: a, to: b });
  }

  // series[cityId][good]
  const series: Record<string, Record<string, Series>> = {};
  for (const c of config.cities) {
    series[c.id] = {};
    for (const g of GOODS) series[c.id][g] = { price: [], stock: [] };
  }

  for (let t = 0; t < TICKS; t++) {
    engine.tick();
    const state = engine.getState();
    for (const city of state.cities) {
      for (const g of GOODS) {
        series[city.id][g].price.push(city.prices[g]);
        series[city.id][g].stock.push(city.inventory[g]);
      }
    }
  }

  return { config, series };
}

function longestPegRun(price: number[], floor: number, ceil: number): number {
  let longest = 0;
  let current = 0;
  for (const p of price) {
    const pegged = p <= floor * 1.001 || p >= ceil * 0.999;
    current = pegged ? current + 1 : 0;
    if (current > longest) longest = current;
  }
  return longest;
}

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function stddev(xs: number[]): number {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
}

describe("M2 — prismodell, test:stability", () => {
  const { config, series } = runSimulation();
  // Endast aktiva varor mäts; inerta 0.11-varor (fish m.fl.) saknar efterfrågan i
  // classic och pegar därför i taket by design — de är inte del av den handlade marknaden.
  const activeGoods = GOODS.filter((g) => config.consumptionPerCapita[g] > 0);

  it("inget pris fastnar i tak/golv > 500 tickar i sträck (i jämvikt)", () => {
    for (const city of config.cities) {
      for (const g of activeGoods) {
        const base = config.basePrices[g];
        const floor = base * config.priceFloorFactor;
        const ceil = base * config.priceCeilFactor;
        // Mät i jämvikt (efter uppvärmningen då rutterna rampar upp).
        const run = longestPegRun(series[city.id][g].price.slice(WARMUP), floor, ceil);
        expect(
          run,
          `${city.id}/${g} fastnade i tak/golv ${run} tickar i sträck`,
        ).toBeLessThanOrEqual(MAX_PEG_RUN);
      }
    }
  });

  it("låg prisoscillation (variationskoefficient < 0.25) senaste 1000 tickarna", () => {
    for (const city of config.cities) {
      for (const g of activeGoods) {
        const tail = series[city.id][g].price.slice(-WINDOW);
        const cv = stddev(tail) / mean(tail);
        expect(cv, `${city.id}/${g} oscillerar (CV=${cv.toFixed(3)})`).toBeLessThan(MAX_CV);
      }
    }
  });

  it("inget lager växer obegränsat (sänkan funkar)", () => {
    for (const city of config.cities) {
      for (const g of activeGoods) {
        const stock = series[city.id][g].stock;
        const maxStock = Math.max(...stock);
        expect(maxStock, `${city.id}/${g} sprängde sanity-gränsen`).toBeLessThan(MAX_STOCK);

        const prevWindow = stock.slice(-2 * WINDOW, -WINDOW);
        const lastWindow = stock.slice(-WINDOW);
        const growth = mean(lastWindow) / Math.max(1e-6, mean(prevWindow));
        expect(growth, `${city.id}/${g} växer fortfarande (tillväxt=${growth.toFixed(3)})`)
          .toBeLessThan(MAX_GROWTH);
      }
    }
  });
});
