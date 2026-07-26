import { describe, it, expect } from "vitest";
import { createEngine } from "../engine";
import { createMapConfig } from "../config";
import { findPath, landmassComponents, hexDistance } from "../map";
import type { GameMap, Tile, Terrain } from "../map";
import type { SimConfig } from "../types";

/**
 * 0.13 "Hamnar" — sjöhandel kräver hamn; sjö↔land-övergång får BARA ske i en hamn.
 *
 * Samuels beslut: all havshandel måste lägga ut / gå i land i en hamn. Mekaniken är en
 * övergångsregel i 0.12:s pathfinder (findPath med portHexes): ett steg mellan VATTEN och
 * LAND tillåts bara på en hex som bär en hamn. Då faller allt ut:
 *  - H1 (hamnar låser upp sjön): utan hamn tvingas landväg (dyrare); med hamn i båda ändar
 *    öppnas den billiga sjövägen. test:sea-needs-ports.
 *  - Hård ö-grind: en ö utan hamn saknar giltig väg → isolerad. test:island-needs-ports.
 *  - §15-fallback: ett landförbundet par handlar ALLTID (landväg), aldrig blockerat.
 *    test:land-fallback.
 *  - Relä (Samuels modell): en ö når en INLANDShub via en kust-hamn + land — inlandshubben
 *    behöver ingen egen hamn, men kusten (dörren) måste ha en. test:sea-to-land-through-port.
 *  - H2/H3 (kapacitet = throughput, sjö bär mer): hamnstorlek kapar sjö-laststorlek/leverans;
 *    sjö bär mer än land. test:port-capacity-throttles + test:sea-carries-more.
 *  - test:port-tier-gate: kaj fri i village, dock/port kräver Town+, hamn kräver vattenaccess.
 *
 * Gaten (opt `ports`, ortogonal): 0.12:s abstrakta sjö och GreedyBot 78691 orörda.
 */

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

/** Hex-index (radvis axial) för (x, y). */
const hx = (map: GameMap, x: number, y: number): number => y * map.width + x;

// ── Pure findPath: övergångsregeln (rock-solid, deterministisk) ───────────────

describe("0.13 — test:sea-needs-ports (hamnar låser upp sjön, H1)", () => {
  it("utan hamn tvingas landvägen; med hamn i båda ändar öppnas den billiga sjövägen", () => {
    // Rad 0: land, hav×3, land. Rad 1: en ren landomväg. Sjövägen är genast (kortare) men
    // kräver hamn i båda ändar för att korsa hav; annars måste lasten gå landvägen runt.
    const map = makeMap(["#...#", "#####"]);
    const a = hx(map, 0, 0);
    const b = hx(map, 4, 0);

    const noPorts = findPath(map, 0, 0, 4, 0, STEP_COST, STEP_TIME, new Set());
    expect(noPorts, "landvägen finns alltid").not.toBeNull();
    expect(noPorts!.waterSteps, "utan hamn: ingen sjö").toBe(0);

    const withPorts = findPath(map, 0, 0, 4, 0, STEP_COST, STEP_TIME, new Set([a, b]));
    expect(withPorts, "med hamn: väg finns").not.toBeNull();
    expect(withPorts!.waterSteps, "med hamn: sjön används").toBeGreaterThan(0);
    // Hamnen låser upp den BILLIGA vägen (färre/billigare steg över vatten).
    expect(withPorts!.cost, "sjön är billigare efter hamnbygge").toBeLessThan(noPorts!.cost);
  });
});

describe("0.13 — test:island-needs-ports (hård ö-grind)", () => {
  it("en ö utan hamn saknar giltig väg (isolerad); hamn i BÅDA ändar krävs", () => {
    // Ingen landbrygga: bara hav mellan de två landhexarna.
    const map = makeMap(["#...#"]);
    const a = hx(map, 0, 0);
    const b = hx(map, 4, 0);

    expect(findPath(map, 0, 0, 4, 0, STEP_COST, STEP_TIME, new Set()), "utan hamn: isolerad").toBeNull();
    // Bara utläggningshamn (ön) räcker inte — lasten måste kunna GÅ I LAND i en hamn också.
    expect(findPath(map, 0, 0, 4, 0, STEP_COST, STEP_TIME, new Set([a])), "bara en hamn: ingen ilandgång").toBeNull();

    const linked = findPath(map, 0, 0, 4, 0, STEP_COST, STEP_TIME, new Set([a, b]));
    expect(linked, "hamn i båda ändar: kopplad").not.toBeNull();
    expect(linked!.waterSteps).toBeGreaterThan(0);
  });
});

