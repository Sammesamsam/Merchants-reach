import { describe, it, expect } from "vitest";
import { createEngine } from "../engine";
import { createMapConfig } from "../config";
import {
  findPath,
  resolveMap,
  detourRatio,
  coastFraction,
  landmassComponents,
  islandCorridorStats,
  generateBalancedSeaMap,
  mapSizeForPlayers,
  hexDistance,
} from "../map";
import type { GameMap, Tile, Terrain } from "../map";

/**
 * 0.12 "Sundet" — distansberoende frakt (sträckkostnad) + SE-Asien-arketypen.
 *
 * Hypoteserna görs mätbara:
 *  - H1 (avstånd kostar): en längre väg → högre fraktkostnad + restid → lägre netto.
 *  - vatten billigt PER STEG: en väg över vatten kostar mindre per steg än ren land.
 *  - H2 (sund kan kontrolleras): generatorn levererar ≥1 passage med hög omvägskvot;
 *    en omöjlig tröskel triggar regenerering (bästa försöket).
 *  - H3 (öar förtjänar sin plats): småöar klustrar i sundet, inte uniformt spridda;
 *    öar är grundningsbara.
 *  - kartform: kustandel + landmassefördelning i sina intervall över flera seeds.
 *
 * Alla nya tester kör i DISTANSLÄGE (createMapConfig(..., { distance:true })). Det gamla
 * platta läget (och GreedyBot-vakten 78691) är orört — gatan skyddar 0.4–0.11-siffrorna.
 */

// Terräng-stegkostnader hämtas ur configen så testet följer speldata (tuna ej här).
const FREIGHT = createMapConfig(1, { distance: true }).freight;
const STEP_COST = FREIGHT.terrainStepCost!;
const STEP_TIME = FREIGHT.terrainStepTime!;

/** Bygger en liten handgjord karta ur ASCII: '.'=hav, '#'=slätt, 'F'=skog, 'H'=kulle, 'M'=berg. */
function makeMap(rows: string[]): GameMap {
  const height = rows.length;
  const width = rows[0].length;
  const tiles: Tile[] = [];
  for (let r = 0; r < height; r++) {
    for (let q = 0; q < width; q++) {
      const ch = rows[r][q];
      const terrain: Terrain =
        ch === "." ? "water" : ch === "F" ? "forest" : ch === "H" ? "hills" : ch === "M" ? "mountain" : "plain";
      tiles.push({ terrain, resource: null, richness: 0, elevation: 0, coast: false, river: false, island: false });
    }
  }
  return { width, height, tiles };
}

describe("0.12 — test:distance-matters (avstånd kostar, H1)", () => {
  it("en längre väg ger högre fraktkostnad OCH restid än en kort", () => {
    // Identisk terräng (allt slätt) → bara avståndet skiljer de två "stadsparen".
    const map = makeMap(["############", "############", "############"]);
    const near = findPath(map, 0, 1, 3, 1, STEP_COST, STEP_TIME)!;
    const far = findPath(map, 0, 1, 11, 1, STEP_COST, STEP_TIME)!;
    expect(near).not.toBeNull();
    expect(far).not.toBeNull();
    // Frakt = fixedFee + cost×q; restid = time. Bägge större för det avlägsna paret →
    // för identiskt omland ger det avlägsna paret lägre nettomarginal (frakt dras).
    expect(far.cost).toBeGreaterThan(near.cost);
    expect(far.time).toBeGreaterThan(near.time);
  });
});

describe("0.12 — motorintegration (path-frakt aktiv i distansläge)", () => {
  it("engine.routePath ger sträckkostnad + restid, och längre led kostar mer", () => {
    const cfg = createMapConfig(3, { dynamics: true, distance: true });
    cfg.traders = [{ id: "t", startCash: 5_000_000, startCity: "" }];
    const engine = createEngine(cfg);
    const map = engine.getMap()!;
    const excl = cfg.founding!.exclusionRadius;
    const range = cfg.founding!.rangeRadius;
    const isLand = (x: number, y: number) => {
      const t = map.tiles[y * map.width + x];
      return t.terrain !== "water" && !t.island;
    };
    // Bas: första dugliga landhexen.
    let base: { x: number; y: number } | null = null;
    for (let y = 0; y < map.height && !base; y++) {
      for (let x = 0; x < map.width; x++) if (isLand(x, y)) { base = { x, y }; break; }
    }
    engine.applyAction({ type: "foundCity", ownerId: "t", x: base!.x, y: base!.y });
    // Nära + fjärran mål (giltiga lägen inom räckvidd, utanför ensamrätt).
    let near: { x: number; y: number } | null = null;
    let far: { x: number; y: number } | null = null;
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        if (!isLand(x, y)) continue;
        const d = hexDistance(x, y, base!.x, base!.y);
        if (d > excl && d <= excl + 2 && !near) near = { x, y };
        if (d > excl && d <= range && (!far || d > hexDistance(far.x, far.y, base!.x, base!.y))) far = { x, y };
      }
    }
    expect(near, "ett nära läge").not.toBeNull();
    expect(far, "ett fjärran läge").not.toBeNull();
    engine.applyAction({ type: "foundCity", ownerId: "t", x: near!.x, y: near!.y });
    engine.applyAction({ type: "foundCity", ownerId: "t", x: far!.x, y: far!.y });
    const cities = engine.getState().cities;
    const baseCity = cities.find((c) => c.pos!.x === base!.x && c.pos!.y === base!.y)!;
    const nearCity = cities.find((c) => c.pos!.x === near!.x && c.pos!.y === near!.y)!;
    const farCity = cities.find((c) => c.pos!.x === far!.x && c.pos!.y === far!.y)!;

    const pNear = engine.routePath(baseCity.id, nearCity.id)!;
    const pFar = engine.routePath(baseCity.id, farCity.id)!;
    expect(pNear).not.toBeNull();
    expect(pNear.cost).toBeGreaterThan(0);
    expect(pNear.time).toBeGreaterThan(0);
    // Den fjärran leden har högre sträckkostnad → dyrare frakt (samma modell som H1).
    expect(pFar.cost).toBeGreaterThan(pNear.cost);
  });
});

