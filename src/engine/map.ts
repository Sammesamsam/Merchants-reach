/**
 * Kartmodul (prototyp 0.6 "Kartan").
 *
 * Migrerad från fyrkantsgrid → HEX (axial-koordinater q, r). Motiv (designdoc §12):
 * uniforma grannar, radier blir rena hexringar, naturliga flod-/kustkanter. För att
 * hålla migrationen liten lagras hexarna fortfarande radvis (index = r × width + q)
 * och positioner bär (q, r) i fälten {x, y} — bara avståndsfunktionen och renderingen
 * byter geometri.
 *
 * Genereringspipeline (Azgaar-*inspirerad*, inte -implementerad):
 *   höjd → hav (kustlinje) → floder → öar → terräng/resurser i kluster.
 *
 * Mekaniskt (H4): vatten är billig transport. Kust- och flodhexar ger "vattentillgång"
 * → handelsleder mellan sådana lägen fraktas rabatterat (se engine.ts). Kustlägen och
 * flodmynningar blir därför mätbart bättre lägen, inte bara vackrare pixlar.
 *
 * Ren data — inga DOM-beroenden. Deterministisk: samma seed → exakt samma karta.
 */
import { Rng } from "./rng";
import type { Good, GoodMap } from "./types";
import type { SimConfig } from "./types";

/** Terrängtyper. Vatten (hav) är barriär; sjöfart som vara väntar (utanför scope).
 * Kullar (hills) är fristående blobbar (inte bara bård runt berg): måttlig malm/sten + får. */
export type Terrain = "plain" | "forest" | "hills" | "mountain" | "water";

/**
 * Råvarunoder (0.11 "Resurserna"). Berg ger `ironOre`/`stone` (RÅvaror) — INTE färdiga
 * verktyg (berg-buggen fixad). `tools` blir ett förädlat steg längre fram.
 * Får (`wool`) ger både ull och stapelmat (§3).
 */
export type Resource = "grain" | "fish" | "timber" | "stone" | "ironOre" | "wool" | "salt";

/** En hex på kartan. */
export interface Tile {
  terrain: Terrain;
  /** Resursnod på hexen, annars null. */
  resource: Resource | null;
  /** Rikedom (yield-multiplikator) för noden: 0 om ingen nod, annars ≈ 0.4/1.0/2.0. */
  richness: number;
  /** Höjdvärde 0..1 (genereringsartefakt; bär hav/berg/floder). */
  elevation: number;
  /** Landhex som gränsar till hav → billig sjötransport ut. */
  coast: boolean;
  /** Flod rinner genom hexen (landhex) → billig flodtransport. */
  river: boolean;
  /** Landhex som tillhör en icke-fastlands-landmassa (ö). Kuliss tills sjöfart finns. */
  island: boolean;
}

/** Hela kartan. Hexar lagras radvis i axial-koordinater: index = r × width + q. */
export interface GameMap {
  width: number;
  height: number;
  tiles: Tile[];
}

/** Parametrar för kartgenerering (procedurgenererad från seed). */
export interface MapGenParams {
  width: number;
  height: number;
  /** Målandel hexar som blir hav (barriär). Havsnivån väljs så andelen träffas. */
  waterFraction: number;
  /** Andel av alla hexar som blir skog (blobbar på land → timmerkluster). */
  forestFraction: number;
  /** Andel av alla hexar som blir kullar (fristående blobbar → måttlig malm/sten + får). */
  hillsFraction: number;
  /** Andel av alla hexar som blir berg (blobbar på land → rika malm-/stenkluster). */
  mountainFraction: number;
  /** Sannolikhet att en resurskompatibel hex bär en resursnod. */
  resourceDensity: number;
  /**
   * Kartarketyp (0.12 "Sundet"). Utelämnad/"classic" = 0.6-generatorn (en dominerande
   * landmassa, edge-falloff). "seAsia" = få stora massor + äkta sund + öar i kedjor
   * (SE-Asien-arketyp, §12). Sea-arketypen körs bara i distansfrakt-läget (gatad).
   */
  archetype?: "classic" | "seAsia";
}

/** Rikedomsband (yield-multiplikator). Berg = rika, stora noder; skog/gräsland = magra
 * enstaka bumlingar; salt = sällsynt men rikt (§3). */
export const RICHNESS = { mager: 0.4, normal: 1.0, rik: 2.0 } as const;

/**
 * Avkastning per resursnod och tick vid richness=1 (grov balans, tuna ej). En nod kan
 * ge ett BUNT av varor — fårnoden ger både ull och stapelmat (§3). Multipliceras med
 * `Tile.richness` i produktionsprofilen. Berg ger `ironOre`/`stone` (råvaror), inte tools.
 */
export const RESOURCE_YIELD: Record<Resource, Partial<GoodMap>> = {
  grain: { grain: 6 },
  fish: { fish: 5 },
  timber: { timber: 4 },
  stone: { stone: 4 },
  ironOre: { ironOre: 3 },
  wool: { wool: 3, grain: 2 },
  salt: { salt: 2 },
};

/** En resursmöjlighet på en terräng: resurs, relativ vikt och rikedomsband. */
interface ResourceOption {
  resource: Resource;
  weight: number;
  richness: number;
}

/**
 * Viktad resurstabell per terräng (ersätter 1:1-mappningen). Berg = rik malm/sten;
 * kullar = måttlig malm/sten + får; skog = timmer + enstaka mager sten; gräsland =
 * spannmål + får + enstaka mager sten. Salt är sällsynt men rikt. Fisk läggs på
 * kusthexar separat (COAST_RESOURCE).
 */
const TERRAIN_RESOURCES: Record<Terrain, ResourceOption[]> = {
  plain: [
    { resource: "grain", weight: 6, richness: RICHNESS.normal },
    { resource: "wool", weight: 2, richness: RICHNESS.normal },
    { resource: "stone", weight: 1, richness: RICHNESS.mager },
    { resource: "salt", weight: 0.3, richness: RICHNESS.rik },
  ],
  forest: [
    { resource: "timber", weight: 7, richness: RICHNESS.normal },
    { resource: "stone", weight: 1, richness: RICHNESS.mager },
  ],
  hills: [
    { resource: "ironOre", weight: 3, richness: RICHNESS.normal },
    { resource: "stone", weight: 3, richness: RICHNESS.normal },
    { resource: "wool", weight: 2, richness: RICHNESS.normal },
  ],
  mountain: [
    { resource: "ironOre", weight: 4, richness: RICHNESS.rik },
    { resource: "stone", weight: 3, richness: RICHNESS.rik },
    { resource: "salt", weight: 0.3, richness: RICHNESS.rik },
  ],
  water: [],
};

/** Kustnära resurs (fiske) — läggs på kusthexar oavsett landterräng. */
const COAST_RESOURCE: ResourceOption = { resource: "fish", weight: 5, richness: RICHNESS.normal };

/** Väljer en resursmöjlighet viktat ur listan. Förbrukar exakt ett rng.next()-anrop. */
function pickResource(options: ResourceOption[], rng: Rng): ResourceOption | null {
  if (options.length === 0) return null;
  let total = 0;
  for (const o of options) total += o.weight;
  let roll = rng.next() * total;
  for (const o of options) {
    roll -= o.weight;
    if (roll <= 0) return o;
  }
  return options[options.length - 1];
}

/** De sex axial-grannriktningarna för en hex (q, r). */
const HEX_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
];

function idx(width: number, q: number, r: number): number {
  return r * width + q;
}

