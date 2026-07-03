import { describe, it, expect } from "vitest";
import { createDefaultConfig } from "../../engine/config";
import { makeShockHook, runScenario } from "../scenarios";
import { priceSeries, shortageSeries } from "../metrics";
import { mean } from "../metrics";

/**
 * test:shock (§6) — injicera en produktionschock och verifiera:
 *   1. Priset stiger under chocken
 *   2. Priset återhämtar sig efter chockens slut
 *   3. Brist KAN uppstå (shortage > 0) och tak-logiken triggar
 *      — "en marknad som aldrig svälter är en marknad som aldrig testats"
 */

describe("M3 — test:shock", () => {
  it("halverad spannmålsproduktion → priset stiger och återhämtar sig (§6)", () => {
    const config = createDefaultConfig(1);
    const TICKS = 3000;
    const START = 1000;
    const DURATION = 200;
    const log = runScenario(
      config,
      TICKS,
      makeShockHook({ cityId: "A", good: "grain", scale: 0.5, startTick: START, duration: DURATION }),
    );

    const prices = priceSeries(log, "A", "grain");
    const pre = mean(prices.slice(START - 200, START));
    const peak = Math.max(...prices.slice(START, START + 300));
    const post = mean(prices.slice(-200));

    // 1. Priset stiger märkbart under chocken.
    expect(peak).toBeGreaterThan(pre * 1.5);
    // 2. Priset återhämtar sig till nära ursprungsnivån efteråt.
    expect(Math.abs(post - pre) / pre).toBeLessThan(0.2);
  });

  it("hård chock tömmer lagret → brist uppstår och priset når mot taket", () => {
    const config = createDefaultConfig(1);
    const base = config.basePrices.grain;
    const ceil = base * config.priceCeilFactor;
    const TICKS = 2000;
    const START = 800;
    const DURATION = 200;
    // Stoppa A:s spannmålsproduktion helt. A är spannmålsEXPORTÖR (självförsörjande)
    // så priset kan återhämta sig efteråt — men en total produktionsstopp tömmer
    // bufferten och tvingar fram äkta brist + tak, precis som testet kräver.
    const log = runScenario(
      config,
      TICKS,
      makeShockHook({ cityId: "A", good: "grain", scale: 0, startTick: START, duration: DURATION }),
    );

    const shortWindow = shortageSeries(log, "A", "grain").slice(START, START + DURATION);
    const priceWindow = priceSeries(log, "A", "grain").slice(START, START + DURATION);

    // 3a. Brist uppstår faktiskt (lagret tar slut) — bekräftar att svält kan ske.
    const maxShortage = Math.max(...shortWindow);
    expect(maxShortage).toBeGreaterThan(0);

    // 3b. Tak-logiken triggar: priset drivs upp mot taket.
    const maxPrice = Math.max(...priceWindow);
    expect(maxPrice).toBeGreaterThan(base * 3);
    expect(maxPrice).toBeLessThanOrEqual(ceil + 1e-6);

    // 2. Efter chocken återhämtar sig priset och bristen upphör (A är självförsörjande).
    const post = mean(priceSeries(log, "A", "grain").slice(-200));
    const pre = mean(priceSeries(log, "A", "grain").slice(START - 200, START));
    expect(Math.abs(post - pre) / pre).toBeLessThan(0.2);
    const postShortage = Math.max(...shortageSeries(log, "A", "grain").slice(-200));
    expect(postShortage).toBe(0);
  });
});