describe("0.12 — test:water-is-cheaper (vatten billigt per steg)", () => {
  it("en väg över vatten kostar mindre per steg än en likvärdig ren landled", () => {
    // Samma antal steg (9), rak linje. Landvägen är helt slätt; sjövägen går över hav.
    const landMap = makeMap(["##########"]);
    const seaMap = makeMap(["#........#"]);
    const land = findPath(landMap, 0, 0, 9, 0, STEP_COST, STEP_TIME)!;
    const sea = findPath(seaMap, 0, 0, 9, 0, STEP_COST, STEP_TIME)!;
    expect(sea.path.length).toBe(land.path.length); // samma antal steg
    expect(sea.waterSteps).toBeGreaterThan(0); // sjövägen använder faktiskt vatten
    expect(sea.cost).toBeLessThan(land.cost); // billigare TOTALT (per steg)
    // Per steg: sjövägens genomsnittskostnad är strikt lägre.
    expect(sea.cost / (sea.path.length - 1)).toBeLessThan(land.cost / (land.path.length - 1));
  });

  it("billigaste vägen VÄLJER vattnet när det finns ett billigare sjöalternativ", () => {
    // Rad 0: rak landled (slätt). Rad 1: vatten. En väg som får dyka ner i vattnet
    // och upp igen är billigare än att gå rakt över slätten hela vägen.
    const map = makeMap(["#........#", ".........."]);
    const p = findPath(map, 0, 0, 9, 0, STEP_COST, STEP_TIME)!;
    expect(p.waterSteps).toBeGreaterThan(0);
  });
});

describe("0.12 — test:chokepoint-exists (sund kan kontrolleras, H2)", () => {
  const seeds = [1, 2, 3, 7, 42];

  it("genererar ≥1 passage med hög omvägskvot över flera seeds", () => {
    for (const seed of seeds) {
      const cfg = createMapConfig(seed, { dynamics: true, distance: true });
      const map = resolveMap(cfg)!;
      expect(detourRatio(map), `seed ${seed}`).toBeGreaterThanOrEqual(cfg.seaShape!.minDetourRatio);
    }
  });

  it("en omöjlig omvägströskel triggar regenerering (bästa försöket)", () => {
    const cfg = createMapConfig(1, { dynamics: true, distance: true });
    const size = mapSizeForPlayers(cfg.mapSizing!, 1);
    const params = { ...cfg.map!, width: size.width, height: size.height };
    const hostile = generateBalancedSeaMap(
      1,
      params,
      cfg.mapSizing!,
      { ...cfg.seaShape!, minDetourRatio: 999 },
      cfg.founding!.harvestRadius,
      cfg.basePrices,
      1,
      cfg.founding!.exclusionRadius,
    );
    // Tröskeln (orimligt hög) nås aldrig → generatorn regenererade fullt ut och gav bästa.
    expect(hostile.attempts).toBe(cfg.mapSizing!.maxRegenAttempts);
    expect(hostile.detourRatio).toBeLessThan(999);
  });
});

describe("0.12 — test:island-chains (öar i kedjor, inte strössel, H3)", () => {
  it("småöar klustrar i sundets korridor, inte uniformt spridda", () => {
    for (const seed of [1, 2, 3]) {
      const map = resolveMap(createMapConfig(seed, { dynamics: true, distance: true }))!;
      const s = islandCorridorStats(map, 6);
      expect(s.islandCount, `seed ${seed}`).toBeGreaterThan(0);
      const clusterShare = s.inCorridor / s.islandCount;
      const uniformBaseline = s.corridorCells / s.totalCells;
      // Klustrat: andelen öar i korridoren är mångfaldigt högre än korridorens yta-andel.
      expect(clusterShare, `seed ${seed}`).toBeGreaterThan(uniformBaseline * 3);
    }
  });
});

