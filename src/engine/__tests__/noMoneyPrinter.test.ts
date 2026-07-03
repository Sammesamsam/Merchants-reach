import { describe, it, expect } from "vitest";
import { createEngine } from "../engine";
import { createDefaultConfig } from "../config";
import type { SimConfig } from "../types";

/**
 * test:no-money-printer (prototyp 0.3) — en byggnad är INGEN garanterad ränta.
 *
 * Bygg spannmål i stad A — en redan MÄTTAD marknad (A översvämmar spannmål,
 * priset ligger i golvet). Absorptionsmodellen ger då nästan ingen utdelning:
 * det mesta av överskottet förmultnar osålt. Kostnaden (800) hämtas aldrig hem.
 *
 * Jämför byggaren mot en avstående (ingen rutt i något fall, isolerar bygget):
 * byggarens kassa ska sluta LÄGRE — misstaget svider, marknaden bestraffar
 * kapital som spillts där ingen efterfrågan finns.
 */

const OWNER = "inv";

function baseConfig(): SimConfig {
  const config = createDefaultConfig(1);
  config.traders = [{ id: OWNER, startCash: 100_000, startCity: "A" }];
  return config;
}

function run(withBuilding: boolean, ticks: number) {
  const engine = createEngine(baseConfig());
  if (withBuilding) {
    engine.applyAction({ type: "investBuild", cityId: "A", good: "grain", ownerId: OWNER });
  }
  for (let t = 0; t < ticks; t++) engine.tick();
  const s = engine.getState();
  return { cash: s.traders[0].cash, building: s.buildings[0] };
}

describe("0.3 — test:no-money-printer (mättad marknad straffar)", () => {
  const TICKS = 2000;
  const abstainer = run(false, TICKS);
  const builder = run(true, TICKS);

  it("bygget i mättad marknad går back mot att avstå", () => {
    expect(builder.building.level).toBe(1);
    console.log(
      `\navstår kassa ${abstainer.cash.toFixed(0)}  |  bygger kassa ${builder.cash.toFixed(0)}  |  diff ${(builder.cash - abstainer.cash).toFixed(0)}`,
    );
    expect(builder.cash).toBeLessThan(abstainer.cash);
  });
});
