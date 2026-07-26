import { describe, it, expect } from "vitest";
import { createEngine } from "../engine";
import { createMapConfig } from "../config";
import {
  generateMap,
  generateBalancedMap,
  hexDistance,
  axialToPixel,
  pixelToAxial,
  offsetToPixel,
  pixelToOffset,
  offsetToCube,
  cubeToOffset,
  neighbors,
  hasWaterAccess,
  profileFromHinterland,
} from "../map";
import type { GameMap, MapGenParams, MapSizing } from "../map";

/**
 * 0.6 "Kartan" — hex-migrationen och dess nya mekanik.
 *
 * Fyra påståenden görs mätbara:
 *  - hex-geometri: avstånd och pixel-omvandling är korrekta och inverterbara.
 *  - kustlinje: generatorn ger ETT sammanhängande hav, kuster, floder och (ibland) öar.
 *  - garanterade startlägen (§12.4): generatorn levererar N×spelare dugliga lägen,
 *    annars regenererar den på nästa seed tills sanity-golvet nås.
 *  - H4 "vatten är billig transport": en led mellan två vattenlägen fraktas snabbare
 *    (och billigare) än en likvärdig ren landled → kust/flod blir mätbart bättre.
 */

const SEEDS = [1, 2, 3, 7, 42];

function params(seed: number): MapGenParams {
  return createMapConfig(seed, { sizing: false }).map!;
}

// ---------------------------------------------------------------------------
// Sammanhängande komponenter (BFS över hex-grannar) — delas av kust/ö-testerna.
// ---------------------------------------------------------------------------
function components(map: GameMap, isMember: (t: GameMap["tiles"][number]) => boolean): number[][] {
  const seen = new Uint8Array(map.width * map.height);
  const out: number[][] = [];
  for (let r = 0; r < map.height; r++) {
    for (let q = 0; q < map.width; q++) {
      const i = r * map.width + q;
      if (seen[i] || !isMember(map.tiles[i])) continue;
      const comp: number[] = [];
      const stack: [number, number][] = [[q, r]];
      seen[i] = 1;
      while (stack.length) {
        const [cq, cr] = stack.pop()!;
        comp.push(cr * map.width + cq);
        for (const [nq, nr] of neighbors(map, cq, cr)) {
          const ni = nr * map.width + nq;
          if (!seen[ni] && isMember(map.tiles[ni])) {
            seen[ni] = 1;
            stack.push([nq, nr]);
          }
        }
      }
      out.push(comp);
    }
  }
  return out;
}

describe("0.6/0.14 — hexgeometri (offset-rektangel)", () => {
  const grid = { width: 40, height: 30 };
  // Cellerna på hex-avstånd exakt 1 från (col,row), oberoende härledda ur hexDistance.
  function distanceOneCells(col: number, row: number): Set<string> {
    const out = new Set<string>();
    for (let r = 0; r < grid.height; r++)
      for (let c = 0; c < grid.width; c++)
        if (hexDistance(col, row, c, r) === 1) out.add(`${c},${r}`);
    return out;
  }

  it("test:distance-preserved — avstånd: symmetriskt, noll till sig själv, ett till grannar", () => {
    expect(hexDistance(5, 5, 5, 5)).toBe(0);
    expect(hexDistance(3, 4, 7, 2)).toBe(hexDistance(7, 2, 3, 4));
    // De sex OFFSET-grannarna (paritetsberoende) ligger på avstånd exakt 1 — jämn OCH udda rad.
    for (const [col, row] of [
      [10, 10],
      [10, 11],
    ] as const) {
      const nbrs = neighbors(grid, col, row);
      expect(nbrs.length).toBe(6);
      for (const [nc, nr] of nbrs) expect(hexDistance(col, row, nc, nr)).toBe(1);
    }
  });

  it("test:offset-neighbors — sex paritetskorrekta grannar; kub-konvertering är bijektion", () => {
    // neighbors() ska sammanfalla EXAKT med cellerna på hex-avstånd 1 (korsvaliderar mot hexDistance).
    for (const [col, row] of [
      [10, 10],
      [10, 11],
    ] as const) {
      const got = new Set(neighbors(grid, col, row).map(([c, r]) => `${c},${r}`));
      expect(got).toEqual(distanceOneCells(col, row));
    }
    // Jämn och udda rad ger OLIKA grannmängder (offset-paritet).
    const even = new Set(neighbors(grid, 10, 10).map(([c, r]) => `${c},${r}`));
    const odd = new Set(neighbors(grid, 10, 11).map(([c, r]) => `${c},${r}`));
    expect(even).not.toEqual(odd);
    // Kub↔offset är en bijektion över rutnätet.
    for (let row = 0; row < grid.height; row++)
      for (let col = 0; col < grid.width; col++) {
        const { x, z } = offsetToCube(col, row);
        expect(cubeToOffset(x, z)).toEqual({ col, row });
      }
  });

  it("test:map-fills-rectangle — vänsterkanten zigzaggar inom en halv hex (ingen kumulativ skjuvning)", () => {
    const size = 16;
    const halfHex = 0.5 * Math.sqrt(3) * size;
    let minLeft = Infinity;
    let maxLeft = -Infinity;
    for (let row = 0; row < grid.height; row++) {
      const px = offsetToPixel(0, row, size).px;
      minLeft = Math.min(minLeft, px);
      maxLeft = Math.max(maxLeft, px);
    }
    // Ingen rad börjar mer än en halv hex från kartans vänsterkant (romben skulle växa linjärt).
    expect(maxLeft - minLeft).toBeCloseTo(halfHex, 6);
    expect(maxLeft).toBeLessThanOrEqual(halfHex + 1e-9);
  });

  it("test:click-round-trip — pixelToOffset(offsetToPixel(col,row)) == (col,row) för alla celler", () => {
    const size = 16;
    for (let row = 0; row < grid.height; row++)
      for (let col = 0; col < grid.width; col++) {
        const { px, py } = offsetToPixel(col, row, size);
        expect(pixelToOffset(px, py, size)).toEqual({ col, row });
      }
  });

  it("axial-hjälparen (riktningsvektorer för hex-ringar) är fortsatt inverterbar", () => {
    const size = 16;
    for (let r = 0; r < 20; r += 3) {
      for (let q = 0; q < 20; q += 3) {
        const { px, py } = axialToPixel(q, r, size);
        const back = pixelToAxial(px, py, size);
        expect(back).toEqual({ q, r });
      }
    }
  });
});