describe("0.12 — test:map-shape (kustandel + landmassefördelning)", () => {
  const seeds = [1, 2, 3, 7, 42];

  it("kustandel och antal stora massor ligger i sina intervall över flera seeds", () => {
    for (const seed of seeds) {
      const cfg = createMapConfig(seed, { dynamics: true, distance: true });
      const map = resolveMap(cfg)!;
      const cf = coastFraction(map);
      expect(cf, `seed ${seed} coastFrac`).toBeGreaterThanOrEqual(cfg.seaShape!.coastFractionMin);
      expect(cf, `seed ${seed} coastFrac`).toBeLessThanOrEqual(cfg.seaShape!.coastFractionMax);
      const large = landmassComponents(map).filter((c) => c.length >= cfg.seaShape!.largeLandmassMinCells).length;
      // 2–3 stora massor (Malacka-arketyp), inte en enda klump och inte skärgård.
      expect(large, `seed ${seed} large`).toBeGreaterThanOrEqual(cfg.seaShape!.minLargeLandmasses);
      expect(large, `seed ${seed} large`).toBeLessThanOrEqual(4);
    }
  });
});

describe("0.12 — test:islands-are-foundable (öar är grundningsbara)", () => {
  function distanceCfg(seed: number) {
    const cfg = createMapConfig(seed, { dynamics: true, distance: true });
    cfg.traders = [{ id: "t", startCash: 5_000_000, startCity: "" }];
    return cfg;
  }

  it("grundning på en ö inom räckvidd validerar; en ö utom räckvidd avvisas", () => {
    const cfg = distanceCfg(3);
    const engine = createEngine(cfg);
    const map = engine.getMap()!;
    const range = cfg.founding!.rangeRadius;
    const excl = cfg.founding!.exclusionRadius;

    // Hitta en ö-hex (island=true, land).
    let islandHex: { x: number; y: number } | null = null;
    for (let y = 0; y < map.height && !islandHex; y++) {
      for (let x = 0; x < map.width; x++) {
        const t = map.tiles[y * map.width + x];
        if (t.island && t.terrain !== "water") {
          islandHex = { x, y };
          break;
        }
      }
    }
    expect(islandHex, "en ö ska finnas").not.toBeNull();

    // (a) Grunda fastland inom räckvidd av ön (utanför ensamrätten), grunda sedan ön.
    let mainland: { x: number; y: number } | null = null;
    for (let y = 0; y < map.height && !mainland; y++) {
      for (let x = 0; x < map.width; x++) {
        const t = map.tiles[y * map.width + x];
        if (t.terrain === "water" || t.island) continue;
        const d = hexDistance(x, y, islandHex!.x, islandHex!.y);
        if (d > excl && d <= range) {
          mainland = { x, y };
          break;
        }
      }
    }
    expect(mainland, "ett fastlandsläge nära ön ska finnas").not.toBeNull();

    engine.applyAction({ type: "foundCity", ownerId: "t", x: mainland!.x, y: mainland!.y });
    expect(engine.getState().cities.length).toBe(1);
    engine.applyAction({ type: "foundCity", ownerId: "t", x: islandHex!.x, y: islandHex!.y });
    // Ön grundades (inom path-/hex-räckvidd via sjöhopp) → nu 2 städer.
    expect(engine.getState().cities.length).toBe(2);
  });

  it("en ö utom räckvidd från alla egna städer avvisas (ren no-op)", () => {
    const cfg = distanceCfg(3);
    const engine = createEngine(cfg);
    const map = engine.getMap()!;
    const range = cfg.founding!.rangeRadius;

    let islandHex: { x: number; y: number } | null = null;
    for (let y = 0; y < map.height && !islandHex; y++) {
      for (let x = 0; x < map.width; x++) {
        const t = map.tiles[y * map.width + x];
        if (t.island && t.terrain !== "water") {
          islandHex = { x, y };
          break;
        }
      }
    }
    expect(islandHex).not.toBeNull();

    // Ett fastlandsläge LÅNGT (> rangeRadius) från ön.
    let farMainland: { x: number; y: number } | null = null;
    for (let y = 0; y < map.height && !farMainland; y++) {
      for (let x = 0; x < map.width; x++) {
        const t = map.tiles[y * map.width + x];
        if (t.terrain === "water" || t.island) continue;
        if (hexDistance(x, y, islandHex!.x, islandHex!.y) > range) {
          farMainland = { x, y };
          break;
        }
      }
    }
    expect(farMainland, "ett fjärran fastlandsläge ska finnas").not.toBeNull();

    engine.applyAction({ type: "foundCity", ownerId: "t", x: farMainland!.x, y: farMainland!.y });
    expect(engine.getState().cities.length).toBe(1);
    // Ön ligger utom räckvidd från den enda egna staden → avvisas tyst.
    engine.applyAction({ type: "foundCity", ownerId: "t", x: islandHex!.x, y: islandHex!.y });
    expect(engine.getState().cities.length).toBe(1);
  });
});
