import { describe, it, expect } from "vitest";
import { createMapConfig } from "../../engine/config";
import type { GameState } from "../../engine/types";
import { FounderBot } from "../founderBots";
import { RivalBot } from "../rivalBot";
import { runMultiBotSim } from "../harness";
import type { BotEntry } from "../harness";

/**
 * 0.7 "Tempo" — test:pacing.
 *
 * Med snålt startkapital (15k) + skalande stadskostnad (5k → 8k → 12.8k …) blir
 * expansion en RESA, inte ett blitz dag 1:
 *   - en FounderBot hinner INTE grunda 3 städer (kassan räcker till ~2).
 *   - Rivalen deadlockar inte trots snål start: den går plus och grundar ≥2 städer
 *     över 3000 tickar (samma tempo-regler, samma snåla kassa).
 *
 * Kör i dynamics-läge (createMapConfig(..., { dynamics: true })) så tempot är på.
 */

const START = 15_000;

function pacingConfig(seed: number, traderIds: string[]) {
  const config = createMapConfig(seed, { dynamics: true });
  config.traders = traderIds.map((id) => ({ id, startCash: START, startCity: "" }));
  return config;
}

function citiesOf(state: GameState, owner: string) {
  return state.cities.filter((c) => c.owner === owner && c.pos);
}

describe("0.7 — test:pacing (snålt kapital + skalkostnad → expansion är en resa)", () => {
  const seeds = [1, 2, 3];

  for (const seed of seeds) {
    it(`seed ${seed}: 15k räcker inte till 3 städer på 500 tickar`, () => {
      const entries: BotEntry[] = [{ id: "founder", bot: new FounderBot(3, 3, 300) }];
      const { finalState } = runMultiBotSim(pacingConfig(seed, ["founder"]), entries, 500);
      const founded = citiesOf(finalState, "founder").length;
      // Grundade minst en (expansion sker) men inte 3 (inget blitz).
      expect(founded, `founded ${founded} cities`).toBeGreaterThanOrEqual(1);
      expect(founded, `founded ${founded} cities`).toBeLessThan(3);
    });
  }

  it("Rivalen deadlockar inte: går plus och grundar ≥2 städer på 3000 tickar", () => {
    const entries: BotEntry[] = [{ id: "rival", bot: new RivalBot(3, 3, 300) }];
    const { results, finalState } = runMultiBotSim(pacingConfig(1, ["rival"]), entries, 3000);
    // Grundade ≥2 städer (expanderade trots snål start — ingen deadlock).
    expect(citiesOf(finalState, "rival").length, "rival cities").toBeGreaterThanOrEqual(2);
    // Gick plus: nettoförmögenheten översteg startkapitalet (ekonomin lever).
    expect(results.rival.netWorth, "rival net worth").toBeGreaterThan(START);
    // Ingen kredit: kassan aldrig negativ.
    expect(results.rival.finalCash, "rival cash").toBeGreaterThanOrEqual(0);
  });
});