function inBounds(map: { width: number; height: number }, q: number, r: number): boolean {
  return q >= 0 && r >= 0 && q < map.width && r < map.height;
}

/** Axial-grannar (q, r) inom kartan. */
export function neighbors(map: { width: number; height: number }, q: number, r: number): [number, number][] {
  const out: [number, number][] = [];
  for (const [dq, dr] of HEX_DIRS) {
    const nq = q + dq;
    const nr = r + dr;
    if (inBounds(map, nq, nr)) out.push([nq, nr]);
  }
  return out;
}

/**
 * Hex-avstånd i axial-koordinater (designdoc §12 punkt 1):
 *   (|dq| + |dq+dr| + |dr|) / 2
 * Ersätter det euklidiska tileDistance från 0.4. Alla radier (räckvidd, ensamrätt,
 * skörderadie, startskydd) uttrycks nu i hexringar.
 */
export function hexDistance(q1: number, r1: number, q2: number, r2: number): number {
  const dq = q1 - q2;
  const dr = r1 - r2;
  return (Math.abs(dq) + Math.abs(dq + dr) + Math.abs(dr)) / 2;
}

// ---- Pixelgeometri (för UI:t; ren matematik, inget DOM) --------------------

/** Axial (q, r) → pixelcentrum för en pointy-top-hex med "radie" size. */
export function axialToPixel(q: number, r: number, size: number): { px: number; py: number } {
  const px = size * Math.sqrt(3) * (q + r / 2);
  const py = size * 1.5 * r;
  return { px, py };
}

/** Pixel → närmaste axial-hex (cube-avrundning). Invers till axialToPixel. */
export function pixelToAxial(px: number, py: number, size: number): { q: number; r: number } {
  const qf = ((Math.sqrt(3) / 3) * px - (1 / 3) * py) / size;
  const rf = ((2 / 3) * py) / size;
  // Cube-avrundning: runda x,z,y=−x−z och korrigera den med störst avvikelse.
  const x = qf;
  const z = rf;
  const y = -x - z;
  let rx = Math.round(x);
  let ry = Math.round(y);
  let rz = Math.round(z);
  const dx = Math.abs(rx - x);
  const dy = Math.abs(ry - y);
  const dz = Math.abs(rz - z);
  if (dx > dy && dx > dz) rx = -ry - rz;
  else if (dy > dz) ry = -rx - rz;
  else rz = -rx - ry;
  return { q: rx, r: rz };
}

// ---- Sträckkostnad / pathfinding (0.12 "Sundet", §1) -----------------------

/** Resultat av en billigaste-väg-sökning mellan två hexar (0.12). */
export interface PathResult {
  /** Σ terrainStepCost för varje INTRÄTT hex (per lastenhet). Startsteget betalas ej. */
  cost: number;
  /** Σ terrainStepTime för varje inträtt hex (tickar, avrundas av kärnan). */
  time: number;
  /** Hex-index i ordning (från → till), inklusive start och mål. */
  path: number[];
  /** Antal vattensteg längs vägen (för isWaterRoute / UI-färgning). */
  waterSteps: number;
}

/**
 * Billigaste väg mellan två hexar (Dijkstra) med per-terräng-stegkostnad (0.12 §1).
 * Kostnaden att TRÄDA IN i en hex ges av stepCost[terräng]; startrutan betalas inte.
 * Vatten billigast → "vatten är billigt" faller ut ur geografin, inte ur en flagga.
 *
 * Determinism (hård invariant): ingen RNG. Grannar besöks i fast HEX_DIRS-ordning och
 * kön bryter lika kostnad på HEX-INDEX (aldrig slump) → samma seed ger identisk väg.
 * Returnerar null om målet är onåbart (bör inte hända på en sammanhängande karta).
 */
export function findPath(
  map: GameMap,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  stepCost: Record<Terrain, number>,
  stepTime: Record<Terrain, number>,
): PathResult | null {
  const { width, height } = map;
  if (!inBounds(map, fromX, fromY) || !inBounds(map, toX, toY)) return null;
  const total = width * height;
  const start = idx(width, fromX, fromY);
  const goal = idx(width, toX, toY);
  const dist = new Float64Array(total).fill(Infinity);
  const time = new Float64Array(total).fill(0);
  const prev = new Int32Array(total).fill(-1);
  const done = new Uint8Array(total);
  dist[start] = 0;

  // Binär min-heap på (dist, index). Index-tie-break håller sökningen deterministisk.
  const heap: number[] = [start];
  const heapDist: number[] = [0];
  const less = (a: number, b: number): boolean => {
    if (heapDist[a] !== heapDist[b]) return heapDist[a] < heapDist[b];
    return heap[a] < heap[b];
  };
  const swap = (a: number, b: number) => {
    const hn = heap[a];
    heap[a] = heap[b];
    heap[b] = hn;
    const hd = heapDist[a];
    heapDist[a] = heapDist[b];
    heapDist[b] = hd;
  };
  const push = (node: number, d: number) => {
    heap.push(node);
    heapDist.push(d);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (less(i, p)) {
        swap(i, p);
        i = p;
      } else break;
    }
  };
  const pop = (): number => {
    const topNode = heap[0];
    const last = heap.length - 1;
    swap(0, last);
    heap.pop();
    heapDist.pop();
    let i = 0;
    const n = heap.length;
    while (true) {
      const l = 2 * i + 1;
      const r = 2 * i + 2;
      let smallest = i;
      if (l < n && less(l, smallest)) smallest = l;
      if (r < n && less(r, smallest)) smallest = r;
      if (smallest === i) break;
      swap(i, smallest);
      i = smallest;
    }
    return topNode;
  };

  while (heap.length > 0) {
    const cur = pop();
    if (done[cur]) continue;
    done[cur] = 1;
    if (cur === goal) break;
    const cq = cur % width;
    const cr = Math.floor(cur / width);
    for (const [dq, dr] of HEX_DIRS) {
      const nq = cq + dq;
      const nr = cr + dr;
      if (!inBounds(map, nq, nr)) continue;
      const ni = idx(width, nq, nr);
      if (done[ni]) continue;
      const terrain = map.tiles[ni].terrain;
      const nd = dist[cur] + stepCost[terrain];
      if (nd < dist[ni]) {
        dist[ni] = nd;
        time[ni] = time[cur] + stepTime[terrain];
        prev[ni] = cur;
        push(ni, nd);
      }
    }
  }

  if (!Number.isFinite(dist[goal])) return null;
  // Rekonstruera vägen och räkna vattensteg.
  const path: number[] = [];
  let node = goal;
  while (node !== -1) {
    path.push(node);
    if (node === start) break;
    node = prev[node];
  }
  path.reverse();
  let waterSteps = 0;
  for (let i = 1; i < path.length; i++) {
    if (map.tiles[path[i]].terrain === "water") waterSteps++;
  }
  return { cost: dist[goal], time: time[goal], path, waterSteps };
}

// ---- Generering ------------------------------------------------------------

/**
 * Sår och växer en organisk blob av `terrain` via slumpvandring över LAND (hoppar
 * över hav). Deterministiskt givet rng-sekvensen. Blobbar klustrar terräng (och
 * därmed resurser) naturligt. Startpunkter som hamnar på hav kasseras (nytt försök).
 */
