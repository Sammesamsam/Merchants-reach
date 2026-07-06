import { describe, it, expect } from "vitest";
import { createEngine } from "../engine";
import { createMapConfig } from "../config";
import type { CityConfig, GameState, SimConfig } from "../types";

/**
 * 0.10 "Migrationen" — migration följer ARBETSKRAFTSGAP (need − L), inte handelssaldo.
 *
 * Diagnosen (0.9-speltest): huvudstäderna krympte mot golvet medan submarknaderna
 * svällde, för att "exportöverskott" var migrationssignalen — en hub bokför inget eget
 * överskott (den omfördelar via poolen) så den klassades som icke-attraktiv och blödde
 * folk till sitt omland. 0.10 byter signalen till obesatta jobb: en hub med bruk/omland
 * har högt arbetskraftsbehov → den DRAR folk och växer; en jobbfattig sub planar ut.
 *
 * Kör i kartlöst dynamics-läge (behåller 0.7–0.9-tuningen) med productionNoise 0 →
 * deterministiskt och läsbart. Labor-modellen är på (createMapConfig sätter config.labor).
 */

function dynamicsBase(seed = 1): SimConfig {
  const config = createMapConfig(seed, { dynamics: true });
  config.map = undefined;
  config.mapSizing = undefined;
  config.founding = undefined;
  config.productionNoise = 0;
  config.cities = [];
  config.traders = [{ id: "merchant", startCash: 5_000_000, startCity: "" }];
  return config;
}

function city(partial: Partial<CityConfig> & { id: string }): CityConfig {
  return { name: partial.id, population: 100, production: {}, refineries: [], startInventory: {}, ...partial };
}

function cityOf(state: GameState, id: string) {
  return state.cities.find((c) => c.id === id)!;
}

/** Hub (omland + bruk → högt behov) + N submarknader (litet omland, exporterar till poolen). */
function hubWithSubs(seed: number): SimConfig {
  const config = dynamicsBase(seed);
  config.cities = [
    city({ id: "HUB", population: 100, production: { grain: 60, beer: 10 }, startInventory: { grain: 200, beer: 80 } }),
    city({ id: "S1", role: "sub", marketId: "HUB", population: 100, production: { timber: 25 }, startInventory: { timber: 120 } }),
    city({ id: "S2", role: "sub", marketId: "HUB", population: 100, production: { timber: 25 }, startInventory: { timber: 120 } }),
    city({ id: "S3", role: "sub", marketId: "HUB", population: 100, production: { timber: 25 }, startInventory: { timber: 120 } }),
  ];
  return config;
}

describe("0.10 — test:hub-grows (navet är marknadens folkrikaste centrum)", () => {
  for (const seed of [1, 2, 3]) {
    it(`hubben växer över golvet och är folkrikast i sin marknad (seed ${seed})`, () => {
      const config = hubWithSubs(seed);
      const engine = createEngine(config);
      for (let t = 0; t < 3000; t++) engine.tick();
      const state = engine.getState();
      const hub = cityOf(state, "HUB");
      const subs = ["S1", "S2", "S3"].map((id) => cityOf(state, id));

      // Inversionen får INTE återuppstå: hubben ligger inte vid golvet.
      expect(hub.population, "hub above floor").toBeGreaterThan(config.growth!.minPopulation);
      expect(hub.population, "hub grew from start").toBeGreaterThan(100);
      // Hubben är marknadens folkrikaste (drar folk för att den efterfrågar arbete).
      for (const s of subs) {
        expect(hub.population, `hub more populous than ${s.id}`).toBeGreaterThan(s.population);
      }
    });
  }
});

describe("0.10 — test:jobs-pull-migration (riktningen följer jobb, inte handelssaldo)", () => {
  it("subbarna EXPORTERAR (positivt saldo) men KRYMPER; hubben omfördelar men VÄXER", () => {
    // Detta är den exakta inversionen 0.10 fixar: under den gamla saldo-signalen skulle
    // de exporterande subbarna dra folk och hubben blöda. Nu vänder gap-signalen det.
    const engine = createEngine(hubWithSubs(1));
    for (let t = 0; t < 3000; t++) engine.tick();
    const state = engine.getState();
    const hub = cityOf(state, "HUB");
    const s1 = cityOf(state, "S1");

    // Hubben (omfördelar, bokför ~0 handelssaldo) VÄXTE; exporterande subben KRYMPTE.
    expect(hub.population, "hub grew").toBeGreaterThan(100);
    expect(s1.population, "exporting sub shrank").toBeLessThan(100);
    // Signalen är arbetskraftsgapet: hubbens behov > subbens (hubben mättar inte sitt).
    expect(hub.employment!.need, "hub needs more labor than sub").toBeGreaterThan(s1.employment!.need);
  });
});

