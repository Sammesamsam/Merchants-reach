import { describe, it, expect } from "vitest";
import { createMapConfig } from "../../engine/config";
import { generateMap, profileFromHinterland, hexDistance } from "../../engine/map";
import { GOODS } from "../../engine/types";
import type { GameState } from "../../engine/types";
import { FounderBot } from "../founderBots";
import { RivalBot } from "../rivalBot";
import { runMultiBotSim } from "../harness";
import type { BotEntry } from "../harness";

/**
 * 0.5 — test:contested-locations.
 *
 * Kärnpåståendet: konkurrensen om LÄGEN är verklig. Människo-proxyn (FounderBot)
 * och AI:n (RivalBot) använder SAMMA platsval-scoring → de vill ha samma topplägen.
 * I en delad engine med turordning tar den som väljer FÖRST toppläget; den som
 * väljer SIST tvingas till näst-bäst (kärnans startskydd/ensamrätt blockerar det
 * bästa läget). Om konkurrensen inte vore verklig skulle båda ha fått toppläget.
 */

const START = 100_000;
const FOUND_TICKS = 12; // räcker för att grunda alla tre städer (en per beslut)

function mapConfig(seed: number, ids: string[]) {
  // Fast karta (0.5-basen): solo-toppvalet och fler-spelar-körningen måste dela EXAKT
  // samma karta för att "vem hinner först"-logiken ska gälla. Storleksformeln (0.6)
  // skulle ge olika kartstorlek per spelarantal → separata tester för den.
  const config = createMapConfig(seed, { sizing: false });
  config.traders = ids.map((id) => ({ id, startCash: START, startCity: "" }));
  return config;
}

/** En ägares huvudstad (första staden, isCapital). */
function capitalOf(state: GameState, owner: string) {
  return state.cities.find((c) => c.owner === owner && c.isCapital && c.pos);
}

/** Omlandets värde för ett läge — samma modell som FounderBots förstastads-val (0.11):
 * baspris × faktisk efterfrågan, där en förädlingsbar råvara ärver sin slutvaras värde. */
function siteValue(seed: number, x: number, y: number): number {
  const config = createMapConfig(seed);
  const map = generateMap(config.seed, config.map!);
  const prof = profileFromHinterland(map, x, y, config.founding!.harvestRadius);
  const base = config.basePrices;
  const cpc = config.consumptionPerCapita;
  const REFINES_TO: Partial<Record<string, keyof typeof base>> = { grain: "beer", ironOre: "tools", wool: "cloth" };
  const valueOf = (g: keyof typeof base): number => {
    const directVal = base[g] * Math.max(cpc[g], 0.01);
    const refined = REFINES_TO[g];
    const refinedVal = refined ? base[refined] * Math.max(cpc[refined], 0.01) : 0;
    return Math.max(directVal, refinedVal);
  };
  return GOODS.reduce((s, g) => s + (prof[g] ?? 0) * valueOf(g), 0);
}

/** Grundar ensam och returnerar första-stadens läge (det ostörda toppvalet). */
function soloTopSpot(seed: number, bot: FounderBot | RivalBot): { x: number; y: number } {
  const { finalState } = runMultiBotSim(mapConfig(seed, ["solo"]), [{ id: "solo", bot }], FOUND_TICKS);
  const cap = finalState.cities.find((c) => c.owner === "solo" && c.isCapital && c.pos)!;
  return { x: cap.pos!.x, y: cap.pos!.y };
}

describe("0.5 — test:contested-locations (konkurrensen om lägen är verklig)", () => {
  // Kartseeds med tydliga topplägen — den som väljer sist ska tvingas bort.
  const seeds = [1, 2, 3, 7];

  for (const seed of seeds) {
    it(`seed ${seed}: människo-proxy och AI VILL ha samma toppläge (ostört)`, () => {
      const humanTop = soloTopSpot(seed, new FounderBot(3, 3, 300));
      const aiTop = soloTopSpot(seed, new RivalBot(3, 3, 300));
      // Bägge scoringarna pekar på SAMMA förstastadsläge → de konkurrerar på riktigt.
      expect(aiTop).toEqual(humanTop);
    });

    it(`seed ${seed}: den som väljer FÖRST tar toppläget, den som väljer SIST tvingas till näst-bäst`, () => {
      const top = soloTopSpot(seed, new FounderBot(3, 3, 300));
      const topVal = siteValue(seed, top.x, top.y);

      // Turordning: människo-proxyn väljer först, AI:n sist.
      const entries: BotEntry[] = [
        { id: "human", bot: new FounderBot(3, 3, 300) },
        { id: "rival", bot: new RivalBot(3, 3, 300) },
      ];
      const { finalState } = runMultiBotSim(mapConfig(seed, ["human", "rival"]), entries, FOUND_TICKS);

      const humanCap = capitalOf(finalState, "human")!;
      const rivalCap = capitalOf(finalState, "rival")!;
      expect(humanCap, "människan grundade en huvudstad").toBeTruthy();
      expect(rivalCap, "AI:n grundade en huvudstad").toBeTruthy();

      // Den som valde först fick toppläget.
      expect({ x: humanCap.pos!.x, y: humanCap.pos!.y }).toEqual(top);
      // Den som valde sist tvingades bort från toppläget (startskyddet blockerade).
      expect({ x: rivalCap.pos!.x, y: rivalCap.pos!.y }).not.toEqual(top);

      // Och till ett STRIKT sämre (eller lika) omland — näst-bäst, inte ett bättre läge.
      const rivalVal = siteValue(seed, rivalCap.pos!.x, rivalCap.pos!.y);
      expect(rivalVal).toBeLessThanOrEqual(topVal);

      // Startskyddet respekterades: AI:ns huvudstad ligger utanför människans startzon.
      const F = createMapConfig(seed).founding!;
      const startExcl = F.startExclusionRadius ?? F.exclusionRadius;
      const d = hexDistance(humanCap.pos!.x, humanCap.pos!.y, rivalCap.pos!.x, rivalCap.pos!.y);
      expect(d).toBeGreaterThanOrEqual(startExcl);
    });
  }

  it("omvänd turordning: den som väljer först vinner läget oavsett vem det är", () => {
    const seed = 1;
    const top = soloTopSpot(seed, new FounderBot(3, 3, 300));
    // Nu väljer AI:n först.
    const entries: BotEntry[] = [
      { id: "rival", bot: new RivalBot(3, 3, 300) },
      { id: "human", bot: new FounderBot(3, 3, 300) },
    ];
    const { finalState } = runMultiBotSim(mapConfig(seed, ["rival", "human"]), entries, FOUND_TICKS);
    const rivalCap = capitalOf(finalState, "rival")!;
    const humanCap = capitalOf(finalState, "human")!;
    expect({ x: rivalCap.pos!.x, y: rivalCap.pos!.y }).toEqual(top);
    expect({ x: humanCap.pos!.x, y: humanCap.pos!.y }).not.toEqual(top);
  });
});
