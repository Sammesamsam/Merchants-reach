import { describe, it, expect } from "vitest";
import { createEngine } from "../engine";
import { createMapConfig } from "../config";
import { hexDistance, resolveMap } from "../map";
import type { GameMap, Resource, Tile } from "../map";
import type { BuildingKind, SimConfig } from "../types";

/**
 * 0.16 "Kolonierna" — städer som byggda strukturer (gate `colony`).
 *
 * En stad föds TOM; spelaren placerar typade byggnader som extraherar råvara ur noder,
 * förädlar den, och (senare) försörjer befolkningen. Produktionen härleds VARJE tick ur
 * placerade byggnader (§9). Testerna körs gatat ({colony}) och kalibreras vid k=1
 * (deterministiskt); k-förankringen bevisar att en åder ger samma total vid k=1 och k=3.
 *
 * Kartorna är handgjorda (resurser på kända hexar) och injiceras via createEngine(cfg, map)
 * — samma disciplin som sundet/hamnar-sviternas pure-findPath-tester, men colony-extraktion
 * är motorintegrerad så vi kör en riktig engine mot en kontrollerad karta.
 */

const OWNER = "me";

/** En blank plain-karta (inga resurser) med given upplösning. */
function blankMap(width: number, height: number, resolution = 1): GameMap {
  const tiles: Tile[] = [];
  for (let i = 0; i < width * height; i++) {
    tiles.push({ terrain: "plain", resource: null, richness: 0, elevation: 0.5, coast: false, river: false, island: false });
  }
  return { width, height, tiles, resolution };
}

/** Sätter en resursnod (med richness) på alla hexar inom radie R kring (cx, cy). */
function fillResource(map: GameMap, cx: number, cy: number, R: number, resource: Resource, richness = 1): void {
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (hexDistance(cx, cy, x, y) > R) continue;
      const t = map.tiles[y * map.width + x];
      t.resource = resource;
      t.richness = richness;
    }
  }
}

/** Colony-config: rena hubbar (ingen auto-submarknad), inget produktionsbrus. */
function colonyBase(seed = 1, opts: { resolution?: number } = {}): SimConfig {
  const c = createMapConfig(seed, { dynamics: true, colony: true, resolution: opts.resolution });
  delete c.submarket; // rena hubbar → explicita rutter, ingen auto-submarknad
  c.productionNoise = 0;
  c.traders = [{ id: OWNER, startCash: 1_000_000, startCity: "" }];
  return c;
}

/** Grundar en stad och returnerar dess id. */
function found(engine: ReturnType<typeof createEngine>, x: number, y: number): string {
  engine.applyAction({ type: "foundCity", ownerId: OWNER, x, y });
  const st = engine.getState();
  return st.cities[st.cities.length - 1].id;
}

/** Placerar en colony-byggnad och returnerar dess id. */
function build(engine: ReturnType<typeof createEngine>, cityId: string, kind: BuildingKind, x: number, y: number): string {
  engine.applyAction({ type: "buildColonyBuilding", cityId, ownerId: OWNER, kind, x, y });
  const st = engine.getState();
  return st.colonyBuildings[st.colonyBuildings.length - 1].id;
}

/** Kör N tickar. */
function run(engine: ReturnType<typeof createEngine>, n: number): void {
  for (let i = 0; i < n; i++) engine.tick();
}

const BUILD_TIME = 21; // buildTime 20 + 1 för att nivån ska träda i kraft

describe("0.16 — test:colony-starts-empty (staden föds tom, auto-omland AV)", () => {
  it("en grundad colony-stad producerar INGEN omlandsråvara (bara basmat) — till skillnad mot 0.15", () => {
    const map = blankMap(24, 24);
    fillResource(map, 10, 10, 3, "timber"); // rik timmerådra runt stadstomten

    // Colony-läge: staden föds tom → timmer produceras INTE automatiskt (bara byggnader ger det).
    const colEngine = createEngine(colonyBase(1), map);
    const colCity = found(colEngine, 10, 10);
    const timberStart = colEngine.getState().cities.find((c) => c.id === colCity)!.inventory.timber;
    run(colEngine, 10);
    const colTimber = colEngine.getState().cities.find((c) => c.id === colCity)!.inventory.timber;
    // Inget auto-omland → timmer bara sjunker (startlager decayar), inga colony-byggnader.
    expect(colTimber).toBeLessThan(timberStart);
    expect(colEngine.getState().colonyBuildings).toHaveLength(0);

    // Kontroll (0.15 auto-omland PÅ): samma tomt, samma ådra → timmer STIGER (auto-produktion).
    const autoCfg = createMapConfig(1, { dynamics: true });
    autoCfg.productionNoise = 0;
    autoCfg.traders = [{ id: OWNER, startCash: 1_000_000, startCity: "" }];
    delete autoCfg.submarket;
    const autoEngine = createEngine(autoCfg, map);
    const autoCity = found(autoEngine, 10, 10);
    const autoStart = autoEngine.getState().cities.find((c) => c.id === autoCity)!.inventory.timber;
    run(autoEngine, 10);
    const autoTimber = autoEngine.getState().cities.find((c) => c.id === autoCity)!.inventory.timber;
    expect(autoTimber).toBeGreaterThan(autoStart);
  });
});

