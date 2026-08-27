import { describe, expect, it } from "vitest";
import { createDefaultConfig } from "../config";
import { createEngine } from "../engine";
import { analyzeImportDependence, analyzeResourceControl } from "../controlAnalysis";

describe("strategic control analysis", () => {
  it("calculates production shares and ignores unfinished investments", () => {
    const config = createDefaultConfig(1);
    const state = createEngine(config).getState();
    state.cities[0].owner = "player";
    state.cities[1].owner = "rival";
    state.cities[2].owner = "rival";
    state.buildings.push({
      cityId: "A",
      good: "grain",
      ownerId: "player",
      level: 1,
      pendingLevel: 2,
      buildTicksRemaining: 10,
    });

    const analysis = analyzeResourceControl(state, config);
    const player = analysis.byOwner.find((owner) => owner.ownerId === "player")!;
    const rival = analysis.byOwner.find((owner) => owner.ownerId === "rival")!;

    expect(player.amountByGood.grain).toBe(32);
    expect(rival.amountByGood.grain).toBe(12);
    expect(analysis.totalByGood.grain).toBe(44);
    expect(player.shareByGood.grain + rival.shareByGood.grain).toBe(1);
  });

  it("reports shortage as city import pressure", () => {
    const config = createDefaultConfig(1);
    const state = createEngine(config).getState();
    const city = state.cities[0];
    city.owner = "player";
    city.shortage.grain = 7;
    city.shortage.timber = 14;

    const [dependence] = analyzeImportDependence(state, config);

    expect(dependence.cityId).toBe("A");
    expect(dependence.dependenceRatio).toBe(0.75);
    expect(dependence.shortageByGood.grain).toBe(7);
  });
});