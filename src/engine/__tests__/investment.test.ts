import { describe, it, expect } from "vitest";
import { createEngine } from "../engine";
import { createDefaultConfig } from "../config";
import type { SimConfig } from "../types";

/**
 * test:investment-effect (prototyp 0.3) — en produktionsbyggnad ändrar marknaden.
 *
 * Bygg smedja (verktyg) i stad C: efter byggtiden ökar verktygsproduktionen,
 * priset på verktyg i C sjunker relativt baseline, och via en rutt sprider sig
 * effekten till grannstaden B. Ägaren får löpande utdelning. Determinism intakt.
 */

const OWNER = "inv";

function baseConfig(): SimConfig {
  const config = createDefaultConfig(1);
  config.traders = [{ id: OWNER, startCash: 1_000_000, startCity: "C" }];
  return config;
}

function run(withBuilding: boolean, ticks: number) {
  const engine = createEngine(baseConfig());
  // En verktygsrutt C–B i BÅDA fallen (isolerar byggnadseffekten).
  engine.applyAction({ type: "activateRoute", routeId: "CB", ownerId: OWNER, from: "C", to: "B", good: "tools" });
  if (withBuilding) {
    engine.applyAction({ type: "investBuild", cityId: "C", good: "tools", ownerId: OWNER });
  }
  let cashAtSettle = 0;
  let ownerDividends = 0;
  for (let t = 0; t < ticks; t++) {
    engine.tick();
    for (const d of engine.getLastDividends()) if (d.ownerId === OWNER) ownerDividends += d.amount;
    if (t === ticks - 100) cashAtSettle = engine.getState().traders[0].cash;
  }
  const s = engine.getState();
  const c = s.cities.find((x) => x.id === "C")!;
  const b = s.cities.find((x) => x.id === "B")!;
  return {
    cToolsStock: c.inventory.tools,
    cToolsPrice: c.prices.tools,
    bToolsPrice: b.prices.tools,
    ownerCash: s.traders[0].cash,
    cashAtSettle,
    ownerDividends,
    building: s.buildings[0],
  };
}

describe("0.3 — test:investment-effect (byggnad ändrar marknaden)", () => {
  const TICKS = 500;
  const baseline = run(false, TICKS);
  const invested = run(true, TICKS);

  it("byggnaden blir operativ efter byggtiden", () => {
    expect(invested.building.level).toBe(1);
    expect(invested.building.buildTicksRemaining).toBe(0);
  });

  it("ökat utbud sänker verktygspriset i C", () => {
    expect(invested.cToolsPrice).toBeLessThan(baseline.cToolsPrice);
  });

  it("effekten sprider sig till grannstaden B via rutten", () => {
    expect(invested.bToolsPrice).toBeLessThan(baseline.bToolsPrice);
  });

  it("ägaren får löpande utdelning på absorberad efterfrågan", () => {
    // I en handelsdränerad bristvara syns byggnadseffekten som lägre pris + mer
    // export (inte som växande lager), så utdelningen — inte kassan över 100 tickar
    // — är den robusta signalen att byggnaden betalar av sig löpande.
    expect(invested.ownerDividends).toBeGreaterThan(0);
    expect(baseline.ownerDividends).toBe(0); // utan byggnad finns ingen utdelning
  });

  it("determinism: identiska körningar ger identiskt tillstånd", () => {
    const a = run(true, 300);
    const b = run(true, 300);
    expect(a.cToolsPrice).toBe(b.cToolsPrice);
    expect(a.ownerCash).toBe(b.ownerCash);
    expect(a.cToolsStock).toBe(b.cToolsStock);
    expect(a.ownerDividends).toBe(b.ownerDividends);
  });
});
