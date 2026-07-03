/**
 * Kartmodul (prototyp 0.4 "Grundaren").
 *
 * Procedurgenererad 2D-grid från seed (determinism som resten av kärnan). Terräng
 * i klustrade blobbar; resursnoder följer terrängen (spannmål på slätt, timmer i
 * skog, malm i berg). Ojämnheten är poängen: bra lägen ska finnas och vara olika
 * bra, så VAR-beslutet får tyngd. Ren data — inga DOM-beroenden.
 */
import { Rng } from "./rng";
import type { Good, GoodMap } from "./types";

/** Terrängtyper. Vatten är barriär i 0.4 (sjöfart väntar på 0.5+). */
export type Terrain = "plain" | "forest" | "mountain" | "water";

/** Råvarunoder. Malm (ore) föder verktygssmide → tools i produktionsprofilen. */
export type Resource = "grain" | "timber" | "ore";

/** En ruta på kartan. */
export interface Tile {
  terrain: Terrain;
  /** Resursnod på rutan, annars null. */
  resource: Resource | null;
}

/** Hela kartan. Rutor lagras radvis: index = y × width + x. */
export interface GameMap {
  width: number;
  height: number;
  tiles: Tile[];
}

/** Parametrar för kartgenerering (procedurgenererad från seed). */
export interface MapGenParams {
  width: number;
  height: number;
  /** Andel av rutorna som blir vatten (barriär). */
  waterFraction: number;
  /** Andel som blir skog. */
  forestFraction: number;
  /** Andel som blir berg. */
  mountainFraction: number;
  /** Sannolikhet att en resurskompatibel ruta bär en resursnod. */
  resourceDensity: number;
}

/** Fast avkastning per resursnod och tick (grov balans, tuna ej). */
export const RESOURCE_YIELD: Record<Resource, { good: Good; amount: number }> = {
  grain: { good: "grain", amount: 6 },
  timber: { good: "timber", amount: 4 },
  ore: { good: "tools", amount: 3 },
};

/** Vilken resurs en terrängtyp kan bära (vatten: ingen). */
const TERRAIN_RESOURCE: Record<Terrain, Resource | null> = {
  plain: "grain",
  forest: "timber",
  mountain: "ore",
  water: null,
};

function idx(map: { width: number }, x: number, y: number): number {
  return y * map.width + x;
}

/**
 * Sår och växer en organisk blob av `terrain` via slumpvandring. Deterministiskt
 * givet rng-sekvensen. Blobbar klustrar terräng (och därmed resurser) naturligt.
 */
function growBlob(
  tiles: Terrain[],
  width: number,
  height: number,
  rng: Rng,
  terrain: Terrain,
  targetCount: number,
): void {
  if (targetCount <= 0) return;
  const startX = Math.floor(rng.next() * width);
  const startY = Math.floor(rng.next() * height);
  const frontier: [number, number][] = [[startX, startY]];
  tiles[startY * width + startX] = terrain;
  let placed = 1;
  const dirs: [number, number][] = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  // Attempt-tak: om frontier är "instängd" (alla grannar redan satta/utanför) gör
  // inget framsteg → bryt hellre än att snurra oändligt. Deterministiskt.
  let attempts = 0;
  const maxAttempts = targetCount * 8 + 64;
  while (placed < targetCount && frontier.length > 0 && attempts < maxAttempts) {
    attempts++;
    // Välj en slumpmässig frontier-ruta och en slumpmässig grannriktning.
    const fi = Math.floor(rng.next() * frontier.length);
    const [cx, cy] = frontier[fi];
    const [dx, dy] = dirs[Math.floor(rng.next() * 4)];
    const nx = cx + dx;
    const ny = cy + dy;
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
    const ni = ny * width + nx;
    if (tiles[ni] === terrain) continue;
    tiles[ni] = terrain;
    frontier.push([nx, ny]);
    placed++;
    // Krymp frontier ibland så blobben inte växer oändligt från en punkt.
    if (frontier.length > 64) frontier.splice(0, 32);
  }
}

/**
 * Genererar en deterministisk karta. Terräng sås som blobbar (vatten, berg, skog
 * i tur; senare skriver över tidigare), resten är slätt. Resursnoder placeras på
 * terrängkompatibla rutor med `resourceDensity` sannolikhet.
 */
export function generateMap(seed: number, params: MapGenParams): GameMap {
  const { width, height, waterFraction, forestFraction, mountainFraction, resourceDensity } = params;
  const rng = new Rng(seed);
  const total = width * height;
  const terrainGrid: Terrain[] = new Array(total).fill("plain");

  // Blob-antal per typ: fördela målytan på flera blobbar för spridda kluster.
  const seedBlobs = (terrain: Terrain, fraction: number, blobCount: number) => {
    const cells = Math.floor(total * fraction);
    if (cells <= 0) return;
    const per = Math.max(1, Math.floor(cells / blobCount));
    for (let b = 0; b < blobCount; b++) growBlob(terrainGrid, width, height, rng, terrain, per);
  };
  // Ordning: vatten först, sedan berg, sedan skog (skog vinner överlapp → mer timmer).
  seedBlobs("water", waterFraction, 4);
  seedBlobs("mountain", mountainFraction, 4);
  seedBlobs("forest", forestFraction, 5);

  const tiles: Tile[] = new Array(total);
  for (let i = 0; i < total; i++) {
    const terrain = terrainGrid[i];
    const candidate = TERRAIN_RESOURCE[terrain];
    const resource = candidate && rng.next() < resourceDensity ? candidate : null;
    tiles[i] = { terrain, resource };
  }
  return { width, height, tiles };
}

/** Euklidiskt avstånd mellan två rutor. */
export function tileDistance(x1: number, y1: number, x2: number, y2: number): number {
  const dx = x1 - x2;
  const dy = y1 - y2;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Produktionsprofil för en stad grundad på (x, y): summan av avkastningen från
 * alla resursnoder inom skörderadien H (euklidiskt). Malm → tools. Geografin
 * skapar specialisering och interdependens automatiskt (0.3-läxan: självförsörjning
 * = död handel; kartgenereringen gör självförsörjande lägen sällsynta).
 */
export function profileFromHinterland(map: GameMap, x: number, y: number, harvestRadius: number): Partial<GoodMap> {
  const profile: Partial<GoodMap> = {};
  const r = harvestRadius;
  const minX = Math.max(0, Math.floor(x - r));
  const maxX = Math.min(map.width - 1, Math.ceil(x + r));
  const minY = Math.max(0, Math.floor(y - r));
  const maxY = Math.min(map.height - 1, Math.ceil(y + r));
  for (let ty = minY; ty <= maxY; ty++) {
    for (let tx = minX; tx <= maxX; tx++) {
      if (tileDistance(x, y, tx, ty) > r) continue;
      const res = map.tiles[idx(map, tx, ty)].resource;
      if (!res) continue;
      const { good, amount } = RESOURCE_YIELD[res];
      profile[good] = (profile[good] ?? 0) + amount;
    }
  }
  return profile;
}

/** Räknar resursnoder per typ (för mapgen-sanity och UI-förhandsvisning). */
export function countResources(map: GameMap): Record<Resource, number> {
  const counts: Record<Resource, number> = { grain: 0, timber: 0, ore: 0 };
  for (const t of map.tiles) if (t.resource) counts[t.resource]++;
  return counts;
}
