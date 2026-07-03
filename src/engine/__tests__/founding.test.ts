import { describe, it, expect } from "vitest";
import { createEngine } from "../engine";
import { createMapConfig } from "../config";
import { tileDistance } from "../map";
import type { GameMap } from "../map";

/**
 * test:founding-rules (0.4) — reglerna för stadsgrundande enforceas deterministiskt.
 *
 * Grundande kräver: råd med kostnaden, ruta på land (ej vatten), ensamrätts-radie
 * (ingen ny stad för nära någon existerande) och räckvidd (inom rangeRadius från en
 * EGEN stad; första staden fri). Ogiltiga placeringar är RENA no-ops — ingen kassa
 * dras, ingen stad skapas. Det är kärnkontraktet: felklick straffas inte.
 */

const OWNER = "founder";

function makeConfig(seed: number) {
  const config = createMapConfig(seed);
  config.traders = [{ id: OWNER, startCash: 100_000, startCity: "" }];
  return config;
}

/** Hittar en icke-vatten-ruta nära (cx, cy) via spiralsök. */
function findLand(map: GameMap, cx: number, cy: number): { x: number; y: number } {
  for (let r = 0; r < Math.max(map.width, map.height); r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= map.width || y >= map.height) continue;
        if (map.tiles[y * map.width + x].terrain !== "water") return { x, y };
      }
    }
  }
  throw new Error("ingen landruta hittades");
}

describe("0.4 — test:founding-rules (räckvidd/ensamrätt/kostnad)", () => {
  it("första staden grundas fritt (kostnad dras, stad skapas)", () => {
    const config = makeConfig(1);
    const engine = createEngine(config);
    const map = engine.getMap()!;
    const spot = findLand(map, 20, 15);
    const cashBefore = engine.getState().traders[0].cash;
    engine.applyAction({ type: "foundCity", ownerId: OWNER, x: spot.x, y: spot.y });
    const s = engine.getState();
    expect(s.cities).toHaveLength(1);
    expect(s.cities[0].pos).toEqual({ x: spot.x, y: spot.y });
    expect(s.traders[0].cash).toBe(cashBefore - config.founding!.cost);
  });

  it("vattenruta avvisas utan sidoeffekt", () => {
    const config = makeConfig(1);
    const engine = createEngine(config);
    const map = engine.getMap()!;
    // Hitta en vattenruta.
    let water: { x: number; y: number } | null = null;
    for (let i = 0; i < map.tiles.length && !water; i++) {
      if (map.tiles[i].terrain === "water") water = { x: i % map.width, y: Math.floor(i / map.width) };
    }
    if (!water) return; // om kartan saknar vatten (osannolikt) — hoppa
    const cashBefore = engine.getState().traders[0].cash;
    engine.applyAction({ type: "foundCity", ownerId: OWNER, x: water.x, y: water.y });
    const s = engine.getState();
    expect(s.cities).toHaveLength(0);
    expect(s.traders[0].cash).toBe(cashBefore);
  });

  it("otillräcklig kassa avvisas utan sidoeffekt", () => {
    const config = makeConfig(1);
    config.traders = [{ id: OWNER, startCash: 100, startCity: "" }]; // < kostnad 5000
    const engine = createEngine(config);
    const map = engine.getMap()!;
    const spot = findLand(map, 20, 15);
    engine.applyAction({ type: "foundCity", ownerId: OWNER, x: spot.x, y: spot.y });
    const s = engine.getState();
    expect(s.cities).toHaveLength(0);
    expect(s.traders[0].cash).toBe(100);
  });

  it("ensamrätt: stad för nära en existerande avvisas", () => {
    const config = makeConfig(1);
    const engine = createEngine(config);
    const map = engine.getMap()!;
    const first = findLand(map, 20, 15);
    engine.applyAction({ type: "foundCity", ownerId: OWNER, x: first.x, y: first.y });
    // Försök grunda inom ensamrätts-radien (grannruta).
    const near = findLand(map, first.x + 1, first.y);
    expect(tileDistance(first.x, first.y, near.x, near.y)).toBeLessThan(config.founding!.exclusionRadius);
    const cashBefore = engine.getState().traders[0].cash;
    engine.applyAction({ type: "foundCity", ownerId: OWNER, x: near.x, y: near.y });
    const s = engine.getState();
    expect(s.cities).toHaveLength(1); // ingen ny stad
    expect(s.traders[0].cash).toBe(cashBefore);
  });

  it("räckvidd: andra staden utom rangeRadius från egen stad avvisas", () => {
    const config = makeConfig(1);
    const engine = createEngine(config);
    const map = engine.getMap()!;
    const first = findLand(map, 8, 8);
    engine.applyAction({ type: "foundCity", ownerId: OWNER, x: first.x, y: first.y });
    // Långt bort (utom räckvidd men utom ensamrätt).
    const far = findLand(map, map.width - 4, map.height - 4);
    const dist = tileDistance(first.x, first.y, far.x, far.y);
    if (dist <= config.founding!.rangeRadius) return; // kartan för liten — hoppa
    const cashBefore = engine.getState().traders[0].cash;
    engine.applyAction({ type: "foundCity", ownerId: OWNER, x: far.x, y: far.y });
    const s = engine.getState();
    expect(s.cities).toHaveLength(1); // avvisad
    expect(s.traders[0].cash).toBe(cashBefore);
  });

  it("räckvidd: andra staden inom rangeRadius (och utom ensamrätt) grundas", () => {
    const config = makeConfig(1);
    const engine = createEngine(config);
    const map = engine.getMap()!;
    const F = config.founding!;
    const first = findLand(map, 15, 15);
    engine.applyAction({ type: "foundCity", ownerId: OWNER, x: first.x, y: first.y });
    // Ett läge inom räckvidd men utanför ensamrätt: sök en ring.
    let placed = false;
    for (let d = Math.ceil(F.exclusionRadius) + 1; d <= F.rangeRadius && !placed; d++) {
      const cand = findLand(map, Math.min(map.width - 2, first.x + d), first.y);
      const dist = tileDistance(first.x, first.y, cand.x, cand.y);
      if (dist >= F.exclusionRadius && dist <= F.rangeRadius) {
        engine.applyAction({ type: "foundCity", ownerId: OWNER, x: cand.x, y: cand.y });
        placed = true;
      }
    }
    expect(engine.getState().cities.length).toBe(2);
  });

  it("determinism: samma actionsekvens ger identiskt tillstånd", () => {
    const run = () => {
      const config = makeConfig(3);
      const engine = createEngine(config);
      const map = engine.getMap()!;
      const spot = findLand(map, 20, 15);
      engine.applyAction({ type: "foundCity", ownerId: OWNER, x: spot.x, y: spot.y });
      for (let t = 0; t < 50; t++) engine.tick();
      return engine.getState();
    };
    const a = run();
    const b = run();
    expect(a.cities[0].prices).toEqual(b.cities[0].prices);
    expect(a.traders[0].cash).toBe(b.traders[0].cash);
  });
});
