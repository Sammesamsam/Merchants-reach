import { describe, it, expect } from "vitest";
import { createMapConfig } from "../config";
import { findPath, generateMap, profileFromHinterland, resolveMap } from "../map";
import type { GameMap, Tile } from "../map";
import { FounderBot } from "../../bots/founderBots";
import { runMultiBotSim } from "../../bots/harness";
import type { BotEntry } from "../../bots/harness";
import type { GameState, SimConfig } from "../types";

/**
 * 0.15 "Landskapet" — upplösningsratten `k` (mapResolution).
 *
 * Kärnhypotes H0: kartan kan bli ~k² finare utan att EN enda ekonomisk siffra rör sig.
 * Bevisas genom att den skalade katalogen (spec §3-4) gör samma verkliga sträcka lika dyr,
 * samma omland lika värt och samma tempo lika snabbt vid k=1 och k=3. k=1 är BIT-IDENTISKT
 * (hela den befintliga sviten + GreedyBot-vakten 78691 kör k=1 → orörda).
 *
 * Testerna jämför EKONOMI/STATISTIK — inte cellinnehåll (kartorna vid k=1 och k=3 skiljer
 * sig i cellantal och därmed RNG-ström; det är väntat).
 */

/** Bygger en rak vattenkorridor (1 rad, W celler) med given upplösning. */
function waterCorridor(width: number, resolution: number): GameMap {
  const tiles: Tile[] = [];
  for (let q = 0; q < width; q++) {
    tiles.push({ terrain: "water", resource: null, richness: 0, elevation: 0, coast: false, river: false, island: false });
  }
  return { width, height: 1, tiles, resolution };
}