describe("0.13 — test:land-fallback (§15: alternativa rutter finns alltid)", () => {
  it("ett landförbundet par handlar ALLTID (landväg), aldrig blockerat av avsaknad hamn", () => {
    const map = makeMap(["#####"]);
    const p = findPath(map, 0, 0, 4, 0, STEP_COST, STEP_TIME, new Set());
    expect(p, "landvägen är aldrig blockerad").not.toBeNull();
    expect(p!.waterSteps).toBe(0);
  });
});

describe("0.13 — test:sea-to-land-through-port (Samuels relä-modell)", () => {
  it("en ö når en INLANDShub via en kust-hamn + land; inlandshubben behöver ingen egen hamn", () => {
    // x0 = ö-land, x1-2 = hav, x3 = kust-land (dörren), x4 = inlandshub (rör ej havet).
    const map = makeMap(["#..##"]);
    const island = hx(map, 0, 0);
    const coast = hx(map, 3, 0);

    // Bara ö-hamn: ingen ilandgång vid kusten → inlandshubben nås inte.
    expect(findPath(map, 0, 0, 4, 0, STEP_COST, STEP_TIME, new Set([island])), "utan kust-hamn: isolerad").toBeNull();

    // Ö-hamn + kust-hamn (reläet): ön seglar till kusthamnen och går vidare på land till
    // inlandshubben — som SAKNAR hamn. Exakt "hav→land måste ske genom en hamn".
    const relay = findPath(map, 0, 0, 4, 0, STEP_COST, STEP_TIME, new Set([island, coast]));
    expect(relay, "ö-hamn + kust-hamn: kopplad till inlandet").not.toBeNull();
    expect(relay!.waterSteps, "sjöben användes").toBeGreaterThan(0);
  });
});

// ── Motorintegration: hamnekonomin (gatad karta + foundCity/buildPort) ────────

function portCfg(seed: number): SimConfig {
  const cfg = createMapConfig(seed, { dynamics: true, distance: true, ports: true });
  cfg.traders = [{ id: "t", startCash: 50_000_000, startCity: "" }];
  return cfg;
}

/** Första landhex som uppfyller pred (svep radvis). */
function findHex(
  map: GameMap,
  pred: (x: number, y: number, t: Tile) => boolean,
): { x: number; y: number } | null {
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const t = map.tiles[y * map.width + x];
      if (t.terrain === "water") continue;
      if (pred(x, y, t)) return { x, y };
    }
  }
  return null;
}

describe("0.13 — test:port-tier-gate (kaj fri, dock/port Town+, hamn kräver vattenaccess)", () => {
  it("kaj tillåts i en village-kuststad; uppgradering avvisas (village); inlandsstad avvisas", () => {
    const cfg = portCfg(3);
    const engine = createEngine(cfg);
    const map = engine.getMap()!;
    const range = cfg.founding!.rangeRadius;
    const excl = cfg.founding!.exclusionRadius;

    // Kust-huvudstad (village) — får bygga kaj.
    const coast = findHex(map, (_x, _y, t) => t.coast)!;
    expect(coast, "en kusthex ska finnas").not.toBeNull();
    engine.applyAction({ type: "foundCity", ownerId: "t", x: coast.x, y: coast.y });
    const capId = engine.getState().cities[0].id;

    engine.applyAction({ type: "buildPort", cityId: capId, ownerId: "t" });
    expect(engine.portOf(capId), "kaj tillåts i village-kuststad").toBeDefined();
    expect(engine.portOf(capId)!.pendingLevel).toBe(1);
    for (let i = 0; i < cfg.ports!.buildTime; i++) engine.tick();
    expect(engine.portOf(capId)!.level, "kaj klar").toBe(1);

    // Uppgradering till dock kräver Town+ → avvisas i en village (ingen nivåändring).
    engine.applyAction({ type: "upgradePort", cityId: capId, ownerId: "t" });
    expect(engine.portOf(capId)!.pendingLevel, "dock avvisad i village").toBe(1);
    expect(engine.portOf(capId)!.buildTicksRemaining).toBe(0);

    // Ren inlandsstad (ingen kust, ingen flod) inom räckvidd → hamn avvisas.
    const cap = engine.getState().cities.find((c) => c.id === capId)!;
    const inland = findHex(map, (x, y, t) => {
      if (t.coast || t.river) return false;
      const d = hexDistance(x, y, cap.pos!.x, cap.pos!.y);
      return d > excl && d <= range;
    });
    expect(inland, "en inlandshex inom räckvidd ska finnas").not.toBeNull();
    engine.applyAction({ type: "foundCity", ownerId: "t", x: inland!.x, y: inland!.y });
    const inlandCity = engine.getState().cities.find((c) => c.pos!.x === inland!.x && c.pos!.y === inland!.y)!;
    engine.applyAction({ type: "buildPort", cityId: inlandCity.id, ownerId: "t" });
    expect(engine.portOf(inlandCity.id), "inlandsstad utan vattenaccess: hamn avvisad").toBeUndefined();
  });
});

