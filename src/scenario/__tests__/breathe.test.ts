import { describe, it, expect } from "vitest";
import { createDefaultConfig } from "../../engine/config";
import { GOODS } from "../../engine/types";
import { runScenario } from "../scenarios";
import { cv, priceSeries } from "../metrics";

/**
 * Andas-test (BA-notering M2): en stilla marknad gör "läsa trender" meningslöst.
 * Verifierar att produktionsbrus ökar prisvariationen (marknaden rör sig)
 * utan att spränga stabiliteten (H2 vs H3-spänningen hålls under kontroll).
 */

function avgTailCV(noise: number): number {
  const config = createDefaultConfig(1);
  config.productionNoise = noise;
  const log = runScenario(config, 3000);
  const cvs: number[] = [];
  for (const c of config.cities) {
    for (const g of GOODS) {
      if (config.consumptionPerCapita[g] <= 0) continue; // hoppa inerta varor (0.11)
      cvs.push(cv(priceSeries(log, c.id, g).slice(-1000)));
    }
  }
  return cvs.reduce((a, b) => a + b, 0) / cvs.length;
}

describe("M3 — marknaden andas", () => {
  it("mer produktionsbrus → mer prisrörelse (men fortfarande stabilt)", () => {
    const still = avgTailCV(0); // helt utan brus = stilleben
    const breathing = avgTailCV(0.15); // ±15% brus

    // Utan brus står marknaden nästan blickstilla.
    expect(still).toBeLessThan(0.005);
    // Med brus rör sig priserna märkbart mer...
    expect(breathing).toBeGreaterThan(still * 2);
    expect(breathing).toBeGreaterThan(0.005);
    // ...men marknaden är fortfarande stabil (ingen vild oscillation).
    expect(breathing).toBeLessThan(0.2);
  });
});