describe("0.16 — test:colony-gate-inert (utan colony = 0.15 bit-identiskt)", () => {
  it("createMapConfig utan {colony} saknar colony-config; kartan är oberörd av gaten", () => {
    const withColony = createMapConfig(3, { dynamics: true, distance: true, ports: true, colony: true });
    const without = createMapConfig(3, { dynamics: true, distance: true, ports: true });
    expect(without.colony).toBeUndefined();
    expect(withColony.colony).toBeDefined();
    // Colony-gaten ändrar INTE kartgenereringen (bara ekonomin/foundCity) → kartorna identiska.
    expect(resolveMap(withColony)!.tiles).toEqual(resolveMap(without)!.tiles);
  });

  it("en engine utan colony-läge har inga colony-byggnader och buildColonyBuilding är no-op", () => {
    const map = blankMap(20, 20);
    fillResource(map, 8, 8, 3, "timber");
    const cfg = createMapConfig(1, { dynamics: true });
    cfg.traders = [{ id: OWNER, startCash: 1_000_000, startCity: "" }];
    const engine = createEngine(cfg, map);
    const city = found(engine, 8, 8);
    engine.applyAction({ type: "buildColonyBuilding", cityId: city, ownerId: OWNER, kind: "woodCutter", x: 8, y: 8 });
    expect(engine.getState().colonyBuildings).toHaveLength(0);
  });
});

describe("0.16 — test:extractor-yields-from-node (H1, KÄRNA)", () => {
  it("woodCutter på timmerådra producerar; samma byggnad utan matchande nod i radien ger 0", () => {
    const map = blankMap(30, 20);
    fillResource(map, 6, 10, 3, "timber"); // ådra vid stad 1
    // Stad 2 långt bort (inom räckvidd 12, utom ensamrätt 5) på KAL mark.
    const engine = createEngine(colonyBase(1), map);
    const cityOnNode = found(engine, 6, 10);
    const cityBare = found(engine, 16, 10);
    const wcOnNode = build(engine, cityOnNode, "woodCutter", 6, 10);
    const wcBare = build(engine, cityBare, "woodCutter", 16, 10);
    run(engine, BUILD_TIME);
    expect(engine.colonyOutputOf(wcOnNode)).toBeGreaterThan(0);
    expect(engine.colonyOutputOf(wcBare)).toBe(0);
  });
});

describe("0.16 — test:upgrade-raises-rate-and-radius (H1)", () => {
  it("uppgradering ökar output OCH täcker minst lika stor radie", () => {
    const map = blankMap(30, 30);
    fillResource(map, 15, 15, 8, "timber"); // stor ådra så radie-ökningen har noder att svälja
    const engine = createEngine(colonyBase(1), map);
    const city = found(engine, 15, 15);
    const wc = build(engine, city, "woodCutter", 15, 15);
    run(engine, BUILD_TIME);
    const out1 = engine.colonyOutputOf(wc);
    const r1 = engine.extractionRadiusOf(wc);

    engine.applyAction({ type: "upgradeColonyBuilding", buildingId: wc, ownerId: OWNER });
    run(engine, BUILD_TIME);
    const out2 = engine.colonyOutputOf(wc);
    const r2 = engine.extractionRadiusOf(wc);

    expect(out2).toBeGreaterThan(out1);
    expect(r2).toBeGreaterThanOrEqual(r1);
    expect(r2).toBeGreaterThan(r1); // ρ0=2, radiusFactor 1→1.5 ⇒ R 2→3 vid k=1
  });
});

describe("0.16 — test:extraction-k-anchored (H2, k=1 = referens exakt)", () => {
  it("full ådra inom radien → S × yield exakt; richness lyfter varje hex", () => {
    // ρ0=2, nivå 1 → R=2 → A(2)=19 celler. Timmer yield=4.
    const map = blankMap(24, 24);
    fillResource(map, 10, 10, 2, "timber", 1); // 19 celler richness 1
    const engine = createEngine(colonyBase(1), map);
    const city = found(engine, 10, 10);
    const wc = build(engine, city, "woodCutter", 10, 10);
    run(engine, BUILD_TIME);
    // S = 19 × 4 × 1 = 76; rate(1)=1, norm(k=1)=1 → 76.
    expect(engine.colonyOutputOf(wc)).toBeCloseTo(76, 6);

    // Richness: höj centercellen till 2 → +4. S = 18×4 + 1×8 = 80.
    const map2 = blankMap(24, 24);
    fillResource(map2, 10, 10, 2, "timber", 1);
    map2.tiles[10 * 24 + 10].richness = 2;
    const e2 = createEngine(colonyBase(1), map2);
    const c2 = found(e2, 10, 10);
    const wc2 = build(e2, c2, "woodCutter", 10, 10);
    run(e2, BUILD_TIME);
    expect(e2.colonyOutputOf(wc2)).toBeCloseTo(80, 6);
  });
});