function growBlob(
  tiles: Terrain[],
  water: boolean[],
  map: { width: number; height: number },
  rng: Rng,
  terrain: Terrain,
  targetCount: number,
): void {
  if (targetCount <= 0) return;
  const { width } = map;
  // Hitta en landstartpunkt (deterministiskt, med tak).
  let startQ = -1;
  let startR = -1;
  for (let tries = 0; tries < 32; tries++) {
    const q = Math.floor(rng.next() * width);
    const r = Math.floor(rng.next() * map.height);
    if (!water[idx(width, q, r)]) {
      startQ = q;
      startR = r;
      break;
    }
  }
  if (startQ < 0) return;
  const frontier: [number, number][] = [[startQ, startR]];
  tiles[idx(width, startQ, startR)] = terrain;
  let placed = 1;
  let attempts = 0;
  const maxAttempts = targetCount * 8 + 64;
  while (placed < targetCount && frontier.length > 0 && attempts < maxAttempts) {
    attempts++;
    const fi = Math.floor(rng.next() * frontier.length);
    const [cq, cr] = frontier[fi];
    const [dq, dr] = HEX_DIRS[Math.floor(rng.next() * 6)];
    const nq = cq + dq;
    const nr = cr + dr;
    if (!inBounds(map, nq, nr)) continue;
    const ni = idx(width, nq, nr);
    if (water[ni]) continue; // väx bara över land
    if (tiles[ni] === terrain) continue;
    tiles[ni] = terrain;
    frontier.push([nq, nr]);
    placed++;
    if (frontier.length > 64) frontier.splice(0, 32);
  }
}

/**
 * Bygger ett höjdfält 0..1: staplade radiella "höjdbulor" (deterministiskt från rng)
 * plus en kantavtoning som drar ner höjden mot kartkanten → hav samlas vid kanterna
 * och naturliga öar/kustlinjer uppstår.
 */
function buildElevation(map: { width: number; height: number }, rng: Rng): number[] {
  const { width, height } = map;
  const total = width * height;
  const elev = new Array<number>(total).fill(0);
  // Antal bulor skalar med ytan; radie i hex-avstånd.
  const bumps = Math.max(6, Math.floor(total / 120));
  const centers: { q: number; r: number; amp: number; rad: number }[] = [];
  for (let b = 0; b < bumps; b++) {
    centers.push({
      q: Math.floor(rng.next() * width),
      r: Math.floor(rng.next() * height),
      amp: 0.5 + rng.next() * 0.8,
      rad: Math.min(width, height) * (0.15 + rng.next() * 0.25),
    });
  }
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const maxEdge = Math.max(cx, cy);
  for (let r = 0; r < height; r++) {
    for (let q = 0; q < width; q++) {
      let h = 0;
      for (const c of centers) {
        const d = hexDistance(q, r, c.q, c.r);
        if (d < c.rad) h += c.amp * (1 - d / c.rad);
      }
      // Kantavtoning: håll höjden nere nära kanten (sund/öar/kust vid ramen).
      const edge = Math.max(Math.abs(q - cx) / maxEdge, Math.abs(r - cy) / maxEdge);
      const falloff = 1 - Math.pow(edge, 3) * 0.9;
      elev[idx(width, q, r)] = Math.max(0, h * falloff);
    }
  }
  // Normalisera till 0..1.
  let max = 0;
  for (const v of elev) if (v > max) max = v;
  if (max > 0) for (let i = 0; i < total; i++) elev[i] /= max;
  return elev;
}

/** Havsnivå-tröskel så att ~waterFraction av hexarna hamnar under (deterministiskt). */
function seaLevelForFraction(elev: number[], waterFraction: number): number {
  const sorted = [...elev].sort((a, b) => a - b);
  const k = Math.min(sorted.length - 1, Math.max(0, Math.floor(waterFraction * sorted.length)));
  return sorted[k];
}

/**
 * Flödesackumulering för floder: varje landhex bidrar 1 enhet vatten som rinner till
 * sin lägsta granne (nedför gradienten). Hexar med hög ackumulerad flöde = flodkanaler.
 * Returnerar flöde per hex + nedströmsgranne-index (−1 om lokalt minimum).
 */
function accumulateFlow(
  map: { width: number; height: number },
  elev: number[],
  water: boolean[],
): { flow: number[]; downstream: number[] } {
  const { width } = map;
  const total = width * map.height;
  const flow = new Array<number>(total).fill(0);
  const downstream = new Array<number>(total).fill(-1);
  // Ordna landhexar efter fallande höjd → bearbeta uppifrån och ner.
  const land: number[] = [];
  for (let i = 0; i < total; i++) if (!water[i]) land.push(i);
  land.sort((a, b) => elev[b] - elev[a]);
  // Förberäkna nedströmsgranne (lägsta grannen om lägre än hexen själv).
  for (const i of land) {
    const q = i % width;
    const r = Math.floor(i / width);
    let bestI = -1;
    let bestE = elev[i];
    for (const [nq, nr] of neighbors(map, q, r)) {
      const ni = idx(width, nq, nr);
      if (elev[ni] < bestE) {
        bestE = elev[ni];
        bestI = ni;
      }
    }
    downstream[i] = bestI;
    flow[i] += 1;
  }
  // Ackumulera nedför i höjdordning (källa → mynning).
  for (const i of land) {
    const d = downstream[i];
    if (d >= 0 && !water[d]) flow[d] += flow[i];
  }
  return { flow, downstream };
}

/** Sammanhängande landkomponenter (hex-grannskap). Största = fastland; övriga = öar. */
function markIslands(map: { width: number; height: number }, water: boolean[]): boolean[] {
  const { width } = map;
  const total = width * map.height;
  const comp = new Array<number>(total).fill(-1);
  const sizes: number[] = [];
  let next = 0;
  for (let i = 0; i < total; i++) {
    if (water[i] || comp[i] >= 0) continue;
    const id = next++;
    let size = 0;
    const stack = [i];
    comp[i] = id;
    while (stack.length) {
      const cur = stack.pop()!;
      size++;
      const q = cur % width;
      const r = Math.floor(cur / width);
      for (const [nq, nr] of neighbors(map, q, r)) {
        const ni = idx(width, nq, nr);
        if (!water[ni] && comp[ni] < 0) {
          comp[ni] = id;
          stack.push(ni);
        }
      }
    }
    sizes.push(size);
  }
  // Största komponenten = fastland.
  let mainland = -1;
  let best = -1;
  for (let id = 0; id < sizes.length; id++) {
    if (sizes[id] > best) {
      best = sizes[id];
      mainland = id;
    }
  }
  const island = new Array<boolean>(total).fill(false);
  for (let i = 0; i < total; i++) {
    if (!water[i] && comp[i] !== mainland) island[i] = true;
  }
  return island;
}

/**
 * Genererar en deterministisk hex-karta. Pipeline: höjd → hav (kustlinje) → floder →
 * öar → terräng (berg ur höjd, skog ur blobbar) → resurser i kluster.
 */
