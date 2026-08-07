import { describe, it, expect } from "vitest";
import { createMapConfig } from "../config";
import { resolveMap, landmassStats, riverPaths, landmassComponents, hexDistance } from "../map";
import type { GameMap, Terrain } from "../map";

/**
 * 0.15 "Landskapet" — Steg 2 (organisk generering), Fas 2-tester (spec §7).
 *
 * Bevisar att den spelbara sjökartan LÄSES SOM ETT LANDSKAP, inte ett bräde:
 *  - kustlinjen är FLIKIG (organisk fBm-form, långt ifrån en cirkel),
 *  - floderna SLINGRAR (sammanhängande åror källa→mynning, sinuositet > rak linje),
 *  - terrängen är KOHERENT (skog/kullar/berg i kluster, inte utspritt brus).
 *
 * Testerna mäter EGENSKAPER hos den befintliga genereringen (ingen k=1-ändring — de
 * organiska gen-tilläggen är gateade till k>1, k=1 förblir bit-identiskt). Kör på den
 * balanserade sjökartan (createMapConfig(..., { dynamics, distance, ports })).
 */

const SEEDS = [1, 2, 3];

// Sjökartan är dyr att generera (regenereringsloop) → memoisera per (seed, resolution).
// Determinism gör caching säker (samma seed → samma karta).
const _cache = new Map<string, GameMap>();
function seaMap(seed: number, resolution = 1): GameMap {
  const key = `${seed}:${resolution}`;
  let m = _cache.get(key);
  if (!m) {
    m = resolveMap(createMapConfig(seed, { dynamics: true, distance: true, ports: true, resolution }))!;
    _cache.set(key, m);
  }
  return m;
}

describe("0.15 Steg 2 — organisk karta (Fas 2)", () => {
  it("test:coastline-flikighet — stora öar har flikig (icke-cirkulär) kustlinje", () => {
    // roughness = omkrets/√yta. En perfekt cirkel ≈ 3.5; flikiga, organiska öar ligger
    // klart högre. Vi kräver att den STÖRSTA landmassan per seed är tydligt över en cirkel.
    for (const seed of SEEDS) {
      const map = seaMap(seed);
      const stats = landmassStats(map);
      const largest = stats[0];
      expect(largest.size, `seed ${seed}: största landmassa liten`).toBeGreaterThan(150);
      expect(largest.roughness, `seed ${seed}: kustlinje ${largest.roughness.toFixed(2)} för slät`).toBeGreaterThan(6);
    }
  });

  it("test:rivers-meander — floder bildar slingrande åror (källa→mynning), inte blobbar", () => {
    // Meandring är en egenskap hos den FINKORNIGA kartan (k>1) — på en grov k=1-karta blir
    // öarna små och floderna korta/raka. Kör därför på k=2 (finare dränering + extra oktaver).
    for (const seed of SEEDS) {
      const map = seaMap(seed, 2);
      const paths = riverPaths(map);
      expect(paths.length, `seed ${seed}: inga flodåror`).toBeGreaterThan(0);
      const sinuosityOf = (cells: number[]): number => {
        const src = cells[0];
        const mouth = cells[cells.length - 1];
        const straight = hexDistance(
          src % map.width,
          Math.floor(src / map.width),
          mouth % map.width,
          Math.floor(mouth / map.width),
        );
        return (cells.length - 1) / Math.max(1, straight);
      };
      // Minst en riktig kanal (flera celler).
      const longest = paths.reduce((a, b) => (b.cells.length > a.cells.length ? b : a));
      expect(longest.cells.length, `seed ${seed}: längsta flod för kort`).toBeGreaterThanOrEqual(5);
      // Minst EN tillräckligt lång flod SLINGRAR: cell-längd > rak hex-sträcka (sinuositet > 1).
      const meandering = paths.filter((p) => p.cells.length >= 4).map((p) => sinuosityOf(p.cells));
      const maxSin = meandering.length ? Math.max(...meandering) : 0;
      expect(maxSin, `seed ${seed}: ingen flod slingrar (max sinuositet ${maxSin.toFixed(2)})`).toBeGreaterThan(1.15);
    }
  });

  it("test:terrain-coherence — skog/kullar/berg ligger i kluster, inte utspritt brus", () => {
    // Blob-genererad terräng → de flesta celler av en typ gränsar till minst en granne av
    // samma typ. Utspritt brus skulle ge nästan bara isolerade celler. Kräv hög andel
    // "grannade" celler över de klustrade terrängtyperna.
    const clustered: Terrain[] = ["forest", "hills", "mountain"];
    for (const seed of SEEDS) {
      const map = seaMap(seed);
      const { width, height } = map;
      let total = 0;
      let withSameNeighbor = 0;
      for (let r = 0; r < height; r++) {
        for (let q = 0; q < width; q++) {
          const t = map.tiles[r * width + q].terrain;
          if (!clustered.includes(t)) continue;
          total++;
          let same = false;
          for (const [dq, dr] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
            [1, 1],
            [-1, -1],
          ] as const) {
            const nq = q + dq;
            const nr = r + dr;
            if (nq < 0 || nr < 0 || nq >= width || nr >= height) continue;
            if (map.tiles[nr * width + nq].terrain === t) {
              same = true;
              break;
            }
          }
          if (same) withSameNeighbor++;
        }
      }
      const coherence = total > 0 ? withSameNeighbor / total : 0;
      expect(total, `seed ${seed}: ingen klustrad terräng`).toBeGreaterThan(0);
      expect(coherence, `seed ${seed}: terräng-koherens ${coherence.toFixed(2)} för låg (utspritt)`).toBeGreaterThan(0.6);
    }
  });

  it("determinism — samma seed ger identisk kust/flod/terräng-statistik", () => {
    for (const seed of SEEDS) {
      const a = seaMap(seed);
      const b = resolveMap(createMapConfig(seed, { dynamics: true, distance: true, ports: true }))!;
      expect(landmassComponents(a).length).toBe(landmassComponents(b).length);
      expect(riverPaths(a).length).toBe(riverPaths(b).length);
    }
  });
});
