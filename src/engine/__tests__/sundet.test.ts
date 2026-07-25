import { describe, it, expect } from "vitest";
import { createEngine } from "../engine";
import { createMapConfig } from "../config";
import {
  findPath,
  resolveMap,
  detourRatio,
  coastFraction,
  landmassComponents,
  landmassStats,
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

describe("0.12 — test:many-large-islands (stor karta, många stora öar)", () => {
  const seeds = [1, 2, 3, 7, 42];

  it("levererar flera stora öar på en väsentligt större karta över flera seeds", () => {
    for (const seed of seeds) {
      const cfg = createMapConfig(seed, { dynamics: true, distance: true });
      const map = resolveMap(cfg)!;
      // Väsentligt större karta än 0.11 (2400) — arkipelag med gott om rum.
      expect(map.width * map.height, `seed ${seed} area`).toBeGreaterThan(6000);
      const large = landmassStats(map).filter((s) => s.size >= cfg.seaShape!.largeLandmassMinCells);
      // Flera STORA öar (inte en enda kontinent, inte bara strössel).
      expect(large.length, `seed ${seed} large islands`).toBeGreaterThanOrEqual(cfg.seaShape!.minLargeLandmasses);
      // Många landmassor totalt (arkipelag).
      expect(landmassComponents(map).length, `seed ${seed} masses`).toBeGreaterThanOrEqual(6);
    }
  });
});

describe("0.12 — test:natural-shapes (öar har naturliga, ej cirkulära former)", () => {
  const seeds = [1, 2, 3, 7, 42];

  it("de stora öarna har oregelbundna (icke-cirkulära) kustlinjer över flera seeds", () => {
    for (const seed of seeds) {
      const cfg = createMapConfig(seed, { dynamics: true, distance: true });
      const map = resolveMap(cfg)!;
      const large = landmassStats(map).filter((s) => s.size >= cfg.seaShape!.largeLandmassMinCells);
      expect(large.length, `seed ${seed}`).toBeGreaterThan(0);
      const meanRoughness = large.reduce((a, s) => a + s.roughness, 0) / large.length;
      // Roughness = omkrets/√yta. En perfekt cirkel ≈ 3.5; organiska öar klart högre.
      // Tröskeln (config) bevisar att formerna INTE är cirklar utan naturligt flikiga.
      expect(meanRoughness, `seed ${seed} roughness`).toBeGreaterThanOrEqual(cfg.seaShape!.minLargeIslandRoughness);
    }
  });
});

describe("0.12 — test:map-shape (kustandel + landmassefördelning)", () => {
  const seeds = [1, 2, 3, 7, 42];

  it("kustandel och antal stora öar ligger i sina intervall över flera seeds", () => {
    for (const seed of seeds) {
      const cfg = createMapConfig(seed, { dynamics: true, distance: true });
      const map = resolveMap(cfg)!;
      const cf = coastFraction(map);
      expect(cf, `seed ${seed} coastFrac`).toBeGreaterThanOrEqual(cfg.seaShape!.coastFractionMin);
      expect(cf, `seed ${seed} coastFrac`).toBeLessThanOrEqual(cfg.seaShape!.coastFractionMax);
      const large = landmassComponents(map).filter((c) => c.length >= cfg.seaShape!.largeLandmassMinCells).length;
      // Arkipelag: flera stora öar (undre gräns från config); ingen övre klump-gräns.
      expect(large, `seed ${seed} large`).toBeGreaterThanOrEqual(cfg.seaShape!.minLargeLandmasses);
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

    // (a) Grunda ett läge inom räckvidd av ön (utanför ensamrätten), grunda sedan ön.
    // Basläget kan vara valfritt land (fastland ELLER annan ö) — poängen är att ön
    // därefter validerar som grundningsbar inom räckvidd.
    let nearLand: { x: number; y: number } | null = null;
    for (let y = 0; y < map.height && !nearLand; y++) {
      for (let x = 0; x < map.width; x++) {
        const t = map.tiles[y * map.width + x];
        if (t.terrain === "water") continue;
        if (x === islandHex!.x && y === islandHex!.y) continue;
        const d = hexDistance(x, y, islandHex!.x, islandHex!.y);
        if (d > excl && d <= range) {
          nearLand = { x, y };
          break;
        }
      }
    }
    expect(nearLand, "ett landläge nära ön ska finnas").not.toBeNull();

    engine.applyAction({ type: "foundCity", ownerId: "t", x: nearLand!.x, y: nearLand!.y });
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

    // Ett landläge LÅNGT (> rangeRadius) från ön.
    let farLand: { x: number; y: number } | null = null;
    for (let y = 0; y < map.height && !farLand; y++) {
      for (let x = 0; x < map.width; x++) {
        const t = map.tiles[y * map.width + x];
        if (t.terrain === "water") continue;
        if (hexDistance(x, y, islandHex!.x, islandHex!.y) > range) {
          farLand = { x, y };
          break;
        }
      }
    }
    expect(farLand, "ett fjärran landläge ska finnas").not.toBeNull();

    engine.applyAction({ type: "foundCity", ownerId: "t", x: farLand!.x, y: farLand!.y });
    expect(engine.getState().cities.length).toBe(1);
    // Ön ligger utom räckvidd från den enda egna staden → avvisas tyst.
    engine.applyAction({ type: "foundCity", ownerId: "t", x: islandHex!.x, y: islandHex!.y });
    expect(engine.getState().cities.length).toBe(1);
  });
});