describe("0.15 — mapResolution (finkornig karta utan ekonomiändring)", () => {
  it("test:resolution-k1-identical — k=1 ger bit-identisk karta (hård invariant)", () => {
    for (const seed of [1, 2, 3]) {
      const bare = createMapConfig(seed, { dynamics: true, distance: true, ports: true });
      const k1 = createMapConfig(seed, { dynamics: true, distance: true, ports: true, resolution: 1 });
      // Utelämnad resolution och resolution:1 är samma sak: mapResolution normaliseras till 1
      // och ingen katalogpost skalas → identiska kartor cellvis.
      expect(k1.mapResolution).toBe(1);
      const mapBare = resolveMap(bare)!;
      const mapK1 = resolveMap(k1)!;
      expect(mapK1.width).toBe(mapBare.width);
      expect(mapK1.height).toBe(mapBare.height);
      expect(mapK1.tiles).toEqual(mapBare.tiles);
      // Katalogen är oskalad vid k=1.
      expect(k1.founding!.harvestRadius).toBe(bare.founding!.harvestRadius);
      expect(k1.freight.terrainStepCost).toEqual(bare.freight.terrainStepCost);
      expect(k1.mapSizing!.baseArea).toBe(bare.mapSizing!.baseArea);
    }
  });

  it("test:catalog-scaling — k=3 skalar katalogen enligt reglerna (× k / ÷ k / × k²)", () => {
    const base = createMapConfig(1, { dynamics: true, distance: true, ports: true });
    const k3 = createMapConfig(1, { dynamics: true, distance: true, ports: true, resolution: 3 });
    expect(k3.mapResolution).toBe(3);
    // Avstånd/radier → × k
    expect(k3.founding!.rangeRadius).toBe(base.founding!.rangeRadius * 3);
    expect(k3.founding!.exclusionRadius).toBe(base.founding!.exclusionRadius * 3);
    expect(k3.founding!.startExclusionRadius).toBe(base.founding!.startExclusionRadius! * 3);
    expect(k3.founding!.harvestRadius).toBe(base.founding!.harvestRadius * 3);
    // Per-steg-kostnader → ÷ k
    expect(k3.freight.terrainStepCost!.water).toBeCloseTo(base.freight.terrainStepCost!.water / 3, 10);
    expect(k3.freight.terrainStepCost!.mountain).toBeCloseTo(base.freight.terrainStepCost!.mountain / 3, 10);
    expect(k3.freight.terrainStepTime!.forest).toBeCloseTo(base.freight.terrainStepTime!.forest / 3, 10);
    // Ytbaserade → × k²
    expect(k3.mapSizing!.baseArea).toBe(base.mapSizing!.baseArea * 9);
    expect(k3.mapSizing!.perPlayerArea).toBe(base.mapSizing!.perPlayerArea * 9);
    expect(k3.seaShape!.largeLandmassMinCells).toBe(base.seaShape!.largeLandmassMinCells * 9);
    // coastFraction = 1D/2D-kvot → ÷ k; roughness (skalinvariant) orörd
    expect(k3.seaShape!.coastFractionMin).toBeCloseTo(base.seaShape!.coastFractionMin / 3, 10);
    expect(k3.seaShape!.coastFractionMax).toBeCloseTo(base.seaShape!.coastFractionMax / 3, 10);
    expect(k3.seaShape!.minLargeIslandRoughness).toBe(base.seaShape!.minLargeIslandRoughness);
    // Per-resa/per-transaktion i pengar skalar medvetet INTE.
    expect(k3.freight.fixedFee).toBe(base.freight.fixedFee);
    expect(k3.routing.activationFee).toBe(base.routing.activationFee);
    expect(k3.founding!.cost).toBe(base.founding!.cost);
    // Per-cell-sannolikhet skalar INTE (× k² → > 1 ogiltig).
    expect(k3.map!.resourceDensity).toBe(base.map!.resourceDensity);
  });

  it("test:resolution-invariant-freight (H0) — samma verkliga sträcka kostar/tar lika lång tid", () => {
    // En resa över 10 verkliga steg. Vid k=3 blir samma sträcka 30 celler à ⅓ stegkostnad
    // → samma totalkostnad och samma restid. Bevisar per-steg ÷ k över × k celler = invariant.
    const step1 = createMapConfig(1, { distance: true }).freight;
    const step3 = createMapConfig(1, { distance: true, resolution: 3 }).freight;
    const corr1 = waterCorridor(11, 1); // 10 steg
    const corr3 = waterCorridor(31, 3); // 30 steg
    const p1 = findPath(corr1, 0, 0, 10, 0, step1.terrainStepCost!, step1.terrainStepTime!)!;
    const p3 = findPath(corr3, 0, 0, 30, 0, step3.terrainStepCost!, step3.terrainStepTime!)!;
    expect(p1.cost).toBeCloseTo(p3.cost, 9); // 10·1 == 30·(1/3)
    expect(p1.time).toBeCloseTo(p3.time, 9);
  });

  it("test:hinterland-density — omlandets värde per stad är aggregerat oförändrat vid k=3", () => {
    // Genererar samma slags klassiska karta vid k=1 (40×30) och k=3 (120×90, resolution 3).
    // Utan normalisering vore k=3-summan ~7× större; med skiv-cellkvot-normaliseringen ska
    // MEDELvärdet per läge ligga nära k=1 (statistiskt — kartorna skiljer sig cellvis).
    const base = createMapConfig(1, { dynamics: true }).map!;
    const prices = createMapConfig(1, { dynamics: true }).basePrices;

    function meanSiteValue(width: number, height: number, resolution: number, harvestRadius: number): number {
      const map = generateMap(7, { ...base, width, height, resolution });
      let sum = 0;
      let n = 0;
      const margin = harvestRadius + 1;
      for (let r = margin; r < height - margin; r += 2) {
        for (let q = margin; q < width - margin; q += 2) {
          const prof = profileFromHinterland(map, q, r, harvestRadius);
          let v = 0;
          for (const g of Object.keys(prof) as (keyof typeof prices)[]) v += (prof[g] ?? 0) * prices[g];
          sum += v;
          n++;
        }
      }
      return sum / n;
    }

    const v1 = meanSiteValue(40, 30, 1, 3);
    const v3 = meanSiteValue(120, 90, 3, 9);
    const ratio = v3 / v1;
    // Normaliseringen håller aggregatet inom snäv tolerans (utan den vore ratio ~7).
    expect(ratio).toBeGreaterThan(0.85);
    expect(ratio).toBeLessThan(1.15);
  });

  it("test:resolution-invariant-founding — FounderBot grundar + växer likvärdigt vid k=1 och k=3", () => {
    // Klassisk (dynamics-only) LANDkarta: en dominerande landmassa → rutter blockeras aldrig
    // av hav (det arkipelag-/hamnberoende som gör den spelbara kartan bruskänslig faller bort),
    // så invariansen i grundning + produktion + tillväxt kan isoleras. Liten karta för fart:
    // k=1 baseArea 900, k=3 samma verkliga yta (× 9). Grundningskostnad (pengar) skalar EJ med k.
    function foundingConfig(seed: number, resolution: number): SimConfig {
      const config = createMapConfig(seed, { dynamics: true, resolution });
      config.mapSizing!.baseArea = 900 * resolution * resolution;
      config.mapSizing!.perPlayerArea = 0;
      config.traders = [{ id: "founder", startCash: 15_000, startCity: "" }];
      return config;
    }
    function run(seed: number, resolution: number): { founded: number; pop: number; netWorth: number } {
      const entries: BotEntry[] = [{ id: "founder", bot: new FounderBot(3, 3, 300) }];
      const { results, finalState }: { results: Record<string, { netWorth: number }>; finalState: GameState } =
        runMultiBotSim(foundingConfig(seed, resolution), entries, 700);
      const mine = finalState.cities.filter((c) => c.owner === "founder" && c.pos);
      return {
        founded: mine.length,
        pop: mine.reduce((a, c) => a + c.population, 0),
        netWorth: results.founder.netWorth,
      };
    }

    for (const seed of [1, 2]) {
      const a = run(seed, 1);
      const b = run(seed, 3);
      // Grundningstempot är k-invariant (kostnad i pengar, oskalad) → samma antal ±1.
      expect(Math.abs(a.founded - b.founded), `seed ${seed}: founded ${a.founded} vs ${b.founded}`).toBeLessThanOrEqual(1);
      // Ekonomin lever i båda (positiv nettoförmögenhet).
      expect(a.netWorth, `seed ${seed}: k1 netWorth`).toBeGreaterThan(15_000);
      expect(b.netWorth, `seed ${seed}: k3 netWorth`).toBeGreaterThan(15_000);
      // Tillväxten (tier-progression-proxy) spårar: total befolkning i samma härad (× 0.4–2.5).
      expect(b.pop / a.pop, `seed ${seed}: pop k3/k1 = ${(b.pop / a.pop).toFixed(2)}`).toBeGreaterThan(0.4);
      expect(b.pop / a.pop, `seed ${seed}: pop k3/k1 = ${(b.pop / a.pop).toFixed(2)}`).toBeLessThan(2.5);
    }
  });
});