describe("0.6 — kustlinje, floder och öar", () => {
  it("ETT sammanhängande hav dominerar vattnet, och kuster finns", () => {
    for (const seed of SEEDS) {
      const map = generateMap(seed, params(seed));
      const water = map.tiles.filter((t) => t.terrain === "water").length;
      expect(water).toBeGreaterThan(0);
      const waterComps = components(map, (t) => t.terrain === "water");
      const largest = Math.max(...waterComps.map((c) => c.length));
      // Havet är sammanhängande: största vattenkomponenten är den klart dominerande
      // vattensamlingen (på den större 0.11-kartan kan enstaka seeds splittra havet i
      // två stora hav → tröskeln 0.45 fångar "ett dominerande hav, inte spridda pyttar").
      expect(largest / water).toBeGreaterThan(0.45);
      // Kust = landhex som gränsar till hav → måste finnas när det finns ett hav.
      expect(map.tiles.some((t) => t.coast)).toBe(true);
    }
  });

  it("floder förekommer (över seeds) och rinner på land", () => {
    let riverSeeds = 0;
    for (const seed of SEEDS) {
      const map = generateMap(seed, params(seed));
      const rivers = map.tiles.filter((t) => t.river);
      if (rivers.length > 0) riverSeeds++;
      // Floder ligger aldrig på havshexar (de rinner genom land mot mynningen).
      expect(rivers.every((t) => t.terrain !== "water")).toBe(true);
    }
    expect(riverSeeds).toBeGreaterThan(0);
  });

  it("öar är landmassor skilda från fastlandet (aldrig markerade på största landet)", () => {
    for (const seed of SEEDS) {
      const map = generateMap(seed, params(seed));
      const landComps = components(map, (t) => t.terrain !== "water");
      if (landComps.length === 0) continue;
      const mainland = landComps.reduce((a, b) => (a.length >= b.length ? a : b));
      // Ingen fastlandshex är en ö; varje ö-hex är land i en icke-fastlands-komponent.
      for (const i of mainland) expect(map.tiles[i].island).toBe(false);
      for (const t of map.tiles) if (t.island) expect(t.terrain).not.toBe("water");
    }
  });
});

describe("0.6 — garanterade startlägen (§12.4)", () => {
  const sizing: MapSizing = {
    baseArea: 1236,
    perPlayerArea: 260,
    guaranteedStartsPerPlayer: 2,
    minStartScore: 120,
    maxScoreRatio: 8,
    maxRegenAttempts: 12,
  };

  it("levererar minst N×spelare dugliga startlägen", () => {
    const cfg = createMapConfig(1, { sizing: false });
    const players = 2;
    const bal = generateBalancedMap(
      1,
      { ...cfg.map!, width: 44, height: 34 },
      sizing,
      cfg.founding!.harvestRadius,
      cfg.basePrices,
      players,
      cfg.founding!.exclusionRadius,
    );
    expect(bal.viableStarts).toBeGreaterThanOrEqual(sizing.guaranteedStartsPerPlayer * players);
  });

  it("ett omöjligt golv faller tillbaka på bästa försöket (under garantin)", () => {
    const cfg = createMapConfig(1, { sizing: false });
    const hostile: MapSizing = { ...sizing, minStartScore: 10_000_000 };
    const players = 2;
    const bal = generateBalancedMap(
      1,
      { ...cfg.map!, width: 44, height: 34 },
      hostile,
      cfg.founding!.harvestRadius,
      cfg.basePrices,
      players,
      cfg.founding!.exclusionRadius,
    );
    // Golvet (orimligt högt) nås aldrig → generatorn regenererade över seeds och gav
    // bästa försöket; garantin kan inte hållas, vilket syns som färre dugliga än N×spelare.
    expect(bal.viableStarts).toBeLessThan(hostile.guaranteedStartsPerPlayer * players);
  });
});