describe("0.16 — test:multi-hex-node-area-invariant (H2)", () => {
  it("en åder av given YTA ger samma total-extraktion vid k=1 och k=3", () => {
    // k=1: hela kartan timmer, richness 1. Extraktor nivå 1 → R=2 → out = 76.
    const m1 = blankMap(25, 25, 1);
    fillResource(m1, 10, 10, 40, "timber", 1);
    const e1 = createEngine(colonyBase(1), m1);
    const c1 = found(e1, 10, 10);
    const w1 = build(e1, c1, "woodCutter", 10, 10);
    run(e1, BUILD_TIME);
    const out1 = e1.colonyOutputOf(w1);

    // k=3: allt ×3 (koordinater, radie). config.extractionRadius = 6, R=6, R/k=2 → norm=A(2)/A(6).
    const m3 = blankMap(75, 75, 3);
    fillResource(m3, 30, 30, 120, "timber", 1);
    const e3 = createEngine(colonyBase(1, { resolution: 3 }), m3);
    const c3 = found(e3, 30, 30);
    const w3 = build(e3, c3, "woodCutter", 30, 30);
    run(e3, BUILD_TIME);
    const out3 = e3.colonyOutputOf(w3);

    expect(out3).toBeCloseTo(out1, 6); // area-förankrad: samma verkliga yta = samma total
  });
});

describe("0.16 — test:soft-labor-cap (H3, mjukt tak)", () => {
  it("överbyggd stad → laborFactor < 1 (output stryps), ingen hård blockering", () => {
    const map = blankMap(30, 30);
    fillResource(map, 15, 15, 8, "timber", 2); // rik, stor ådra
    const engine = createEngine(colonyBase(1), map);
    const city = found(engine, 15, 15);
    // Tre extraktorer inom byggbar radie (village = 3) → långt mer arbetskraftsbehov än pop orkar.
    build(engine, city, "woodCutter", 13, 15);
    build(engine, city, "woodCutter", 15, 15);
    build(engine, city, "woodCutter", 17, 15);
    run(engine, BUILD_TIME + 2);
    // Alla tre byggdes (ingen hård blockering), men arbetskraften räcker inte → factor < 1.
    const builds = engine.getState().colonyBuildings;
    expect(builds).toHaveLength(3);
    expect(builds.every((b) => b.level >= 1)).toBe(true);
    expect(engine.laborFactorOf(city, "timber")).toBeLessThan(1);
  });
});

describe("0.16 — test:food-import-sustains-colony (H4)", () => {
  it("en koloni utan matnod matas via importrutt (låg brist), men svälter utan den", () => {
    // Isolera mat: bara spannmål konsumeras. En avlägsen koloni utan matnod lever på basmat
    // (4 < efterfrågan 8). Med en importrutt hemifrån mötts efterfrågan; utan den svälter den.
    // Mäter FÖRSÖRJNINGEN (brist + kvarvarande matlager) — matlogistiken är själva mekaniken.
    function scenario(withRoute: boolean): { shortage: number; grainInv: number } {
      const map = blankMap(30, 16);
      const cfg = colonyBase(1);
      cfg.consumptionPerCapita = { ...cfg.consumptionPerCapita };
      for (const g of Object.keys(cfg.consumptionPerCapita) as (keyof typeof cfg.consumptionPerCapita)[]) {
        cfg.consumptionPerCapita[g] = g === "grain" ? 0.1 : 0;
      }
      cfg.growth = { ...cfg.growth!, migrationRate: 0 }; // isolera från migration (ren matförsörjning)
      // Förplacerad spannmålsstad H (ej colony — colony rör bara foundCity) som exporterar mat.
      cfg.cities = [
        {
          id: "H",
          name: "H",
          population: 60,
          production: { grain: 40 },
          refineries: [],
          startInventory: { grain: 400 },
          pos: { x: 4, y: 8 },
        },
      ];
      const engine = createEngine(cfg, map);
      // Koloni C långt från H, på KAL mark (ingen matnod) → basmat 4 < efterfrågan 8.
      const C = found(engine, 22, 8);
      if (withRoute) {
        engine.applyAction({ type: "activateRoute", routeId: "r1", ownerId: OWNER, from: "H", to: C, good: "grain" });
      }
      // Kör in, mät sedan snittbristen + slutligt matlager över ett fönster (utjämnar burstig frakt).
      run(engine, 1200);
      let shortSum = 0;
      const window = 300;
      for (let i = 0; i < window; i++) {
        engine.tick();
        shortSum += engine.getState().cities.find((c) => c.id === C)!.shortage.grain;
      }
      const city = engine.getState().cities.find((c) => c.id === C)!;
      return { shortage: shortSum / window, grainInv: city.inventory.grain };
    }

    const withImport = scenario(true);
    const without = scenario(false);
    // Utan import: svälter (bestående brist, tomt matlager).
    expect(without.shortage).toBeGreaterThan(1);
    // Med import: matad — märkbart lägre brist och ett kvarvarande matlager.
    expect(withImport.shortage).toBeLessThan(without.shortage);
    expect(withImport.grainInv).toBeGreaterThan(without.grainInv);
  });
});
