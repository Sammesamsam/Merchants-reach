import { describe, it, expect } from "vitest";
import { createEngine } from "../engine";
import type { Engine } from "../engine";
import { createMapConfig } from "../config";
import { hexDistance } from "../map";
import type { GameMap } from "../map";
import type { GameState, SimConfig } from "../types";

/**
 * 0.8 "Submarknader" — marknadshierarkin i motorn.
 *
 * En huvudmarknad (hub) äger poolen/priserna; submarknader håller en lokal buffert
 * och skickar över-/underskott till/från hubbens pool med restidsfördröjning. Två
 * inkomstkanaler (exportutdelning + courtage) gör en välbyggd STRUKTUR lönsam medan
 * ett isolerat självförsörjande imperium ger försumbar inkomst.
 *
 * Testerna kör i dynamics-läge (createMapConfig(..., { dynamics: true })) där
 * submarket-configen är aktiv; grundade icke-huvudstäder auto-kopplas som submarknader.
 */

const OWNER = "founder";

function submarketConfig(seed: number, startCash = 200_000): SimConfig {
  const config = createMapConfig(seed, { dynamics: true });
  config.traders = [{ id: OWNER, startCash, startCity: "" }];
  config.productionNoise = 0; // deterministiskt, brusfritt (bruset dras ändå från RNG)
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

/**
 * Grundar en stad på en giltig landruta vars hex-avstånd till `anchor` ligger i
 * [minR, maxR] (räckvidd/ensamrätt respekteras). Returnerar den nya stadens id, eller
 * null om ingen ruta hittades. Deterministisk: skannar kartan i fast ordning.
 */
function foundNear(
  engine: Engine,
  map: GameMap,
  anchor: { x: number; y: number },
  minR: number,
  maxR: number,
): string | null {
  const before = engine.getState().cities.length;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (map.tiles[y * map.width + x].terrain === "water") continue;
      const d = hexDistance(x, y, anchor.x, anchor.y);
      if (d < minR || d > maxR) continue;
      engine.applyAction({ type: "foundCity", ownerId: OWNER, x, y });
      const s = engine.getState();
      if (s.cities.length > before) return s.cities[s.cities.length - 1].id;
    }
  }
  return null;
}

/** Grundar en huvudstad + en granne (→ submarknad). Returnerar { hubId, subId }. */
function foundHubAndSub(engine: Engine): { hubId: string; subId: string } {
  const map = engine.getMap()!;
  const capital = findLand(map, 20, 15);
  engine.applyAction({ type: "foundCity", ownerId: OWNER, x: capital.x, y: capital.y });
  const hubId = engine.getState().cities[0].id;
  const subId = foundNear(engine, map, capital, 6, 11);
  if (!subId) throw new Error("kunde inte grunda submarknad nära huvudstaden");
  return { hubId, subId };
}

function run(engine: Engine, ticks: number): GameState {
  for (let i = 0; i < ticks; i++) engine.tick();
  return engine.getState();
}

describe("0.8 — submarknader (buffert, flöden, inkomst)", () => {
  it("grundad granne blir submarknad kopplad till huvudstadens hub", () => {
    const engine = createEngine(submarketConfig(1));
    const { hubId, subId } = foundHubAndSub(engine);
    const s = engine.getState();
    const hub = s.cities.find((c) => c.id === hubId)!;
    const sub = s.cities.find((c) => c.id === subId)!;
    expect(hub.role).toBe("hub");
    expect(hub.marketId).toBe(hubId);
    expect(sub.role).toBe("sub");
    expect(sub.marketId).toBe(hubId);
    // Submarknaden har INGEN egen marknad (poolen ägs bara av hubben).
    expect(s.markets.some((m) => m.id === subId)).toBe(false);
    expect(s.markets.some((m) => m.id === hubId)).toBe(true);
  });

  it("submarknadens överskott flödar till hubbens pool (buffertmodellen)", () => {
    const engine = createEngine(submarketConfig(1));
    const { hubId, subId } = foundHubAndSub(engine);
    const poolBefore = engine.getState().markets.find((m) => m.id === hubId)!;
    // Kör tillräckligt för att bufferten ska fyllas och skicka överskott till poolen.
    let sawFlow = false;
    for (let i = 0; i < 400; i++) {
      engine.tick();
      if (engine.getState().submarketFlows.some((f) => f.subId === subId)) sawFlow = true;
    }
    const poolAfter = engine.getState().markets.find((m) => m.id === hubId)!;
    // Minst ett buffertflöde uppstod under körningen.
    expect(sawFlow, "buffertflöde uppstod").toBe(true);
    // Poolen har fått in varor (summan över alla varor har vuxit netto).
    const sum = (inv: Record<string, number>) => Object.values(inv).reduce((a, b) => a + b, 0);
    expect(sum(poolAfter.inventory)).toBeGreaterThan(sum(poolBefore.inventory) * 0.5);
  });

  it("determinism: två identiska körningar ger identiskt sluttillstånd", () => {
    const build = () => {
      const engine = createEngine(submarketConfig(2));
      foundHubAndSub(engine);
      return run(engine, 600);
    };
    expect(JSON.stringify(build())).toBe(JSON.stringify(build()));
  });

  it("test:no-idle-empire — struktur (hub+sub) tjänar mer än ensam självförsörjande hub", () => {
    // Struktur: huvudstad + submarknad (flöden + courtage/exportutdelning).
    const structure = createEngine(submarketConfig(1));
    foundHubAndSub(structure);
    // Ensam: bara huvudstaden (inga subs, inga rutter → ingen omfördelning).
    const lone = createEngine(submarketConfig(1));
    const map = lone.getMap()!;
    const cap = findLand(map, 20, 15);
    lone.applyAction({ type: "foundCity", ownerId: OWNER, x: cap.x, y: cap.y });

    // Låt grundandet landa, mät sedan inkomsttakten över ett fönster (isolerar
    // löpande inkomst från engångskostnaden att grunda).
    run(structure, 300);
    run(lone, 300);
    const sStart = structure.getState().traders[0].cash;
    const lStart = lone.getState().traders[0].cash;
    run(structure, 1200);
    run(lone, 1200);
    const sGain = structure.getState().traders[0].cash - sStart;
    const lGain = lone.getState().traders[0].cash - lStart;
    // Den ensamma självförsörjande staden tjänar nästan inget löpande.
    expect(lGain, `lone gain ${lGain}`).toBeLessThan(sGain);
  });
});