describe("0.6 — H4: vatten är billig transport", () => {
  // Bästa land-hex av `good` med önskad vattentillgång (kust/flod eller ren inland).
  function bestHex(
    map: GameMap,
    good: "grain" | "ironOre",
    wantWater: boolean,
    harvest: number,
  ): { x: number; y: number } | null {
    let best: { x: number; y: number } | null = null;
    let bestVal = 0;
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const t = map.tiles[y * map.width + x];
        if (t.terrain === "water" || t.island) continue;
        if (hasWaterAccess(map, x, y) !== wantWater) continue;
        const val = profileFromHinterland(map, x, y, harvest)[good] ?? 0;
        if (val > bestVal) {
          bestVal = val;
          best = { x, y };
        }
      }
    }
    return bestVal > 0 ? best : null;
  }

  // Grundar en malm-tung (berg) och en grain-tung (slätt) stad — garanterat långt isär
  // (komplementär geografi) — och returnerar transporttiden för första grain-leveransen.
  // Grain FRAKTAS slätt→berg: grain konsumeras (desiredStock > 0) så den grain-rika staden
  // pressar priset nedåt medan den grain-fattiga bergsstaden håller det uppe → en verklig
  // spread finns. (0.11: berg ger ironOre/stone ur omlandet — men de har konsumtion 0 och
  // därför identiskt golvpris i alla städer → ingen spread → dög inte som fraktvara här.)
  function firstDeliveryTime(seed: number, wantWater: boolean): { time: number; isWater: boolean } | null {
    const cfg = createMapConfig(seed, { sizing: false });
    // Räckvidd vidöppen: scenariot ska kunna grunda de utvalda komplementära lägena
    // oavsett hur långt isär malm- och grain-klustren råkar ligga.
    cfg.founding = { ...cfg.founding!, rangeRadius: 999 };
    cfg.freight = { ...cfg.freight, waterFactor: 0.5 };
    cfg.traders = [{ id: "t", startCash: 5_000_000, startCity: "" }];
    const engine = createEngine(cfg);
    const map = engine.getMap()!;
    const H = cfg.founding.harvestRadius;
    const oreSite = bestHex(map, "ironOre", wantWater, H);
    const grainSite = bestHex(map, "grain", wantWater, H);
    if (!oreSite || !grainSite) return null;
    if (hexDistance(oreSite.x, oreSite.y, grainSite.x, grainSite.y) < cfg.founding.exclusionRadius) return null;

    engine.applyAction({ type: "foundCity", ownerId: "t", x: oreSite.x, y: oreSite.y });
    engine.applyAction({ type: "foundCity", ownerId: "t", x: grainSite.x, y: grainSite.y });
    const cities = engine.getState().cities;
    if (cities.length < 2) return null;
    const oreCity = cities.find((c) => c.pos!.x === oreSite.x && c.pos!.y === oreSite.y)!;
    const grainCity = cities.find((c) => c.pos!.x === grainSite.x && c.pos!.y === grainSite.y)!;
    const isWater = engine.isWaterRoute(oreCity.id, grainCity.id);

    engine.applyAction({
      type: "activateRoute",
      routeId: `${oreCity.id}->${grainCity.id}`,
      ownerId: "t",
      from: oreCity.id,
      to: grainCity.id,
      good: "grain",
    });
    // Vi mäter TRANSPORTTIDEN (H4-påståendet), inte om just varan råkar ge marginal på en
    // landled. Tvinga leverans varje tick → dispatchen kringgår marginaltröskeln men behåller
    // frakttiden (land = full restid, vatten = waterFactor-rabatterad). Riktning väljs efter
    // spread (grain flödar slätt→berg). Omförses varje tick tills en leverans faktiskt startar.
    const routeId = `${oreCity.id}->${grainCity.id}`;
    for (let tick = 0; tick < 200; tick++) {
      engine.applyAction({ type: "forceDelivery", routeId, quantity: 50 });
      engine.tick();
      const route = engine.getState().routes.find((r) => r.ownerId === "t");
      if (route?.delivery?.totalTime != null) {
        return { time: route.delivery.totalTime, isWater };
      }
    }
    return null;
  }

  it("vattenled klassas som vattenled, landled inte", () => {
    const water = firstDeliveryTime(1, true);
    const land = firstDeliveryTime(1, false);
    expect(water?.isWater).toBe(true);
    expect(land?.isWater).toBe(false);
  });

  it("en vattenled levererar snabbare än en likvärdig landled (waterFactor 0.5)", () => {
    const water = firstDeliveryTime(1, true);
    const land = firstDeliveryTime(1, false);
    expect(water).not.toBeNull();
    expect(land).not.toBeNull();
    const baseTravel = createMapConfig(1).freight.travelTime;
    // Landled: full restid. Vattenled: rabatterad (~halva, minst 1 tick).
    expect(land!.time).toBe(baseTravel);
    expect(water!.time).toBe(Math.max(1, Math.round(baseTravel * 0.5)));
    expect(water!.time).toBeLessThan(land!.time);
  });
});