describe("0.10 — test:migration-conserves (migration flyttar folk, skapar dem inte)", () => {
  it("utan naturlig tillväxt är totalbefolkningen bevarad; golv & tier-tak hålls", () => {
    const config = hubWithSubs(2);
    config.growth!.naturalRate = 0; // isolera migrationen (naturlig tillväxt skapar folk)
    const engine = createEngine(config);
    const total0 = config.cities.reduce((s, c) => s + c.population, 0);

    let minSeen = Infinity;
    for (let t = 0; t < 2000; t++) {
      engine.tick();
      for (const c of engine.getState().cities) minSeen = Math.min(minSeen, c.population);
    }
    const state = engine.getState();
    const total = state.cities.reduce((s, c) => s + c.population, 0);
    const caps = config.tiers!.maxPopByTier;

    // Bevarande: migration är ett nollsummespel (små avrundnings-/takdrifter tolereras ej —
    // taket kan bara kapa tillväxt, aldrig skapa folk, och utan naturlig tillväxt binder inget tak här).
    expect(Math.abs(total - total0), "population conserved").toBeLessThan(1e-6);
    // Golvet: ingen stad under minPopulation.
    expect(minSeen, "never below floor").toBeGreaterThanOrEqual(config.growth!.minPopulation - 1e-9);
    // Tier-tak: ingen stad över sitt tak.
    for (const c of state.cities) {
      expect(c.population, `${c.id} under tier cap`).toBeLessThanOrEqual(caps[c.tier ?? "village"] + 1e-6);
    }
  });
});

describe("0.10 — test:no-collapse (donerande grannar planar ut på golvet)", () => {
  it("en jobbfattig granne intill ett starkt nav krymper men kollapsar aldrig till 0", () => {
    const config = dynamicsBase(3);
    config.cities = [
      city({ id: "H", population: 100, production: { grain: 60, beer: 10 }, startInventory: { grain: 200, beer: 80 } }),
      city({ id: "N", population: 100, production: { grain: 8 }, startInventory: { grain: 60 } }),
      city({ id: "S", population: 60, production: { timber: 20 }, startInventory: { grain: 20, timber: 60 } }),
    ];
    const engine = createEngine(config);
    engine.applyAction({ type: "activateRoute", routeId: "H-S", ownerId: "merchant", from: "H", to: "S", good: "grain" });
    for (let t = 0; t < 5000; t++) engine.tick();
    const n = cityOf(engine.getState(), "N");
    expect(n.population, "neighbor plateaus at floor, never 0").toBeGreaterThanOrEqual(config.growth!.minPopulation);
  });
});

describe("0.10 — test:labor-migration-equilibrium (varje stad bär den pop den kan sysselsätta)", () => {
  it("efter inkörning är gapet litet och befolkningen stabil", () => {
    const config = dynamicsBase(4);
    config.cities = [
      city({ id: "H", population: 100, production: { grain: 60, beer: 10 }, startInventory: { grain: 200, beer: 80 } }),
      city({ id: "N", population: 100, production: { grain: 12, timber: 12 }, startInventory: { grain: 120, timber: 120 } }),
      city({ id: "S", population: 60, production: { timber: 20 }, startInventory: { grain: 20, timber: 60 } }),
    ];
    const engine = createEngine(config);
    engine.applyAction({ type: "activateRoute", routeId: "H-S", ownerId: "merchant", from: "H", to: "S", good: "grain" });
    for (let t = 0; t < 4000; t++) engine.tick();
    const before = engine.getState();
    for (let t = 0; t < 500; t++) engine.tick();
    const after = engine.getState();

    for (const id of ["H", "N", "S"]) {
      const a = cityOf(after, id);
      const b = cityOf(before, id);
      // Jämvikt: gapet är litet (staden bär ungefär den pop dess sektorer kan sysselsätta).
      expect(Math.abs(a.employment!.gap), `${id} small gap in equilibrium`).toBeLessThan(15);
      // Stabilitet: befolkningen rör sig knappt under de sista 500 tickarna.
      expect(Math.abs(a.population - b.population), `${id} population settled`).toBeLessThan(b.population * 0.03 + 1);
    }
  });
});

describe("0.10 — test:determinism (samma seed → identisk befolkningsserie)", () => {
  it("två körningar med samma seed ger byte-identiskt tillstånd", () => {
    const series = (): string[] => {
      const engine = createEngine(hubWithSubs(1));
      const snaps: string[] = [];
      for (let t = 0; t < 800; t++) {
        engine.tick();
        if (t % 100 === 0) {
          snaps.push(engine.getState().cities.map((c) => `${c.id}:${c.population}`).join("|"));
        }
      }
      return snaps;
    };
    expect(series()).toEqual(series());
  });
});
