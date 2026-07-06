import { describe, it, expect } from "vitest";
import { createEngine } from "../engine";
import { createMapConfig } from "../config";
import type { CityConfig, GameState, SimConfig } from "../types";

/**
 * 0.7 "Tempot & Tiers" — stadstiers och tvåmotorstillväxt.
 *
 * test:tiers-require-trade (kärnan) — en stad med stort handelsöverskott når Town;
 *   en stad med (minst) lika hög befolkning men NOLL handel gör det INTE. "Fattig
 *   storby = fet Village": tier-lyft kräver handel, inte bara folk.
 * test:migration-couples-cities — en hubb med överskott växer; en granne utan
 *   överskott tappar folk (trögt, ingen kollaps under fönstret).
 * test:demand-scales — en högre tier konsumerar mer (öl på Town) → priser reagerar.
 *
 * Alla kör med kartlöst dynamics-läge (växlar bort kartan men behåller 0.7:s
 * tuning från createMapConfig) och productionNoise 0 → deterministiskt och läsbart.
 */

/** Bas-config med 0.7-dynamiken på men UTAN karta (explicita städer i testet). */
function dynamicsBase(seed = 1): SimConfig {
  const config = createMapConfig(seed, { dynamics: true });
  config.map = undefined;
  config.mapSizing = undefined;
  config.founding = undefined;
  config.productionNoise = 0;
  config.cities = [];
  config.traders = [{ id: "merchant", startCash: 1_000_000, startCity: "" }];
  return config;
}

function city(partial: Partial<CityConfig> & { id: string }): CityConfig {
  return {
    name: partial.id,
    population: 100,
    production: {},
    refineries: [],
    startInventory: {},
    ...partial,
  };
}

function cityOf(state: GameState, id: string) {
  return state.cities.find((c) => c.id === id)!;
}

describe("0.7 — test:tiers-require-trade (fet Village utan handel)", () => {
  it("handelsstaden når Town; den handelslösa storbyn förblir Village", () => {
    const config = dynamicsBase(1);
    // A: spannmålsexportör med eget litet bryggeri (öl finns → Town-varan tillgänglig).
    // Exporterar spannmål till C (handelsöverskott → migration + tier-lyft).
    // B: lika stor (större!) befolkning men INGA rutter → noll handelsöverskott.
    // C: spannmåls-sänka (importerar från A) — importör, aldrig överskott.
    config.cities = [
      city({ id: "A", population: 100, production: { grain: 30, beer: 3 }, startInventory: { grain: 120, beer: 50 } }),
      city({ id: "B", population: 200, production: { grain: 20, timber: 20 }, startInventory: { grain: 120, timber: 120 } }),
      city({ id: "C", population: 60, production: { timber: 20 }, startInventory: { grain: 20, timber: 60 } }),
    ];
    const engine = createEngine(config);
    engine.applyAction({ type: "activateRoute", routeId: "A-C", ownerId: "merchant", from: "A", to: "C", good: "grain" });

    for (let t = 0; t < 1500; t++) engine.tick();
    const state = engine.getState();

    // A handlade → Town (befolkning + ihållande överskott + öl tillgängligt).
    expect(cityOf(state, "A").tier, "A trades → Town").toBe("town");
    // B har MER folk men ingen handel → förblir Village. Kärnregeln.
    expect(cityOf(state, "B").tier, "B (fat village) stays Village").toBe("village");
    // C är importör (aldrig överskott) → förblir Village.
    expect(cityOf(state, "C").tier, "C importer stays Village").toBe("village");
  });
});

describe("0.7 — test:migration-couples-cities (hubb växer, granne tappar, ingen kollaps)", () => {
  it("hubb med överskott växer; granne utan tappar folk trögt utan att kollapsa", () => {
    const config = dynamicsBase(2);
    // H: exporterar spannmål till sänkan S → handelsöverskott (hubb).
    // N: granne utan rutter, självförsörjd (låg brist) → ingen handel, tappar folk.
    config.cities = [
      city({ id: "H", population: 100, production: { grain: 30, beer: 3 }, startInventory: { grain: 120, beer: 50 } }),
      city({ id: "N", population: 100, production: { grain: 12, timber: 12 }, startInventory: { grain: 120, timber: 120 } }),
      city({ id: "S", population: 60, production: { timber: 20 }, startInventory: { grain: 20, timber: 60 } }),
    ];
    const engine = createEngine(config);
    engine.applyAction({ type: "activateRoute", routeId: "H-S", ownerId: "merchant", from: "H", to: "S", good: "grain" });

    const startH = config.cities[0].population;
    const startN = config.cities[1].population;

    for (let t = 0; t < 300; t++) engine.tick();
    const mid = engine.getState();
    // Hubben har vuxit, grannen har tappat folk — men trögt (ingen kollaps: > 40).
    expect(cityOf(mid, "H").population, "hub grew").toBeGreaterThan(startH);
    expect(cityOf(mid, "N").population, "neighbor shrank").toBeLessThan(startN);
    expect(cityOf(mid, "N").population, "no collapse within window").toBeGreaterThan(40);

    // Golvet håller: även på lång sikt töms grannen aldrig under minPopulation.
    for (let t = 0; t < 1500; t++) engine.tick();
    const late = engine.getState();
    expect(cityOf(late, "N").population, "floor holds").toBeGreaterThanOrEqual(config.growth!.minPopulation);
    expect(cityOf(late, "H").population, "hub kept growing").toBeGreaterThan(cityOf(mid, "H").population);
  });
});

describe("0.7 — test:demand-scales (högre tier ökar efterfrågan)", () => {
  it("en Town konsumerar öl och prissätter det högre än en identisk Village", () => {
    const config = dynamicsBase(3);
    // Två identiska städer, enda skillnaden är seedad tier. Ingen handel, ingen
    // ölproduktion → skillnaden i öl-lager/pris kommer HELT från tier-efterfrågan.
    config.cities = [
      city({ id: "V", population: 100, tier: "village", production: { grain: 12, timber: 12 }, startInventory: { grain: 120, timber: 120, beer: 80 } }),
      city({ id: "T", population: 100, tier: "town", production: { grain: 12, timber: 12 }, startInventory: { grain: 120, timber: 120, beer: 80 } }),
    ];
    const engine = createEngine(config);
    for (let t = 0; t < 200; t++) engine.tick();
    const state = engine.getState();

    const village = cityOf(state, "V");
    const town = cityOf(state, "T");
    // Town efterfrågar öl (pop × konsumtion) → dränerar lagret och driver priset upp.
    expect(town.inventory.beer, "town drains beer").toBeLessThan(village.inventory.beer);
    expect(town.prices.beer, "town beer pricier (demand appeared)").toBeGreaterThan(village.prices.beer);
    // Village har ingen öl-efterfrågan → ingen ölbrist; Town får brist när lagret sinar.
    expect(village.shortage.beer, "village has no beer demand").toBe(0);
  });
});
