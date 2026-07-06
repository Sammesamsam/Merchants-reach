import { describe, it, expect } from "vitest";
import { generateMap, profileFromHinterland, countResources } from "../map";
import type { MapGenParams } from "../map";

/**
 * test:mapgen (0.4) — kartgenereringen är deterministisk och sund.
 *
 * Samma seed → exakt samma karta (determinism som resten av kärnan). Varje karta
 * har alla tre resurstyperna representerade (ingen karta helt utan spannmål/timmer/
 * malm) och resurserna klustrar snarare än sprids jämnt — bra lägen ska FINNAS och
 * vara olika bra, annars saknar VAR-beslutet tyngd.
 */

const PARAMS: MapGenParams = {
  width: 40,
  height: 30,
  waterFraction: 0.12,
  forestFraction: 0.22,
  hillsFraction: 0.1,
  mountainFraction: 0.18,
  resourceDensity: 0.5,
};

describe("0.4 — test:mapgen (deterministisk, sund resursfördelning)", () => {
  it("samma seed ger identisk karta", () => {
    const a = generateMap(7, PARAMS);
    const b = generateMap(7, PARAMS);
    expect(a.tiles).toEqual(b.tiles);
  });

  it("olika seed ger olika karta", () => {
    const a = generateMap(1, PARAMS);
    const b = generateMap(2, PARAMS);
    expect(a.tiles).not.toEqual(b.tiles);
  });

  it("ingen resurstyp är helt frånvarande (över flera seeds)", () => {
    for (const seed of [1, 2, 3, 7, 42]) {
      const map = generateMap(seed, PARAMS);
      const counts = countResources(map);
      // Grundpelarna ska alltid finnas; berg-råvarorna (ironOre/stone) och får (wool)
      // också. Salt är avsiktligt sällsynt → inte garanterat per seed.
      expect(counts.grain).toBeGreaterThan(0);
      expect(counts.timber).toBeGreaterThan(0);
      expect(counts.ironOre).toBeGreaterThan(0);
      expect(counts.stone).toBeGreaterThan(0);
      expect(counts.wool).toBeGreaterThan(0);
    }
  });

  it("kartan har rätt dimensioner och giltig terräng", () => {
    const map = generateMap(1, PARAMS);
    expect(map.tiles).toHaveLength(PARAMS.width * PARAMS.height);
    const valid = new Set(["plain", "forest", "hills", "mountain", "water"]);
    expect(map.tiles.every((t) => valid.has(t.terrain))).toBe(true);
  });

  it("resurser klustrar (bra lägen finns): omlandsprofiler varierar tydligt", () => {
    const map = generateMap(1, PARAMS);
    // Provtag flera lägen; det bästa spannmålsläget ska ge klart mer än snittet.
    let best = 0;
    let sum = 0;
    let n = 0;
    for (let y = 4; y < map.height - 4; y += 3) {
      for (let x = 4; x < map.width - 4; x += 3) {
        const grain = profileFromHinterland(map, x, y, 4).grain ?? 0;
        best = Math.max(best, grain);
        sum += grain;
        n++;
      }
    }
    const avg = sum / n;
    // Klustring: bästa läget ska ligga rejält över snittet (ojämnheten ÄR poängen).
    expect(best).toBeGreaterThan(avg * 1.5);
  });
});
