import { describe, it, expect } from "vitest";
import { GOODS } from "../types";
import type { Good } from "../types";
import { createDefaultConfig, createMapConfig } from "../config";
import {
  generateMap,
  countResources,
  profileFromHinterland,
  RESOURCE_YIELD,
  RICHNESS,
} from "../map";
import type { Resource } from "../map";

/**
 * 0.11 "Resurserna & Rikedomen" — M1: råvaru- och rikedomsintegritet.
 *
 * Tre mätbara påståenden låser fast M1-innehållet:
 *  - goods-integrity: alla GoodMaps i configen täcker EXAKT de 11 varorna, utan hål/NaN.
 *  - no-tools-from-rock: omlandet ger bara RÅVAROR — förädlade varor (öl/verktyg/kläde/
 *    stål) kommer ENBART ur stadens raffinaderier, aldrig direkt ur en berghex (buggen).
 *  - richness: berg ger rika, täta malm-/stennoder; skog magra enstaka; salt sällsynt men rikt.
 */

const SEEDS = [1, 2, 3, 7, 42];
const REFINED: Good[] = ["beer", "tools", "cloth", "steel"];

describe("0.11 M1 — goods-integrity", () => {
  it("de 11 varorna är unika och alla config-GoodMaps täcker dem utan NaN", () => {
    expect(GOODS.length).toBe(11);
    expect(new Set(GOODS).size).toBe(11);

    const numeric = (m: Record<string, number>, name: string) => {
      for (const g of GOODS) {
        expect(typeof m[g], `${name}.${g} saknas/har fel typ`).toBe("number");
        expect(Number.isFinite(m[g]), `${name}.${g} är inte ändligt`).toBe(true);
      }
    };

    for (const cfg of [createDefaultConfig(), createMapConfig(1), createMapConfig(1, { dynamics: true })]) {
      numeric(cfg.consumptionPerCapita, "consumptionPerCapita");
      numeric(cfg.basePrices, "basePrices");
      numeric(cfg.seasonality!.phase, "seasonality.phase");
      numeric(cfg.investment.effectPerLevel, "effectPerLevel");
      for (const g of GOODS) {
        const costs = cfg.investment.costs[g];
        expect(costs?.length, `investment.costs.${g}`).toBe(3);
        for (const c of costs) expect(Number.isFinite(c), `investment.costs.${g}`).toBe(true);
      }
    }
  });
});

describe("0.11 M1 — no-tools-from-rock (omlandet ger råvaror, inte förädlat)", () => {
  it("ingen resursnods yield innehåller en förädlad vara", () => {
    for (const resource of Object.keys(RESOURCE_YIELD) as Resource[]) {
      const bundle = RESOURCE_YIELD[resource];
      for (const refined of REFINED) {
        expect(bundle[refined] ?? 0, `${resource} → ${refined}`).toBe(0);
      }
    }
  });

  it("hela kartans omlandsprofil producerar noll förädlade varor (de kräver raffinaderi)", () => {
    for (const seed of SEEDS) {
      const cfg = createMapConfig(seed, { sizing: false });
      const map = generateMap(cfg.seed, cfg.map!);
      const total: Partial<Record<Good, number>> = {};
      for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
          const prof = profileFromHinterland(map, x, y, cfg.founding!.harvestRadius);
          for (const g of GOODS) total[g] = (total[g] ?? 0) + (prof[g] ?? 0);
        }
      }
      for (const refined of REFINED) {
        expect(total[refined] ?? 0, `seed ${seed}: omlandet gav ${refined}`).toBe(0);
      }
      // Sanity: berg-råvarorna finns i omlandet (annars mäter vi ingenting).
      expect((total.ironOre ?? 0) + (total.stone ?? 0), `seed ${seed}: ingen berg-råvara`).toBeGreaterThan(0);
    }
  });
});

describe("0.11 M1 — richness (rika berg, magra skogar, sällsynt-rikt salt)", () => {
  it("bergnoder är i snitt rikare än skogsnoder, och salt är sällsynt men alltid rikt", () => {
    let mountainRich = 0;
    let mountainNodes = 0;
    let forestRich = 0;
    let forestNodes = 0;
    let saltNodes = 0;
    let saltAllRik = true;
    const res = { ironOre: 0, stone: 0, salt: 0 };

    for (const seed of SEEDS) {
      const cfg = createMapConfig(seed, { sizing: false });
      const map = generateMap(cfg.seed, cfg.map!);
      const counts = countResources(map);
      res.ironOre += counts.ironOre;
      res.stone += counts.stone;
      res.salt += counts.salt;
      for (const t of map.tiles) {
        if (!t.resource) continue;
        if (t.terrain === "mountain") {
          mountainRich += t.richness;
          mountainNodes++;
        } else if (t.terrain === "forest") {
          forestRich += t.richness;
          forestNodes++;
        }
        if (t.resource === "salt") {
          saltNodes++;
          if (t.richness !== RICHNESS.rik) saltAllRik = false;
        }
      }
    }

    expect(mountainNodes, "inga bergnoder").toBeGreaterThan(0);
    expect(forestNodes, "inga skogsnoder").toBeGreaterThan(0);
    const mountainAvg = mountainRich / mountainNodes;
    const forestAvg = forestRich / forestNodes;
    // Berg = rik-dominerade noder, skog = mager/normal → berg klart rikare i snitt.
    expect(mountainAvg, `berg ${mountainAvg} vs skog ${forestAvg}`).toBeGreaterThan(forestAvg);
    expect(mountainAvg).toBeGreaterThan(1.5); // rik-band (2.0) dominerar

    // Salt är sällsynt: klart färre noder än malm och sten.
    expect(saltNodes, "inga saltnoder").toBeGreaterThan(0);
    expect(res.salt).toBeLessThan(res.ironOre);
    expect(res.salt).toBeLessThan(res.stone);
    // ...men varje saltnod är rik (§3: sällsynt men rikt).
    expect(saltAllRik, "en saltnod var inte rik").toBe(true);
  });
});