export function generateMap(seed: number, params: MapGenParams): GameMap {
  const { width, height, waterFraction, forestFraction, hillsFraction, mountainFraction, resourceDensity } = params;
  const rng = new Rng(seed);
  const map = { width, height };
  const total = width * height;

  // 1. Höjd + hav.
  const elev = buildElevation(map, rng);
  const seaLevel = seaLevelForFraction(elev, waterFraction);
  const water: boolean[] = new Array(total);
  for (let i = 0; i < total; i++) water[i] = elev[i] <= seaLevel;

  // 2. Kust: landhex som gränsar till hav.
  const coast: boolean[] = new Array(total).fill(false);
  for (let r = 0; r < height; r++) {
    for (let q = 0; q < width; q++) {
      const i = idx(width, q, r);
      if (water[i]) continue;
      for (const [nq, nr] of neighbors(map, q, r)) {
        if (water[idx(width, nq, nr)]) {
          coast[i] = true;
          break;
        }
      }
    }
  }

  // 3. Floder: flödesackumulering; topp-percentilen av flödet blir flodkanaler.
  const { flow } = accumulateFlow(map, elev, water);
  const landFlows: number[] = [];
  for (let i = 0; i < total; i++) if (!water[i]) landFlows.push(flow[i]);
  const river: boolean[] = new Array(total).fill(false);
  if (landFlows.length > 0) {
    const sorted = [...landFlows].sort((a, b) => a - b);
    // Topp ~6 % av landet efter flöde → floder (robust: ger alltid några kanaler).
    const cut = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.94))];
    const threshold = Math.max(cut, 3);
    for (let i = 0; i < total; i++) if (!water[i] && flow[i] >= threshold) river[i] = true;
  }

  // 4. Öar (kuliss tills sjöfart finns).
  const island = markIslands(map, water);

  // 5. Terräng: vatten → water; berg och skog i BLOBBAR på land (flera kluster
  // spridda över kartan → varje resurs finns på flera håll, som 0.4). Blob-ansatsen
  // (inte "högsta landet = berg") håller ore/timmer distribuerade så komplementära
  // stadstriader finns i flera regioner — geography-matters/contested-balansen bevaras.
  const terrain: Terrain[] = new Array(total);
  for (let i = 0; i < total; i++) terrain[i] = water[i] ? "water" : "plain";
  const seedBlobs = (kind: Terrain, fraction: number, blobCount: number) => {
    const cells = Math.floor(total * fraction);
    if (cells <= 0) return;
    const per = Math.max(1, Math.floor(cells / blobCount));
    for (let b = 0; b < blobCount; b++) growBlob(terrain, water, map, rng, kind, per);
  };
  // Berg först, sedan kullar (fristående), sedan skog (skog vinner överlapp → mer timmer).
  // Blob-ANTALET skalar med kartytan (~1 uppsättning per 1500 hexar) så större kartor
  // får FLER kluster, inte bara större — resurstätheten känns lika (§5).
  const areaScale = Math.max(1, Math.round(total / 1500));
  seedBlobs("mountain", mountainFraction, 4 * areaScale);
  seedBlobs("hills", hillsFraction, 4 * areaScale);
  seedBlobs("forest", forestFraction, 5 * areaScale);

  // 6. Resurser: viktad resurstabell per terräng (+ fisk på kust). resourceDensity
  // grindar om hexen bär en nod alls; pickResource väljer resurs+rikedom viktat.
  const tiles: Tile[] = new Array(total);
  for (let i = 0; i < total; i++) {
    const t = terrain[i];
    const options = coast[i] ? [...TERRAIN_RESOURCES[t], COAST_RESOURCE] : TERRAIN_RESOURCES[t];
    let resource: Resource | null = null;
    let richness = 0;
    if (options.length > 0 && rng.next() < resourceDensity) {
      const pick = pickResource(options, rng);
      if (pick) {
        resource = pick.resource;
        richness = pick.richness;
      }
    }
    tiles[i] = {
      terrain: t,
      resource,
      richness,
      elevation: elev[i],
      coast: coast[i],
      river: river[i],
      island: island[i],
    };
  }
  return { width, height, tiles };
}

/**
 * Har hexen (q, r) vattentillgång? = kust eller flod. Städer på sådana hexar får
 * billiga sjö-/flodleder ut (H4). Utanför kartan/på hav = false.
 */
export function hasWaterAccess(map: GameMap, q: number, r: number): boolean {
  if (!inBounds(map, q, r)) return false;
  const t = map.tiles[idx(map.width, q, r)];
  return t.coast || t.river;
}

/**
 * Produktionsprofil för en stad grundad på (q, r): summan av avkastningen från alla
 * resursnoder inom skörderadien H (hexringar). Malm → tools. Geografin skapar
 * specialisering och interdependens automatiskt (0.3-läxan).
 */
export function profileFromHinterland(map: GameMap, q: number, r: number, harvestRadius: number): Partial<GoodMap> {
  const profile: Partial<GoodMap> = {};
  const R = harvestRadius;
  const minR = Math.max(0, r - R);
  const maxR = Math.min(map.height - 1, r + R);
  const minQ = Math.max(0, q - R);
  const maxQ = Math.min(map.width - 1, q + R);
  for (let tr = minR; tr <= maxR; tr++) {
    for (let tq = minQ; tq <= maxQ; tq++) {
      if (hexDistance(q, r, tq, tr) > R) continue;
      const tile = map.tiles[idx(map.width, tq, tr)];
      if (!tile.resource) continue;
      const bundle = RESOURCE_YIELD[tile.resource];
      for (const g of Object.keys(bundle) as Good[]) {
        profile[g] = (profile[g] ?? 0) + (bundle[g] ?? 0) * tile.richness;
      }
    }
  }
  return profile;
}

/** Räknar resursnoder per typ (för mapgen-sanity och UI-förhandsvisning). */
export function countResources(map: GameMap): Record<Resource, number> {
  const counts: Record<Resource, number> = { grain: 0, fish: 0, timber: 0, stone: 0, ironOre: 0, wool: 0, salt: 0 };
  for (const t of map.tiles) if (t.resource) counts[t.resource]++;
  return counts;
}

// ---- SE-Asien-arketyp: generator + grafmått (0.12 "Sundet", §2-4) ----------

/** Sammanhängande landkomponenter (index-listor per komponent), störst först. */
export function landmassComponents(map: GameMap): number[][] {
  const { width } = map;
  const total = width * map.height;
  const comp = new Int32Array(total).fill(-1);
  const out: number[][] = [];
  for (let i = 0; i < total; i++) {
    if (map.tiles[i].terrain === "water" || comp[i] >= 0) continue;
    const id = out.length;
    const cells: number[] = [];
    const stack = [i];
    comp[i] = id;
    while (stack.length) {
      const cur = stack.pop()!;
      cells.push(cur);
      const q = cur % width;
      const r = Math.floor(cur / width);
      for (const [nq, nr] of neighbors(map, q, r)) {
        const ni = idx(width, nq, nr);
        if (map.tiles[ni].terrain !== "water" && comp[ni] < 0) {
          comp[ni] = id;
          stack.push(ni);
        }
      }
    }
    out.push(cells);
  }
  out.sort((a, b) => b.length - a.length);
  return out;
}

/** Andel LANDhexar som är kust (gränsar till hav). Lågt = kontinentalt, högt = skärgård. */
export function coastFraction(map: GameMap): number {
  let land = 0;
  let coast = 0;
  for (const t of map.tiles) {
    if (t.terrain === "water") continue;
    land++;
    if (t.coast) coast++;
  }
  return land > 0 ? coast / land : 0;
}

/** Avstånd (hexsteg) från varje hex till närmaste LAND, via multi-källa-BFS. Land = 0. */
function landDistanceField(map: GameMap): Int32Array {
  const { width } = map;
  const total = width * map.height;
  const dist = new Int32Array(total).fill(-1);
  let frontier: number[] = [];
  for (let i = 0; i < total; i++) {
    if (map.tiles[i].terrain !== "water") {
      dist[i] = 0;
      frontier.push(i);
    }
  }
  let d = 0;
  while (frontier.length) {
    const next: number[] = [];
    for (const cur of frontier) {
      const q = cur % width;
      const r = Math.floor(cur / width);
      for (const [nq, nr] of neighbors(map, q, r)) {
        const ni = idx(width, nq, nr);
        if (dist[ni] < 0) {
          dist[ni] = d + 1;
          next.push(ni);
        }
      }
    }
    frontier = next;
    d++;
  }
  return dist;
}

