import { describe, it, expect } from "vitest";
import { createEngine } from "../engine";
import { createDefaultConfig } from "../config";
import { GOODS } from "../types";
import type { GameState } from "../types";

function runTicks(seed: number, ticks: number): GameState {
  const engine = createEngine(createDefaultConfig(seed));
  for (let i = 0; i < ticks; i++) engine.tick();
  return engine.getState();
}

describe("M1 — engine-skelett", () => {
  it("startar med tick 0 och tre städer", () => {
    const engine = createEngine(createDefaultConfig(1));
    const s = engine.getState();
    expect(s.tick).toBe(0);
    expect(s.cities.map((c) => c.id)).toEqual(["A", "B", "C"]);
  });

  it("räknar upp tick per steg", () => {
    const engine = createEngine(createDefaultConfig(1));
    engine.tick();
    engine.tick();
    expect(engine.getState().tick).toBe(2);
  });

  it("lager förändras när simuleringen körs", () => {
    const engine = createEngine(createDefaultConfig(1));
    const before = engine.getState();
    for (let i = 0; i < 50; i++) engine.tick();
    const after = engine.getState();

    // Minst ett lagervärde ska ha ändrats i varje stad.
    for (let c = 0; c < before.cities.length; c++) {
      const changed = GOODS.some(
        (g) => before.cities[c].inventory[g] !== after.cities[c].inventory[g],
      );
      expect(changed).toBe(true);
    }
  });

  it("är deterministisk: samma seed → identiskt tillstånd", () => {
    const a = runTicks(42, 200);
    const b = runTicks(42, 200);
    expect(b).toEqual(a);
  });

  it("olika seed → olika tillstånd (RNG påverkar faktiskt)", () => {
    const a = runTicks(1, 200);
    const b = runTicks(2, 200);
    expect(b).not.toEqual(a);
  });

  it("produktion sker: Stad A ackumulerar spannmål utan konsumtionsunderskott", () => {
    const engine = createEngine(createDefaultConfig(1));
    const start = engine.getState().cities[0].inventory.grain;
    for (let i = 0; i < 20; i++) engine.tick();
    const end = engine.getState().cities[0].inventory.grain;
    // A producerar 25/tick, konsumerar 100*0.1=10/tick → netto positivt.
    expect(end).toBeGreaterThan(start);
  });

  it("förädling sker: Stad B omvandlar spannmål till öl", () => {
    // B:s bryggeri (spannmål→öl) kör bara när ölmarginalen är positiv. I öppen
    // handel drar C:s öl-underskott ner B:s öl-lager → högt pris → förädling. Här
    // isolerar vi mekaniken: starta B med lågt öl-lager (högt pris) + gott om
    // spannmål, så bryggeriet aktivt förädlar och öl-lagret växer.
    const cfg = createDefaultConfig(1);
    cfg.cities[1].startInventory.beer = 5;
    cfg.cities[1].startInventory.grain = 120;
    const engine = createEngine(cfg);
    const startBeer = engine.getState().cities[1].inventory.beer;
    const startGrain = engine.getState().cities[1].inventory.grain;
    for (let i = 0; i < 20; i++) engine.tick();
    const endBeer = engine.getState().cities[1].inventory.beer;
    const endGrain = engine.getState().cities[1].inventory.grain;
    // Bryggeriet konverterar spannmål → öl: öl-lagret växer och spannmål förbrukas
    // snabbare än enbart konsumtion (förädlingen drar extra spannmål).
    expect(endBeer, "öl-lagret ska växa via förädling").toBeGreaterThan(startBeer);
    expect(endGrain, "spannmål ska förbrukas av bryggeriet").toBeLessThan(startGrain);
  });

  it("lager blir aldrig negativt", () => {
    const engine = createEngine(createDefaultConfig(3));
    for (let i = 0; i < 500; i++) {
      engine.tick();
      for (const city of engine.getState().cities) {
        for (const g of GOODS) {
          expect(city.inventory[g]).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it("brist registreras när lagret tar slut (tyst svält undviks)", () => {
    // Tvinga fram brist: en stad utan öl-tillförsel och nästan tomt öl-lager.
    const cfg = createDefaultConfig(1);
    cfg.cities[0].production.beer = 0;
    cfg.cities[0].startInventory.beer = 10;
    const engine = createEngine(cfg);
    let sawShortage = false;
    for (let i = 0; i < 30; i++) {
      engine.tick();
      const a = engine.getState().cities[0];
      if (a.inventory.beer === 0 && a.shortage.beer > 0) sawShortage = true;
    }
    expect(sawShortage).toBe(true);
  });

  it("ingen brist rapporteras när lagret räcker", () => {
    const engine = createEngine(createDefaultConfig(1));
    engine.tick();
    // Efter en tick har inget lager hunnit ta slut.
    for (const city of engine.getState().cities) {
      for (const g of GOODS) {
        expect(city.shortage[g]).toBe(0);
      }
    }
  });

  it("getState returnerar en kopia (muterar inte kärnan)", () => {
    const engine = createEngine(createDefaultConfig(1));
    const snap = engine.getState();
    snap.cities[0].inventory.grain = -9999;
    expect(engine.getState().cities[0].inventory.grain).not.toBe(-9999);
  });
});