/**
 * Hittar ett kust-par (A på största landmassan, B på en ANNAN landmassa/ö) inom
 * grundningsräckvidd och utom ensamrätt — dvs vatten-separerade. Retur null om seeden
 * saknar ett sådant par (då provar testet nästa seed).
 */
function findIslandPair(
  map: GameMap,
  range: number,
  excl: number,
): { a: { x: number; y: number }; b: { x: number; y: number } } | null {
  const comps = landmassComponents(map);
  if (comps.length < 2) return null;
  const compOf = new Int32Array(map.width * map.height).fill(-1);
  comps.forEach((cells, id) => cells.forEach((i) => (compOf[i] = id)));
  const mainland = 0; // störst först (landmassComponents sorterar)
  const isCoastLand = (i: number) => map.tiles[i].terrain !== "water" && map.tiles[i].coast;
  for (const ai of comps[mainland]) {
    if (!isCoastLand(ai)) continue;
    const ax = ai % map.width;
    const ay = Math.floor(ai / map.width);
    for (let id = 1; id < comps.length; id++) {
      for (const bi of comps[id]) {
        if (!isCoastLand(bi)) continue;
        const bx = bi % map.width;
        const by = Math.floor(bi / map.width);
        const d = hexDistance(ax, ay, bx, by);
        if (d > excl && d <= range) return { a: { x: ax, y: ay }, b: { x: bx, y: by } };
      }
    }
  }
  return null;
}

describe("0.13 — test:island-needs-ports (motorintegration: ö-submarknad ↔ hub)", () => {
  it("en ö-submarknad utan hamn är isolerad från sin hub; hamn i båda ändar kopplar den", () => {
    // Sök en seed med ett vatten-separerat kust-par inom räckvidd.
    let cfg!: SimConfig;
    let engine!: ReturnType<typeof createEngine>;
    let pair!: ReturnType<typeof findIslandPair>;
    for (const seed of [3, 1, 2, 7, 5, 11, 42]) {
      cfg = portCfg(seed);
      engine = createEngine(cfg);
      pair = findIslandPair(engine.getMap()!, cfg.founding!.rangeRadius, cfg.founding!.exclusionRadius);
      if (pair) break;
    }
    expect(pair, "ett vatten-separerat kust-par ska finnas för någon seed").not.toBeNull();

    engine.applyAction({ type: "foundCity", ownerId: "t", x: pair!.a.x, y: pair!.a.y });
    engine.applyAction({ type: "foundCity", ownerId: "t", x: pair!.b.x, y: pair!.b.y });
    const cities = engine.getState().cities;
    const hub = cities.find((c) => c.pos!.x === pair!.a.x && c.pos!.y === pair!.a.y)!;
    const sub = cities.find((c) => c.pos!.x === pair!.b.x && c.pos!.y === pair!.b.y)!;

    // Utan hamn: ingen giltig väg mellan olika landmassor → ön isolerad från sin hub.
    expect(engine.routePath(sub.id, hub.id), "isolerad utan hamn").toBeNull();

    engine.applyAction({ type: "buildPort", cityId: hub.id, ownerId: "t" });
    engine.applyAction({ type: "buildPort", cityId: sub.id, ownerId: "t" });
    for (let i = 0; i < cfg.ports!.buildTime; i++) engine.tick();

    // Med hamn i båda ändar öppnas sjövägen → ön kopplas till sin hub.
    const linked = engine.routePath(sub.id, hub.id);
    expect(linked, "kopplad efter hamnbygge").not.toBeNull();
    expect(linked!.waterSteps, "länken går över hav").toBeGreaterThan(0);
  });
});

