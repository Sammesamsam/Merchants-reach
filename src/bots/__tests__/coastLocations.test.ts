import { describe, it, expect } from "vitest";
import { createMapConfig } from "../../engine/config";
import { generateMap, hasWaterAccess } from "../../engine/map";
import { FounderBot, RandomFounderBot } from "../founderBots";
import { runMultiBotSim } from "../harness";
import type { GameState } from "../../engine/types";

/**
 * 0.6 — test:coast-locations-win (H4 som botbeteende).
 *
 * H4: "vatten är billig transport" ska göra kust- och flodlägen mätbart bättre. Som
 * botbeteende: FounderBot (som väger in en vattenbonus i platsvalet) ska landa sina
 * städer på vattenlägen KLART oftare än en blind grundare. Om vattentillgång inte
 * spelade roll skulle andelen vattenlägen vara densamma som slumpen.
 */

const START = 100_000;
const FOUND_TICKS = 12;

function config(seed: number, id: string) {
  // Fast karta (0.5-basen) → hasWaterAccess mäts på exakt den karta boten grundade på.
  const cfg = createMapConfig(seed, { sizing: false });
  cfg.traders = [{ id, startCash: START, startCity: "" }];
  return cfg;
}

/** Andel av botens grundade städer som har vattentillgång (kust/flod). */
function waterCityShare(seed: number, bot: FounderBot | RandomFounderBot): { water: number; total: number } {
  const cfg = config(seed, "solo");
  const map = generateMap(cfg.seed, cfg.map!);
  const { finalState } = runMultiBotSim(cfg, [{ id: "solo", bot }], FOUND_TICKS);
  const cities = (finalState as GameState).cities.filter((c) => c.pos);
  const water = cities.filter((c) => hasWaterAccess(map, c.pos!.x, c.pos!.y)).length;
  return { water, total: cities.length };
}

describe("0.6 — test:coast-locations-win (FounderBot föredrar vattenlägen)", () => {
  const seeds = [1, 2, 3, 7, 42];

  it("FounderBot grundar på vattenlägen KLART oftare än en blind grundare", () => {
    let founderWater = 0;
    let founderTotal = 0;
    let randomWater = 0;
    let randomTotal = 0;
    for (const seed of seeds) {
      const f = waterCityShare(seed, new FounderBot(3, 3, 300));
      const r = waterCityShare(seed, new RandomFounderBot(3, 3, 300));
      founderWater += f.water;
      founderTotal += f.total;
      randomWater += r.water;
      randomTotal += r.total;
    }
    const founderShare = founderWater / founderTotal;
    const randomShare = randomWater / randomTotal;
    // Vattenbonusen ska synas: FounderBots andel vattenlägen ligger KLART över den blinda.
    // I 0.11 fick inlandet en rikare ekonomi (malm→stål→verktyg, ull→kläde) → ett par
    // riktigt rika inlandslägen slår ibland kusten på rent varuvärde, så boten tar
    // typiskt ETT prime-kustläge + rika inlandslägen. Andelen vatten är därför inte
    // längre en ren majoritet, men fortfarande en MARKANT och robust preferens: minst
    // dubbelt så hög som en blind grundare och en påtaglig minoritet av alla lägen.
    // (Tas vattenbonusen bort → andelarna sammanfaller → testet fallerar, som avsett.)
    expect(founderShare).toBeGreaterThan(randomShare * 2);
    expect(founderShare).toBeGreaterThan(0.4);
  });
});
