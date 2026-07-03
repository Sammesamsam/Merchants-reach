import { describe, it, expect } from "vitest";
import { createEngine } from "../../engine/engine";
import { createDefaultConfig } from "../../engine/config";

/**
 * test:trade-persists (M7) — INTERDEPENDENSENS kärnlöfte: handeln dör ALDRIG.
 *
 * Efter interdependens-pivoten har varje stad rejäla, permanenta underskott.
 * Med de tre standardlederna aktiva ska rutterna därför förbli AKTIVA och
 * LÖNSAMMA i jämvikt — inte deflatera till självförsörjning som i den gamla
 * ekonomin. Vi kör 6 000 tickar och verifierar att:
 *   1. Rutterna är i stort sett kontinuerligt aktiva i svansen (leveranser flödar).
 *   2. Handlarens kassa växer i VARJE senare 1 000-tick-block (permanent lönsam —
 *      handeln stannar aldrig, tvärtom mot deflations-döden vi diagnostiserade).
 *   3. Vinsten i svansen är materiell (inte frakt-brus).
 */

const TICKS = 6000;
const TAIL_START = 4000;
const PAIRS: Array<[string, string]> = [
  ["A", "B"],
  ["A", "C"],
  ["B", "C"],
];

describe("M7 — test:trade-persists (handeln dör aldrig)", () => {
  const config = createDefaultConfig(1);
  config.traders = [{ id: "trader", startCash: 1_000_000, startCity: "A" }];
  const engine = createEngine(config);
  for (const [a, b] of PAIRS) {
    engine.applyAction({ type: "activateRoute", routeId: `${a}-${b}`, ownerId: "trader", from: a, to: b });
  }

  let tailActiveTicks = 0;
  const cashByBlock: number[] = []; // kassa vid tick 1000, 2000, ..., 6000
  for (let t = 0; t < TICKS; t++) {
    engine.tick();
    const state = engine.getState();
    if (t >= TAIL_START && state.routes.some((r) => r.delivery !== null)) tailActiveTicks++;
    if ((t + 1) % 1000 === 0) cashByBlock.push(state.traders[0].cash);
  }

  it("rutterna är kontinuerligt aktiva i svansen (leveranser flödar)", () => {
    const tailTicks = TICKS - TAIL_START;
    expect(
      tailActiveTicks,
      `endast ${tailActiveTicks}/${tailTicks} svanstickar hade aktiv leverans`,
    ).toBeGreaterThan(tailTicks * 0.9);
  });

  it("handeln är permanent lönsam: kassan växer i varje senare block", () => {
    // Block 2→3→4→5→6 (hoppa över block 1 = uppvärmning/aktiveringsavgifter).
    for (let i = 2; i < cashByBlock.length; i++) {
      const delta = cashByBlock[i] - cashByBlock[i - 1];
      expect(
        delta,
        `block ${i + 1}: kassa ${cashByBlock[i - 1].toFixed(0)} → ${cashByBlock[i].toFixed(0)} (Δ${delta.toFixed(0)})`,
      ).toBeGreaterThan(0);
    }
  });

  it("vinsten i svansen är materiell (inte frakt-brus)", () => {
    const tailProfit = cashByBlock[cashByBlock.length - 1] - cashByBlock[3]; // tick 6000 − 4000
    expect(tailProfit, `svansvinst ${tailProfit.toFixed(0)}`).toBeGreaterThan(10_000);
  });

  it("determinism: identisk körning ger identisk slutkassa", () => {
    const cfg = createDefaultConfig(1);
    cfg.traders = [{ id: "trader", startCash: 1_000_000, startCity: "A" }];
    const eng = createEngine(cfg);
    for (const [a, b] of PAIRS) {
      eng.applyAction({ type: "activateRoute", routeId: `${a}-${b}`, ownerId: "trader", from: a, to: b });
    }
    for (let t = 0; t < TICKS; t++) eng.tick();
    expect(eng.getState().traders[0].cash).toBe(cashByBlock[cashByBlock.length - 1]);
  });
});