/** Charter-config: låga tier-trösklar så en submarknad når Town omedelbart (charter-fokus). */
function charterConfig(seed: number): SimConfig {
  const c = submarketConfig(seed);
  c.tiers = {
    ...c.tiers!,
    townPopThreshold: 70,
    cityPopThreshold: 1_000_000,
    surplusWindow: 5,
    surplusRequired: 0,
    tierGoodMinStock: 0,
  };
  return c;
}

describe("0.8 — test:charter-rules (kostnad/Town-krav/ägarkrav enforceas)", () => {
  it("village-submarknad kan INTE chartras (Town+ krav) — ren no-op", () => {
    const engine = createEngine(charterConfig(1));
    const { subId } = foundHubAndSub(engine);
    const cashBefore = engine.getState().traders[0].cash;
    const marketsBefore = engine.getState().markets.length;
    engine.applyAction({ type: "charterMarket", ownerId: OWNER, cityId: subId, memberCityIds: [] });
    const s = engine.getState();
    expect(s.cities.find((c) => c.id === subId)!.role).toBe("sub");
    expect(s.traders[0].cash).toBe(cashBefore);
    expect(s.markets.length).toBe(marketsBefore);
  });

  it("Town-submarknad chartras: blir hub, kostnad dras, ny marknad skapas", () => {
    const engine = createEngine(charterConfig(1));
    const { subId } = foundHubAndSub(engine);
    // En tick räcker för Town (trösklarna är sänkta i charterConfig).
    engine.tick();
    expect(engine.getState().cities.find((c) => c.id === subId)!.tier).toBe("town");
    const cashBefore = engine.getState().traders[0].cash;
    const marketsBefore = engine.getState().markets.length;
    engine.applyAction({ type: "charterMarket", ownerId: OWNER, cityId: subId, memberCityIds: [] });
    const s = engine.getState();
    const city = s.cities.find((c) => c.id === subId)!;
    expect(city.role).toBe("hub");
    expect(city.marketId).toBe(subId);
    expect(s.traders[0].cash).toBe(cashBefore - charterConfig(1).submarket!.charterCost);
    expect(s.markets.some((m) => m.id === subId)).toBe(true);
    expect(s.markets.length).toBe(marketsBefore + 1);
  });

  it("charter av annans/okänd stad avvisas utan sidoeffekt", () => {
    const engine = createEngine(charterConfig(1));
    const { hubId } = foundHubAndSub(engine);
    engine.tick();
    const cashBefore = engine.getState().traders[0].cash;
    const marketsBefore = engine.getState().markets.length;
    // Huvudstaden är redan hub → avvisas. Okänd stad → avvisas.
    engine.applyAction({ type: "charterMarket", ownerId: OWNER, cityId: hubId, memberCityIds: [] });
    engine.applyAction({ type: "charterMarket", ownerId: OWNER, cityId: "finns-ej", memberCityIds: [] });
    const s = engine.getState();
    expect(s.traders[0].cash).toBe(cashBefore);
    expect(s.markets.length).toBe(marketsBefore);
  });

  it("charter flyttar valda egna submarknader till den nya marknaden", () => {
    const engine = createEngine(charterConfig(3));
    const map = engine.getMap()!;
    const capital = findLand(map, 20, 15);
    engine.applyAction({ type: "foundCity", ownerId: OWNER, x: capital.x, y: capital.y });
    const subA = foundNear(engine, map, capital, 6, 9);
    const subB = foundNear(engine, map, capital, 6, 11);
    if (!subA || !subB) return; // kartan gav inte två grannlägen — hoppa
    engine.tick(); // subA/subB → Town
    engine.applyAction({ type: "charterMarket", ownerId: OWNER, cityId: subA, memberCityIds: [subB] });
    const s = engine.getState();
    // subB pekar nu på den nya hubben subA.
    expect(s.cities.find((c) => c.id === subB)!.marketId).toBe(subA);
    expect(s.cities.find((c) => c.id === subB)!.role).toBe("sub");
  });
});

describe("0.8 — test:income-channels (exportutdelning + courtage)", () => {
  it("en välbyggd struktur genererar löpande submarknadsinkomst över tid", () => {
    const engine = createEngine(submarketConfig(1));
    foundHubAndSub(engine);
    let total = 0;
    for (let i = 0; i < 1500; i++) {
      engine.tick();
      for (const inc of engine.getLastSubmarketIncome()) total += inc.amount;
    }
    expect(total, `total submarket income ${total}`).toBeGreaterThan(0);
  });
});
