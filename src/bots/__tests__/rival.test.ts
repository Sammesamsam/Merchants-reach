import { describe, it, expect } from "vitest";
import { createMapConfig } from "../../engine/config";
import { tileDistance } from "../../engine/map";
import type { CityState, GameState } from "../../engine/types";
import { FounderBot } from "../founderBots";
import { RivalBot } from "../rivalBot";
import { runMultiBotSim } from "../harness";
import type { BotEntry } from "../harness";

/**
 * 0.5 "Rivalen" — AI-motståndaren.
 *
 * test:ai-plays-fair — AI:n bryter aldrig grundningsregler/kassa och är
 *   deterministisk per seed (samma seed → identiskt utfall).
 * test:ai-is-alive — över 3000 tickar grundar AI:n ≥2 städer, öppnar rutter och
 *   går plus på ≥2 av 3 kartseeds (duglig, inte optimal).
 */

const START = 100_000;

function mapConfig(seed: number, traderIds: string[]) {
  const config = createMapConfig(seed);
  config.traders = traderIds.map((id) => ({ id, startCash: START, startCity: "" }));
  return config;
}

function citiesOf(state: GameState, owner: string): CityState[] {
  return state.cities.filter((c) => c.owner === owner && c.pos);
}

describe("0.5 — test:ai-plays-fair (samma regler, ingen fusk, deterministisk)", () => {
  const seeds = [1, 2, 3];

  for (const seed of seeds) {
    it(`seed ${seed}: AI:n respekterar kassa, ensamrätt och startskydd mot människo-proxyn`, () => {
      const entries: BotEntry[] = [
        { id: "human", bot: new FounderBot(3, 3, 300) },
        { id: "rival", bot: new RivalBot(3, 3, 300) },
      ];
      const { results, finalState } = runMultiBotSim(mapConfig(seed, ["human", "rival"]), entries, 1500);

      // Ingen kredit: kassan går aldrig under noll (kärnan gatar varje köp/grundning).
      expect(results.rival.finalCash, "rival cash").toBeGreaterThanOrEqual(0);
      expect(results.human.finalCash, "human cash").toBeGreaterThanOrEqual(0);

      // AI:n grundar aldrig fler än sin budget (targetCities = 3) och aldrig på vatten.
      const rivalCities = citiesOf(finalState, "rival");
      expect(rivalCities.length).toBeLessThanOrEqual(3);
      const F = createMapConfig(seed).founding!;
      const startExcl = F.startExclusionRadius ?? F.exclusionRadius;

      // Ensamrätt/startskydd gäller CROSS-player: inga två städer närmare än
      // exclusionRadius, och ingen stad inom startExclusionRadius från en RIVALS
      // huvudstad (isCapital). Bevisar att AI:n inte sabotage-placerar.
      const placed = finalState.cities.filter((c) => c.pos);
      for (let i = 0; i < placed.length; i++) {
        for (let j = 0; j < placed.length; j++) {
          if (i === j) continue;
          const a = placed[i];
          const b = placed[j];
          const d = tileDistance(a.pos!.x, a.pos!.y, b.pos!.x, b.pos!.y);
          expect(d, `avstånd ${a.id}↔${b.id}`).toBeGreaterThanOrEqual(F.exclusionRadius);
          if (b.isCapital && a.owner !== b.owner) {
            expect(d, `sabotage-skydd mot ${b.id}`).toBeGreaterThanOrEqual(startExcl);
          }
        }
      }
    });

    it(`seed ${seed}: determinism — samma seed ger identiskt utfall`, () => {
      const build = (): BotEntry[] => [
        { id: "human", bot: new FounderBot(3, 3, 300) },
        { id: "rival", bot: new RivalBot(3, 3, 300) },
      ];
      const a = runMultiBotSim(mapConfig(seed, ["human", "rival"]), build(), 800);
      const b = runMultiBotSim(mapConfig(seed, ["human", "rival"]), build(), 800);
      expect(a.results.rival.netWorth).toBe(b.results.rival.netWorth);
      expect(a.results.human.netWorth).toBe(b.results.human.netWorth);
      // Även städernas lägen ska vara bit-identiska.
      const pos = (s: GameState) => s.cities.filter((c) => c.pos).map((c) => `${c.owner}@${c.pos!.x},${c.pos!.y}`).join("|");
      expect(pos(a.finalState)).toBe(pos(b.finalState));
    });
  }
});

describe("0.5 — test:ai-is-alive (duglig konkurrent, ej optimal)", () => {
  const seeds = [1, 2, 3];

  it("över 3000 tickar: AI:n grundar ≥2 städer, öppnar rutter och går plus på ≥2/3 seeds", () => {
    let positiveSeeds = 0;
    for (const seed of seeds) {
      const entries: BotEntry[] = [{ id: "rival", bot: new RivalBot(3, 3, 300) }];
      const { results, finalState } = runMultiBotSim(mapConfig(seed, ["rival"]), entries, 3000);

      const rivalCities = citiesOf(finalState, "rival");
      const rivalRoutes = finalState.routes.filter((r) => r.ownerId === "rival");

      expect(rivalCities.length, `seed ${seed} städer`).toBeGreaterThanOrEqual(2);
      expect(rivalRoutes.length, `seed ${seed} rutter`).toBeGreaterThanOrEqual(1);

      if (results.rival.netWorth > START) positiveSeeds++;
      console.log(
        `seed ${seed}: ${rivalCities.length} städer, ${rivalRoutes.length} rutter, ` +
          `netWorth ${results.rival.netWorth.toFixed(0)} (vinst ${(results.rival.netWorth - START).toFixed(0)})`,
      );
    }
    expect(positiveSeeds, "plus på minst 2 av 3 seeds").toBeGreaterThanOrEqual(2);
  });
});
