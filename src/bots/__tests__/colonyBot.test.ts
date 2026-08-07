import { describe, it, expect } from "vitest";
import { createMapConfig } from "../../engine/config";
import { FounderBot } from "../founderBots";
import { RivalBot } from "../rivalBot";
import { runMultiBotSim } from "../harness";
import type { BotEntry } from "../harness";

/**
 * 0.16 "Kolonierna" — test:bot-builds-and-earns (H5).
 *
 * Utan auto-produktion tjänar en bot inga pengar → botarna behöver en deterministisk
 * auto-placering i colony-läge (§10): grunda → placera högst värderad matchande extraktor på
 * rikaste täckta noden inom byggbar radie → matchande förädling → uppgradera medan arbets-
 * kraften ännu har slack. Bevisar att modellen är SPELBAR: en bot bygger upp sina kolonier
 * och går plus. Kör gatat ({colony}), kalibrerat vid k=1 (deterministiskt per seed).
 */

const START = 80_000;

function colonyBotConfig(seed: number, traderId: string) {
  const c = createMapConfig(seed, { dynamics: true, colony: true });
  c.traders = [{ id: traderId, startCash: START, startCity: "" }];
  return c;
}

describe("0.16 — test:bot-builds-and-earns (colony-läge är spelbart, H5)", () => {
  for (const seed of [1, 2, 3]) {
    it(`seed ${seed}: FounderBot bygger upp kolonier och går plus`, () => {
      const entries: BotEntry[] = [{ id: "founder", bot: new FounderBot(3, 3, 300) }];
      const { results, finalState } = runMultiBotSim(colonyBotConfig(seed, "founder"), entries, 2500);
      const built = finalState.colonyBuildings.filter((b) => b.ownerId === "founder" && b.level >= 1);
      // Byggde faktiskt upp städer (placerade + färdigställde extraktorer/förädling).
      expect(built.length, `seed ${seed} built`).toBeGreaterThan(0);
      // Gick plus: nettoförmögenheten översteg startkapitalet (ekonomin lever).
      expect(results.founder.netWorth, `seed ${seed} netWorth`).toBeGreaterThan(START);
      // Ingen kredit: kassan aldrig negativ.
      expect(results.founder.finalCash, `seed ${seed} cash`).toBeGreaterThanOrEqual(0);
    });
  }

  it("RivalBot bygger också upp kolonier i colony-läge (samma auto-placering via basklassen)", () => {
    const entries: BotEntry[] = [{ id: "rival", bot: new RivalBot(3, 3, 300) }];
    const { results, finalState } = runMultiBotSim(colonyBotConfig(1, "rival"), entries, 2500);
    const built = finalState.colonyBuildings.filter((b) => b.ownerId === "rival" && b.level >= 1);
    expect(built.length, "rival built").toBeGreaterThan(0);
    expect(results.rival.netWorth, "rival netWorth").toBeGreaterThan(START);
    expect(results.rival.finalCash, "rival cash").toBeGreaterThanOrEqual(0);
  });
});