/** Kortaste sjöväg (antal vattensteg) mellan käll- och målringar, med blockerade hexar. */
function seaBFS(map: GameMap, sources: number[], targets: Set<number>, blocked: Uint8Array): { dist: number; path: number[] } | null {
  const { width } = map;
  const total = width * map.height;
  const dist = new Int32Array(total).fill(-1);
  const prev = new Int32Array(total).fill(-1);
  let frontier: number[] = [];
  for (const s of sources) {
    if (blocked[s]) continue;
    if (dist[s] < 0) {
      dist[s] = 0;
      frontier.push(s);
    }
  }
  // Måltest: en källhex kan redan vara en målhex (massorna gränsar till samma vatten).
  for (const s of frontier) if (targets.has(s)) return { dist: 0, path: [s] };
  while (frontier.length) {
    const next: number[] = [];
    for (const cur of frontier) {
      const q = cur % width;
      const r = Math.floor(cur / width);
      for (const [nq, nr] of neighbors(map, q, r)) {
        const ni = idx(width, nq, nr);
        if (map.tiles[ni].terrain !== "water" || blocked[ni] || dist[ni] >= 0) continue;
        dist[ni] = dist[cur] + 1;
        prev[ni] = cur;
        if (targets.has(ni)) {
          const path: number[] = [];
          let node = ni;
          while (node !== -1) {
            path.push(node);
            node = prev[node];
          }
          path.reverse();
          return { dist: dist[ni], path };
        }
        next.push(ni);
      }
    }
    frontier = next;
  }
  return null;
}

/** Tak på omvägskvoten när det enda sundet blockeras (disconnected = äkta chokepoint). */
const DETOUR_CAP = 8;

/**
 * Omvägskvot (§4): kortaste segelbara vägen mellan VÄST- och ÖSTbassängen (kartans
 * västligaste vs östligaste havshex) vs samma väg när sundets smalaste punkt blockeras.
 * Ett äkta sund → hög kvot (omvägen runt massorna är lång eller obefintlig, cap); en
 * öppen kust → kvot ≈ 1. Deterministiskt, ingen RNG. Metoden (§4-not, "förslag, inte
 * låst"): mät sjöresan väst↔öst, hitta trängsta hexen (minsta landavstånd), blockera en
 * disk kring den, mät om-vägen. Kräver ≥2 landmassor (annars finns inget sund att stänga).
 */
export function detourRatio(map: GameMap): number {
  if (landmassComponents(map).length < 2) return 1;
  const { width, height } = map;
  const total = width * height;
  // Väst-/östligaste havshex (bassängernas ytterpunkter). Tie-break: närmast mitthöjd.
  let westCell = -1;
  let eastCell = -1;
  let westQ = Infinity;
  let eastQ = -Infinity;
  const midR = (height - 1) / 2;
  for (let i = 0; i < total; i++) {
    if (map.tiles[i].terrain !== "water") continue;
    const q = i % width;
    const r = Math.floor(i / width);
    if (q < westQ || (q === westQ && Math.abs(r - midR) < Math.abs(Math.floor(westCell / width) - midR))) {
      westQ = q;
      westCell = i;
    }
    if (q > eastQ || (q === eastQ && Math.abs(r - midR) < Math.abs(Math.floor(eastCell / width) - midR))) {
      eastQ = q;
      eastCell = i;
    }
  }
  if (westCell < 0 || eastCell < 0 || westCell === eastCell) return 1;
  const targets = new Set<number>([eastCell]);
  const noBlock = new Uint8Array(total);
  const first = seaBFS(map, [westCell], targets, noBlock);
  if (!first) return 1; // bassängerna är inte sjöförbundna
  // Trängsta punkten på vägen = minsta avståndet till land.
  const ld = landDistanceField(map);
  let choke = first.path[0];
  let narrowest = Infinity;
  for (const h of first.path) {
    if (ld[h] < narrowest) {
      narrowest = ld[h];
      choke = h;
    }
  }
  // Blockera en disk kring chokepointen (radie täcker sundets bredd) och mät om-vägen.
  const blocked = new Uint8Array(total);
  const rad = narrowest + 1;
  const cq = choke % width;
  const cr = Math.floor(choke / width);
  for (let r = 0; r < height; r++) {
    for (let q = 0; q < width; q++) {
      if (hexDistance(q, r, cq, cr) <= rad) blocked[idx(width, q, r)] = 1;
    }
  }
  const second = seaBFS(map, [westCell], targets, blocked);
  if (!second) return DETOUR_CAP; // enda passagen → äkta chokepoint
  return Math.min(DETOUR_CAP, second.dist / Math.max(1, first.dist));
}

/** Tyngdpunkt (q, r) för en landkomponent (medel av hexpositioner). */
function centroidOf(cells: number[], width: number): { q: number; r: number } {
  let sq = 0;
  let sr = 0;
  for (const c of cells) {
    sq += c % width;
    sr += Math.floor(c / width);
  }
  return { q: sq / cells.length, r: sr / cells.length };
}

/**
 * Ö-klustring (§3, H3): ligger öarna i en korridor mellan de två största massorna, eller
 * uniformt spridda? Korridoren = hexar inom `band` från segmentet mellan massornas
 * tyngdpunkter. Returnerar öhexantal, hur många som ligger i korridoren, och korridorens
 * andel av kartan (uniform baslinje). Klustring bevisas av inCorridor/islandCount ≫ andel.
 */
export function islandCorridorStats(map: GameMap, band = 4): { islandCount: number; inCorridor: number; corridorCells: number; totalCells: number } {
  const comps = landmassComponents(map);
  const total = map.width * map.height;
  if (comps.length < 2) return { islandCount: 0, inCorridor: 0, corridorCells: 0, totalCells: total };
  const a = centroidOf(comps[0], map.width);
  const b = centroidOf(comps[1], map.width);
  // Samplade punkter längs segmentet A→B.
  const segLen = Math.max(1, Math.round(hexDistance(Math.round(a.q), Math.round(a.r), Math.round(b.q), Math.round(b.r))));
  const inCorridorHex = (q: number, r: number): boolean => {
    for (let s = 0; s <= segLen; s++) {
      const t = s / segLen;
      const pq = a.q + (b.q - a.q) * t;
      const pr = a.r + (b.r - a.r) * t;
      if (hexDistance(q, r, Math.round(pq), Math.round(pr)) <= band) return true;
    }
    return false;
  };
  let islandCount = 0;
  let inCorridor = 0;
  let corridorCells = 0;
  for (let r = 0; r < map.height; r++) {
    for (let q = 0; q < map.width; q++) {
      const inC = inCorridorHex(q, r);
      if (inC) corridorCells++;
      if (map.tiles[idx(map.width, q, r)].island) {
        islandCount++;
        if (inC) inCorridor++;
      }
    }
  }
  return { islandCount, inCorridor, corridorCells, totalCells: total };
}

/** Cellgräns: landkomponenter mindre än detta flaggas som öar i SE-Asien-arketypen. */
const SEA_ISLAND_MAX_CELLS = 40;