describe("0.13 — test:sea-carries-more + test:port-capacity-throttles (H3/H2)", () => {
  it("en kaj bär mer per resa än land; större hamnkonfig ger högre throughput", () => {
    const cfg = portCfg(3);
    const engine = createEngine(cfg);
    const map = engine.getMap()!;
    const range = cfg.founding!.rangeRadius;
    const excl = cfg.founding!.exclusionRadius;

    // Två kuststäder inom räckvidd (behöver inte vara sjö-separerade för kapacitetsvärdet).
    const a = findHex(map, (_x, _y, t) => t.coast)!;
    engine.applyAction({ type: "foundCity", ownerId: "t", x: a.x, y: a.y });
    const b = findHex(map, (x, y, t) => {
      if (!t.coast) return false;
      const d = hexDistance(x, y, a.x, a.y);
      return d > excl && d <= range;
    });
    expect(b, "en andra kusthex inom räckvidd").not.toBeNull();
    engine.applyAction({ type: "foundCity", ownerId: "t", x: b!.x, y: b!.y });
    const cities = engine.getState().cities;
    const idA = cities.find((c) => c.pos!.x === a.x && c.pos!.y === a.y)!.id;

    engine.applyAction({ type: "buildPort", cityId: idA, ownerId: "t" });
    for (let i = 0; i < cfg.ports!.buildTime; i++) engine.tick();
    expect(engine.portOf(idA)!.level).toBe(1);

    // H3: kajens sjö-laststorlek (80) är större än landleveransens (deliveryVolume 40).
    const wharfCap = engine.portCapacityOf(idA);
    expect(wharfCap, "kaj-kapacitet = capacityByLevel[0]").toBe(cfg.ports!.capacityByLevel[0]);
    expect(wharfCap, "sjö bär mer per resa än land").toBeGreaterThan(cfg.routing.deliveryVolume);

    // H2: en STÖRRE hamnkonfig ger högre throughput (kapaciteten stryper/öppnar sjön).
    const cfg2 = portCfg(3);
    cfg2.ports!.capacityByLevel = [200, 400, 800];
    const engine2 = createEngine(cfg2);
    engine2.applyAction({ type: "foundCity", ownerId: "t", x: a.x, y: a.y });
    engine2.applyAction({ type: "buildPort", cityId: engine2.getState().cities[0].id, ownerId: "t" });
    for (let i = 0; i < cfg2.ports!.buildTime; i++) engine2.tick();
    const bigCap = engine2.portCapacityOf(engine2.getState().cities[0].id);
    expect(bigCap, "större hamnkonfig → högre kapacitet").toBeGreaterThan(wharfCap);
  });
});

describe("0.13 — determinism & gate (GreedyBot-vakten orörd)", () => {
  it("hamnmekaniken är inert utan opt ports (0.12:s abstrakta sjö bevarad)", () => {
    // Utan ports-opt saknar configen portsRequired + config.ports → buildPort är no-op och
    // pathfindern grindar inte sjön (0.12-beteende). Bevisar gaten.
    const cfg = createMapConfig(3, { dynamics: true, distance: true }); // INGEN ports
    cfg.traders = [{ id: "t", startCash: 50_000_000, startCity: "" }];
    const engine = createEngine(cfg);
    const map = engine.getMap()!;
    const coast = findHex(map, (_x, _y, t) => t.coast)!;
    engine.applyAction({ type: "foundCity", ownerId: "t", x: coast.x, y: coast.y });
    const capId = engine.getState().cities[0].id;
    engine.applyAction({ type: "buildPort", cityId: capId, ownerId: "t" });
    expect(engine.portOf(capId), "buildPort inert utan ports-gate").toBeUndefined();
  });
});