/** Landkomponenter (index-listor, störst först) ur ett water-boolean-fält (under generering). */
function landComponentsFromWater(map: { width: number; height: number }, water: boolean[]): number[][] {
  const { width } = map;
  const total = width * map.height;
  const comp = new Int32Array(total).fill(-1);
  const out: number[][] = [];
  for (let i = 0; i < total; i++) {
    if (water[i] || comp[i] >= 0) continue;
    const id = out.length;
    const cells: number[] = [];
    const stack = [i];
    comp[i] = id;
    while (stack.length) {
      const cur = stack.pop()!;
      cells.push(cur);
      const q = cur % width;
      const r = Math.floor(cur / width);
      for (const [nq, nr] of neighbors(map, q, r)) {
        const ni = idx(width, nq, nr);
        if (!water[ni] && comp[ni] < 0) {
          comp[ni] = id;
          stack.push(ni);
        }
      }
    }
    out.push(cells);
  }
  out.sort((a, b) => b.length - a.length);
  return out;
}

/**
 * Flaggar bara SMÅ landkomponenter (< minMainlandCells) som öar (0.12, §2-3). De 2–3
 * stora massorna förblir grundningsbart fastland (island=false); ökedjan i sundet +
 * strökorn blir öar. Motsats till 0.6:s markIslands (som flaggade allt utom största).
 */
function markSmallIslands(map: { width: number; height: number }, water: boolean[], minMainlandCells: number): boolean[] {
  const { width } = map;
  const total = width * map.height;
  const island = new Array<boolean>(total).fill(false);
  for (const comp of landComponentsFromWater(map, water)) {
    if (comp.length < minMainlandCells) {
      for (const i of comp) island[i] = true;
    }
  }
  return island;
}

/**
 * Höjdfält för SE-Asien-arketypen (§2): EN bred central landmassa som spänner hela
 * höjden vid `centerQ` (centra bortom över/underkant → når ramen), med väst- och
 * östbassäng (öppet hav) på var sida. generateSeaMap CARVAR sedan ett smalt sund tvärs
 * massan → två massor (nord/syd) med en äkta chokepoint mellan väst- och östbassängen.
 * Ibland en tredje mindre massa i en bassäng. Mild brus roughar kusten.
 */
function buildSeaElevation(map: { width: number; height: number }, rng: Rng, centerQ: number): number[] {
  const { width, height } = map;
  const total = width * height;
  const elev = new Array<number>(total).fill(0);
  const radX = width * (0.33 + rng.next() * 0.05);
  const radY = height * (0.62 + rng.next() * 0.05);
  const continents = [{ q: centerQ, r: height * 0.5, radX, radY, amp: 1.1 }];
  // Ibland en tredje mindre massa i väst- eller östbassängen (mer land att bygga på).
  if (rng.next() < 0.5) {
    continents.push({
      q: width * (rng.next() < 0.5 ? 0.1 : 0.9),
      r: height * (0.25 + rng.next() * 0.5),
      radX: width * (0.1 + rng.next() * 0.05),
      radY: height * (0.16 + rng.next() * 0.08),
      amp: 0.95 + rng.next() * 0.15,
    });
  }
  // Brus-bulor (få, mycket milda) för lätt organisk kust. Amplituden hålls under
  // havsnivån i öppet vatten → de roughar bara kust, spretar INTE ut brus-öar (ökedjan
  // i sundet ska dominera ö-bilden, §3 "öar i kedjor, inte strössel").
  const bumps = Math.max(3, Math.floor(total / 620));
  const noise: { q: number; r: number; amp: number; rad: number }[] = [];
  for (let b = 0; b < bumps; b++) {
    noise.push({
      q: rng.next() * width,
      r: rng.next() * height,
      amp: 0.04 + rng.next() * 0.06,
      rad: Math.min(width, height) * (0.05 + rng.next() * 0.05),
    });
  }
  // Approximera pointy-top-hex → kartesiskt för elliptisk kontinentform.
  const toCart = (dq: number, dr: number): { x: number; y: number } => ({ x: dq + dr * 0.5, y: dr * 0.8660254 });
  for (let r = 0; r < height; r++) {
    for (let q = 0; q < width; q++) {
      let h = 0;
      for (const c of continents) {
        const { x, y } = toCart(q - c.q, r - c.r);
        const nd = Math.sqrt((x / c.radX) ** 2 + (y / c.radY) ** 2);
        if (nd < 1) h += c.amp * (1 - nd);
      }
      for (const c of noise) {
        const d = hexDistance(q, r, c.q, c.r);
        if (d < c.rad) h += c.amp * (1 - d / c.rad);
      }
      elev[idx(width, q, r)] = Math.max(0, h);
    }
  }
  let max = 0;
  for (const v of elev) if (v > max) max = v;
  if (max > 0) for (let i = 0; i < total; i++) elev[i] /= max;
  return elev;
}

/**
 * Carvar ett smalt SUND tvärs den centrala landmassan (§2-3): en 2-hexs horisontell
 * vattenkanal vid `straitR` som skär genom landet och kopplar ihop väst- och
 * östbassängen. Det delar massan i NORD + SYD → två grundningsbara massor med ett äkta
 * kontrollerbart sund emellan (blockera det → båda sidor måste segla runt via en bassäng).
 * Sår en liten ökedja mitt i sundet → "ön i sundet" blir spelets hetaste läge (§3).
 * Deterministiskt. Körs EFTER smoothCoast (som annars fyllt den smala kanalen).
 */
function carveStrait(map: { width: number; height: number }, water: boolean[], straitR: number, centerQ: number, rng: Rng): void {
  const { width, height } = map;
  const rr = Math.max(1, Math.min(height - 4, Math.round(straitR)));
  // Kanalen: 3 hexrader tvärs hela bredden → skär genom isthmusen, kopplar bassängerna.
  // Bred nog att rymma en ökedja i MITTraden utan att den nuddar bankerna.
  for (let dr = 0; dr <= 2; dr++) {
    const r = rr + dr;
    for (let q = 0; q < width; q++) water[idx(width, q, r)] = true;
  }
  // Ökedja i sundets mittrad nära centerQ: 4–6 små öar → grundningsbara lägen som
  // kontrollerar passagen. Glest satta (≥2 isär) så segelbart vatten finns emellan och
  // varje ö blir en EGEN liten komponent (flaggas som ö), inte en fastlandsutväxt.
  const midRow = rr + 1;
  const count = 4 + Math.floor(rng.next() * 3);
  const spacing = 2;
  const startQ = Math.round(centerQ - ((count - 1) * spacing) / 2);
  for (let k = 0; k < count; k++) {
    const iq = startQ + k * spacing + (rng.next() < 0.3 ? 1 : 0);
    if (iq < 1 || iq >= width - 1) continue;
    water[idx(width, iq, midRow)] = false; // en ö-hex i kanalens mitt (nuddar ej banken)
  }
}

/**
 * Konservativt majoritetsfilter som slätar kusten: land nästan helt omgivet av hav
 * eroderas bort (uddar/nubbar), hav helt omgivet av land fylls (insjöar). Tröskel 5–6
 * → RÖR INTE flerhexbreda sund (de avsiktliga passagerna bevaras).
 */
function smoothCoast(map: { width: number; height: number }, water: boolean[], passes: number): void {
  const { width } = map;
  const total = width * map.height;
  for (let p = 0; p < passes; p++) {
    const flip: number[] = [];
    for (let i = 0; i < total; i++) {
      const q = i % width;
      const r = Math.floor(i / width);
      const nbrs = neighbors(map, q, r);
      let waterN = 0;
      for (const [nq, nr] of nbrs) if (water[idx(width, nq, nr)]) waterN++;
      const landN = nbrs.length - waterN;
      if (!water[i] && waterN >= 5) flip.push(i); // udde → hav
      else if (water[i] && landN >= 6) flip.push(i); // insjö → land
    }
    for (const i of flip) water[i] = !water[i];
  }
}

/**
 * SE-Asien-generator (0.12 "Sundet", §2-4). Få stora massor + äkta sund + öar i kedjor.
 * Pipeline: kontinent-höjd → hav → slät kust → ökedja i sundet → kust → floder → terräng-
 * blobbar → resurser → markIslands. Terräng-/resurslagret återanvänder 0.11 exakt.
 * Deterministisk: samma seed → samma karta. Öar blir grundningsbara (markIslands flaggar).
 */
export function generateSeaMap(seed: number, params: MapGenParams): GameMap {
  const { width, height, waterFraction, forestFraction, hillsFraction, mountainFraction, resourceDensity } = params;
  const rng = new Rng(seed);
  const map = { width, height };
  const total = width * height;

  // Sundets läge: q-mitten (var isthmusen ligger) + r (var kanalen carvas).
  const centerQ = width * (0.5 + (rng.next() - 0.5) * 0.16);
  const straitR = height * (0.5 + (rng.next() - 0.5) * 0.24);

  // 1. Höjd (en bred central landmassa) + hav.
  const elev = buildSeaElevation(map, rng, centerQ);
  const seaLevel = seaLevelForFraction(elev, waterFraction);
  const water: boolean[] = new Array(total);
  for (let i = 0; i < total; i++) water[i] = elev[i] <= seaLevel;

  // 2. Slät kust (bevarar breda hav) → 3. carva sundet (delar massan → nord/syd + ökedja).
  smoothCoast(map, water, 2);
  carveStrait(map, water, straitR, centerQ, rng);

  // 4. Kust: landhex som gränsar till hav.
  const coast: boolean[] = new Array(total).fill(false);
  for (let r = 0; r < height; r++) {
    for (let q = 0; q < width; q++) {
      const i = idx(width, q, r);
      if (water[i]) continue;
      for (const [nq, nr] of neighbors(map, q, r)) {
        if (water[idx(width, nq, nr)]) {
          coast[i] = true;
          break;
        }
      }
    }
  }

  // 5. Floder (samma flödesackumulering som 0.6).
  const { flow } = accumulateFlow(map, elev, water);
  const landFlows: number[] = [];
  for (let i = 0; i < total; i++) if (!water[i]) landFlows.push(flow[i]);
  const river: boolean[] = new Array(total).fill(false);
  if (landFlows.length > 0) {
    const sorted = [...landFlows].sort((a, b) => a - b);
    const cut = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.94))];
    const threshold = Math.max(cut, 3);
    for (let i = 0; i < total; i++) if (!water[i] && flow[i] >= threshold) river[i] = true;
  }

  // 6. Öar: bara SMÅ landkomponenter flaggas (§2-3). De 2–3 stora massorna är
  // grundningsbart fastland (island=false); ökedjan + strökorn (< tröskel) = öar.
  const island = markSmallIslands(map, water, SEA_ISLAND_MAX_CELLS);

  // 7. Terräng-blobbar (berg/kullar/skog) + 8. resurser — 0.11 oförändrat.
  const terrain: Terrain[] = new Array(total);
  for (let i = 0; i < total; i++) terrain[i] = water[i] ? "water" : "plain";
  const seedBlobs = (kind: Terrain, fraction: number, blobCount: number) => {
    const cells = Math.floor(total * fraction);
    if (cells <= 0) return;
    const per = Math.max(1, Math.floor(cells / blobCount));
    for (let b = 0; b < blobCount; b++) growBlob(terrain, water, map, rng, kind, per);
  };
  const areaScale = Math.max(1, Math.round(total / 1500));
  seedBlobs("mountain", mountainFraction, 4 * areaScale);
  seedBlobs("hills", hillsFraction, 4 * areaScale);
  seedBlobs("forest", forestFraction, 5 * areaScale);

  const tiles: Tile[] = new Array(total);
  for (let i = 0; i < total; i++) {
    const t = terrain[i];
    const options = coast[i] ? [...TERRAIN_RESOURCES[t], COAST_RESOURCE] : TERRAIN_RESOURCES[t];
    let resource: Resource | null = null;
    let richness = 0;
    if (options.length > 0 && rng.next() < resourceDensity) {
      const pick = pickResource(options, rng);
      if (pick) {
        resource = pick.resource;
        richness = pick.richness;
      }
    }
    tiles[i] = { terrain: t, resource, richness, elevation: elev[i], coast: coast[i], river: river[i], island: island[i] };
  }
  return { width, height, tiles };
}

// ---- Storleksformel + garanterade startlägen (§12 punkt 4) -----------------

/** Konfiguration för storlek-som-formel + garanti/sanity-golv vid generering. */
export interface MapSizing {
  /** Basyta (hexar) oavsett spelarantal. */
  baseArea: number;
  /** Ytpåslag per spelare. area ≈ baseArea + perPlayerArea × playerCount. */
  perPlayerArea: number;
  /** Krav: minst N dugliga startlägen PER spelare (annars regenerera). */
  guaranteedStartsPerPlayer: number;
  /** Poängtröskel för att ett läge ska räknas som "dugligt". */
  minStartScore: number;
  /** Sanity-tak: topp-poäng / median-poäng får inte överstiga detta (annars regenerera). */
  maxScoreRatio: number;
  /** Max antal seed-inkrement innan vi ger upp och tar bästa försöket. */
  maxRegenAttempts: number;
}

/** Kartstorlek (width, height) ur spelarantal (grov 4:3-ruta). tuna ej. */
export function mapSizeForPlayers(sizing: MapSizing, playerCount: number): { width: number; height: number } {
  const area = sizing.baseArea + sizing.perPlayerArea * Math.max(1, playerCount);
  const width = Math.max(12, Math.round(Math.sqrt((area * 4) / 3)));
  const height = Math.max(9, Math.round(area / width));
  return { width, height };
}

/**
 * Poängsätter varje LANDhex som ett potentiellt startläge: omlandets råvaruvärde
 * (samma bas som FounderBot) plus en vattenbonus (kust/flod → billiga leder ut, H4).
 * Ren funktion — botarnas platsval och generatorns sanity-golv delar samma måttstock.
 */
export function scoreSites(
  map: GameMap,
  harvestRadius: number,
  basePrices: GoodMap,
  waterBonus = 0.35,
  includeIslands = false,
): { q: number; r: number; score: number }[] {
  const out: { q: number; r: number; score: number }[] = [];
  for (let r = 0; r < map.height; r++) {
    for (let q = 0; q < map.width; q++) {
      const tile = map.tiles[idx(map.width, q, r)];
      if (tile.terrain === "water") continue;
      // Öar är grundningsbara i SE-Asien-arketypen (0.12) — ett kort sjöhopp gör en ö
      // i ett sund till spelets hetaste läge. Klassiska kartor grånar dem fortfarande.
      if (tile.island && !includeIslands) continue;
      const prof = profileFromHinterland(map, q, r, harvestRadius);
      let score = 0;
      for (const g of Object.keys(prof) as (keyof GoodMap)[]) {
        score += (prof[g] ?? 0) * basePrices[g];
      }
      if (score <= 0) continue;
      if (hasWaterAccess(map, q, r)) score *= 1 + waterBonus;
      out.push({ q, r, score });
    }
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

/**
 * Räknar dugliga startlägen: lägen med score ≥ minScore som ligger utanför varandras
 * startskydd (girigt urval i fallande poängordning → maxantal ömsesidigt separerade).
 */
export function countViableStarts(
  sites: { q: number; r: number; score: number }[],
  minScore: number,
  exclusionRadius: number,
): number {
  const chosen: { q: number; r: number }[] = [];
  for (const s of sites) {
    if (s.score < minScore) break; // sorterad fallande → resten är också för låga
    if (chosen.every((c) => hexDistance(s.q, s.r, c.q, c.r) >= exclusionRadius)) {
      chosen.push({ q: s.q, r: s.r });
    }
  }
  return chosen.length;
}

/** Resultat av en balanserad generering (för telemetri/tester). */
export interface BalancedMap {
  map: GameMap;
  seed: number;
  attempts: number;
  viableStarts: number;
  scoreRatio: number;
}

/**
 * Genererar en karta med garanterade startlägen (§12 punkt 4). Skannar kartan med
 * FounderBot-måttstocken; om `dugligaLägen < N × spelarantal` ELLER topp/median-poäng
 * > taket → regenerera med nästa seed-inkrement (deterministiskt: seed, seed+1, …).
 * Ger upp efter maxRegenAttempts och returnerar det BÄSTA försöket (flest dugliga).
 */
export function generateBalancedMap(
  seed: number,
  params: MapGenParams,
  sizing: MapSizing,
  harvestRadius: number,
  basePrices: GoodMap,
  playerCount: number,
  exclusionRadius: number,
): BalancedMap {
  const need = sizing.guaranteedStartsPerPlayer * Math.max(1, playerCount);
  let best: BalancedMap | null = null;
  for (let attempt = 0; attempt < sizing.maxRegenAttempts; attempt++) {
    const s = seed + attempt;
    const map = generateMap(s, params);
    const sites = scoreSites(map, harvestRadius, basePrices);
    const viable = countViableStarts(sites, sizing.minStartScore, exclusionRadius);
    const top = sites.length ? sites[0].score : 0;
    const median = sites.length ? sites[Math.floor(sites.length / 2)].score : 0;
    const ratio = median > 0 ? top / median : Infinity;
    const candidate: BalancedMap = { map, seed: s, attempts: attempt + 1, viableStarts: viable, scoreRatio: ratio };
    if (viable >= need && ratio <= sizing.maxScoreRatio) return candidate;
    // Behåll det försök som klarar golvet bäst (flest dugliga, sedan lägst ratio).
    if (!best || viable > best.viableStarts || (viable === best.viableStarts && ratio < best.scoreRatio)) {
      best = candidate;
    }
  }
  return best!;
}

/**
 * Bygger kartan för en konfiguration (0.6). Kartlöst classic-läge → null. Med
 * mapSizing → storleksformel + garanterade startlägen (deterministisk regenerering);
 * annars fast kartstorlek ur config.map. Engine OCH bot-kontexten anropar denna så de
 * garanterat delar exakt samma karta (annars grundar en bot på ogiltiga hexar).
 */
export function resolveMap(config: SimConfig): GameMap | null {
  if (!config.map) return null;
  const params: MapGenParams = { ...config.map };
  const sizing = config.mapSizing;
  if (!sizing) return generateMap(config.seed, params);
  const players = Math.max(1, config.traders.length);
  const size = mapSizeForPlayers(sizing, players);
  params.width = size.width;
  params.height = size.height;
  const founding = config.founding;
  const harvestRadius = founding?.harvestRadius ?? 3;
  const excl = founding?.exclusionRadius ?? 5;
  // 0.12: SE-Asien-arketypen körs med sina egna grafmått som regenereringsvillkor.
  if (params.archetype === "seAsia" && config.seaShape) {
    return generateBalancedSeaMap(config.seed, params, sizing, config.seaShape, harvestRadius, config.basePrices, players, excl).map;
  }
  return generateBalancedMap(config.seed, params, sizing, harvestRadius, config.basePrices, players, excl).map;
}

// ---- SE-Asien: grafmått som regenereringsvillkor (§4) ----------------------

/** Grafmått-villkor som SE-Asien-generatorn regenererar tills de klaras (§4). */
export interface SeaShapeConstraints {
  /** Kräv minst denna omvägskvot på ≥1 passage (äkta kontrollerbart sund). */
  minDetourRatio: number;
  /** Kustandel-intervall (låg = kontinental, hög = skärgård). */
  coastFractionMin: number;
  coastFractionMax: number;
  /** Antal landmassor ≥ largeLandmassMinCells som krävs (2–3 stora). */
  minLargeLandmasses: number;
  /** Cellgräns för att en landmassa ska räknas som "stor". */
  largeLandmassMinCells: number;
}

/** Resultat av en balanserad SE-Asien-generering (grafmått för telemetri/tester). */
export interface BalancedSeaMap extends BalancedMap {
  detourRatio: number;
  coastFraction: number;
  largeLandmasses: number;
}

/**
 * Genererar en SE-Asien-karta med grafmåtten (§4) som regenereringsvillkor: kräver ≥1
 * kontrollerbart sund (omvägskvot), kustandel i intervall, 2–3 stora massor OCH N×spelare
 * dugliga startlägen (öar inräknade). Klaras inte alla → nästa seed-inkrement (som 0.6:s
 * generateBalancedMap). Ger upp efter maxRegenAttempts → bästa försöket (flest dugliga,
 * sedan högst omvägskvot). Deterministisk.
 */
export function generateBalancedSeaMap(
  seed: number,
  params: MapGenParams,
  sizing: MapSizing,
  constraints: SeaShapeConstraints,
  harvestRadius: number,
  basePrices: GoodMap,
  playerCount: number,
  exclusionRadius: number,
): BalancedSeaMap {
  const need = sizing.guaranteedStartsPerPlayer * Math.max(1, playerCount);
  let best: BalancedSeaMap | null = null;
  for (let attempt = 0; attempt < sizing.maxRegenAttempts; attempt++) {
    const s = seed + attempt;
    const map = generateSeaMap(s, params);
    const sites = scoreSites(map, harvestRadius, basePrices, 0.35, true);
    const viable = countViableStarts(sites, sizing.minStartScore, exclusionRadius);
    const top = sites.length ? sites[0].score : 0;
    const median = sites.length ? sites[Math.floor(sites.length / 2)].score : 0;
    const scoreRatio = median > 0 ? top / median : Infinity;
    const ratio = detourRatio(map);
    const cf = coastFraction(map);
    const comps = landmassComponents(map);
    const large = comps.filter((c) => c.length >= constraints.largeLandmassMinCells).length;
    const candidate: BalancedSeaMap = {
      map,
      seed: s,
      attempts: attempt + 1,
      viableStarts: viable,
      scoreRatio,
      detourRatio: ratio,
      coastFraction: cf,
      largeLandmasses: large,
    };
    const passes =
      viable >= need &&
      ratio >= constraints.minDetourRatio &&
      cf >= constraints.coastFractionMin &&
      cf <= constraints.coastFractionMax &&
      large >= constraints.minLargeLandmasses;
    if (passes) return candidate;
    // Bästa: flest dugliga, sedan högst omvägskvot (behåll det tydligaste sundet).
    if (!best || viable > best.viableStarts || (viable === best.viableStarts && ratio > best.detourRatio)) {
      best = candidate;
    }
  }
  // Villkoren kunde inte klaras inom maxRegenAttempts → bästa försöket. attempts anger
  // hela regenereringsförsöket (för telemetri/test: bevisar att fallbacken slog till).
  best!.attempts = sizing.maxRegenAttempts;
  return best!;
}
