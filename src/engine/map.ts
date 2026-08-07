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
  /**
   * Upplösning (0.15 "Landskapet"): antal celldelningar per hexkant (`k`). Utelämnad/1 =
   * "som förut". Bärs på kartan så de rena skalningsfunktionerna (profileFromHinterland,
   * detourRatio) självjusterar utan att tråda `k` genom varje anrop. k=1 → ingen effekt.
   */
  resolution?: number;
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
  /**
   * Upplösning (0.15 "Landskapet", `k`). Utelämnad/1 = "som förut". k>1 → generatorn sår
   * lika många terräng-/resurskluster i YTA (areaScale/bumps normaliseras med total/k²) och
   * märker kartan med `resolution` så omlands-/grafmått självjusterar. Ekonomiskt inert vid k=1.
   */
  resolution?: number;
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

/**
 * Kartans koordinatkonvention (0.14 "Kartvyn"): ODD-R OFFSET (pointy-top). (col, row)
 * lagras fortfarande radvis (idx = row·width + col) men tolkas nu som OFFSET-koordinater
 * i st.f. axiala (q, r) → fotavtrycket blir en RektANGEL (fyller canvasen), inte en romb.
 * Hexmatematiken (grannar, avstånd) sker i KUB-rymden via offset↔kub-konvertering; bara
 * *vilka* (col, row) som är giltiga och *hur* de projiceras till pixlar ändras. Cellantalet
 * (width × height), radie-semantiken och all logik ovanpå är oförändrade.
 */

/**
 * Offset-grannriktningar (dcol, drow) per radparitet (odd-r, pointy-top). Index 0 = jämn
 * rad, 1 = udda rad. Härledda ur de sex kub-grannriktningarna; hålls som tabell för snabb
 * iteration i generering/pathfinding. Fast ordning → deterministisk (ingen RNG i valet).
 */
const OFFSET_DIRS: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = [
  // jämna rader
  [
    [1, 0],
    [0, -1],
    [-1, -1],
    [-1, 0],
    [-1, 1],
    [0, 1],
  ],
  // udda rader
  [
    [1, 0],
    [1, -1],
    [0, -1],
    [-1, 0],
    [0, 1],
    [1, 1],
  ],
];

function idx(width: number, col: number, row: number): number {
  return row * width + col;
}

function inBounds(map: { width: number; height: number }, col: number, row: number): boolean {
  return col >= 0 && row >= 0 && col < map.width && row < map.height;
}

/** Offset (odd-r) → kub-koordinater. */
export function offsetToCube(col: number, row: number): { x: number; y: number; z: number } {
  const x = col - (row - (row & 1)) / 2;
  const z = row;
  return { x, y: -x - z, z };
}

/** Kub → offset (odd-r). Invers till offsetToCube för heltalskoordinater. */
export function cubeToOffset(x: number, z: number): { col: number; row: number } {
  return { col: x + (z - (z & 1)) / 2, row: z };
}

/** Offset-grannar (col, row) inom kartan — paritetskorrekta rektangel-grannar. */
export function neighbors(map: { width: number; height: number }, col: number, row: number): [number, number][] {
  const out: [number, number][] = [];
  for (const [dc, dr] of OFFSET_DIRS[row & 1]) {
    const nc = col + dc;
    const nr = row + dr;
    if (inBounds(map, nc, nr)) out.push([nc, nr]);
  }
  return out;
}

/**
 * Hex-avstånd i offset-koordinater via kub (0.14): (|dx| + |dy| + |dz|) / 2. Semantiskt
 * identisk hexring-känsla som den tidigare axiala formeln → alla radier (räckvidd,
 * ensamrätt, skörderadie, startskydd) uttrycks fortfarande i hexringar, oförändrat.
 */
export function hexDistance(colA: number, rowA: number, colB: number, rowB: number): number {
  const a = offsetToCube(colA, rowA);
  const b = offsetToCube(colB, rowB);
  return (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z)) / 2;
}

// ---- Pixelgeometri (för UI:t; ren matematik, inget DOM) --------------------

/**
 * Linjär hex-basis-projektion (pointy-top): displacement √3·size·(q + r/2), 1,5·size·r.
 * Används som byggsten för offset-projektionen samt för RIKTNINGSVEKTORER (hex-ringar) —
 * inte längre för cellcentrum (kartan projiceras via offsetToPixel så den fyller rutan).
 */
export function axialToPixel(q: number, r: number, size: number): { px: number; py: number } {
  const px = size * Math.sqrt(3) * (q + r / 2);
  const py = size * 1.5 * r;
  return { px, py };
}

/** Pixel → närmaste hex i hex-basen (kub-avrundning, returnerar kub x=q, z=r). Byggsten. */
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

/**
 * Offset (odd-r) cellcentrum → pixel (0.14 "Kartvyn"). KARTANS PUBLIKA PROJEKTION.
 * Udda rader skjuts en HALV hex åt höger (zigzag) i st.f. axialens KUMULATIVA r/2-skift
 * → rektangulärt fotavtryck, inga tomma triangelhörn i canvasen.
 */
export function offsetToPixel(col: number, row: number, size: number): { px: number; py: number } {
  const px = size * Math.sqrt(3) * (col + 0.5 * (row & 1));
  const py = size * 1.5 * row;
  return { px, py };
}

/** Pixel → närmaste offset-hex (odd-r) via kub-avrundning. Invers till offsetToPixel. */
export function pixelToOffset(px: number, py: number, size: number): { col: number; row: number } {
  const { q, r } = pixelToAxial(px, py, size);
  return cubeToOffset(q, r);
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
 * 0.13 "Hamnar": om `portHexes` ges grindas sjötraverseringen — ett steg mellan VATTEN
 * och LAND tillåts bara när LAND-sidans hex bär en hamn (dess index finns i portHexes).
 * All havshandel måste alltså lägga ut / gå i land i en hamn (Samuels beslut). Vatten↔
 * vatten (segla) och land↔land (gå) är alltid fria. En tom mängd = inga hamnar → sjön
 * helt oanvändbar (bara ren landväg återstår); en ö utan hamn blir onåbar (null).
 * Utelämnad portHexes = 0.12:s abstrakta sjö (alla övergångar fria) — bit-identiskt.
 *
 * Determinism (hård invariant): ingen RNG. Grannar besöks i fast OFFSET_DIRS-ordning och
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
  portHexes?: ReadonlySet<number>,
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
    const curWater = map.tiles[cur].terrain === "water";
    for (const [dq, dr] of OFFSET_DIRS[cr & 1]) {
      const nq = cq + dq;
      const nr = cr + dr;
      if (!inBounds(map, nq, nr)) continue;
      const ni = idx(width, nq, nr);
      if (done[ni]) continue;
      const terrain = map.tiles[ni].terrain;
      const nWater = terrain === "water";
      // 0.13: sjö↔land-övergång bara vid en hamn. LAND-sidans hex måste bära en hamn.
      if (portHexes && curWater !== nWater) {
        const landHex = curWater ? ni : cur;
        if (!portHexes.has(landHex)) continue;
      }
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
    const [dq, dr] = OFFSET_DIRS[cr & 1][Math.floor(rng.next() * 6)];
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
function buildElevation(map: { width: number; height: number }, rng: Rng, resolution = 1): number[] {
  const { width, height } = map;
  const total = width * height;
  const elev = new Array<number>(total).fill(0);
  // Antal bulor skalar med ytan; radie i hex-avstånd. Ytnormalisering (0.15): dela med k²
  // så ANTALET bulor räknas ur den verkliga ytan (total/k²) — annars krymper landformerna
  // i yta när upplösningen höjs. k=1 → total/120 exakt som förut.
  const k2 = resolution * resolution;
  const bumps = Math.max(6, Math.floor(total / (120 * k2)));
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
  const resolution = params.resolution ?? 1;
  const rng = new Rng(seed);
  const map = { width, height };
  const total = width * height;

  // 1. Höjd + hav.
  const elev = buildElevation(map, rng, resolution);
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
  // får FLER kluster, inte bara större — resurstätheten känns lika (§5). Ytnormalisering
  // (0.15): dela med k² så antalet räknas ur den verkliga ytan (total/k²) — annars krymper
  // klustren i yta när upplösningen höjs. k=1 → total/1500 exakt som förut.
  const areaScale = Math.max(1, Math.round(total / (1500 * resolution * resolution)));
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
  return { width, height, tiles, resolution };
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
  // Ytnormalisering (0.15 "Landskapet", primära k²-fällan): skörderadien är × k → fler
  // celler → fler noder. Dela den råa summan så stadens aggregerade omlandsvärde (och därmed
  // produktion/tier-tempo) är OFÖRÄNDRAT vid högre upplösning. NB: en hex-skiva med
  // cell-radie R rymmer A(R)=3R²+3R+1 celler — som INTE är exakt k² gånger fler än basradien
  // (t.ex. R=9 ger 271, inte 9×37=333). Ren ÷k² överkorrigerar därför ~19 %. Vi delar i stället
  // med den EXAKTA skiv-cellkvoten A(R)/A(R₀) (R₀ = R/k = basradien) → aggregatet blir exakt
  // oförändrat. Förankrat: k=1 → R₀=R → faktor 1 (bit-identiskt). Löser spec §9 (normalisering).
  // scoreSites ärver normaliseringen via detta anrop.
  const k = map.resolution ?? 1;
  if (k !== 1) {
    const cellsAtR = 3 * R * R + 3 * R + 1;
    const r0 = R / k;
    const cellsAtR0 = 3 * r0 * r0 + 3 * r0 + 1;
    const factor = cellsAtR0 / cellsAtR;
    for (const g of Object.keys(profile) as Good[]) profile[g] = (profile[g] ?? 0) * factor;
  }
  return profile;
}

/** Räknar resursnoder per typ (för mapgen-sanity och UI-förhandsvisning). */
export function countResources(map: GameMap): Record<Resource, number> {
  const counts: Record<Resource, number> = { grain: 0, fish: 0, timber: 0, stone: 0, ironOre: 0, wool: 0, salt: 0 };
  for (const t of map.tiles) if (t.resource) counts[t.resource]++;
  return counts;
}

/** En sammanhängande flodåra i ordning källa→mynning (hex-index inkl. ev. mynnings-hav). */
export interface RiverPath {
  cells: number[];
}

/**
 * Extraherar flodårorna som ORDNADE polylinjer (0.15 Steg 2 — för slingrande rendering +
 * `test:rivers-meander`). REN funktion, ingen genereringsändring: för varje flod-cell härleds
 * nedströmsgrannen (lägsta höjd bland grannarna, som accumulateFlow) och kedjor byggs från
 * KÄLLOR (flod-celler dit ingen annan flod-cell rinner) längs nedströms tills floden når hav
 * eller slutar. Sista cellen kan vara ett hav (mynning) så åran ansluter visuellt till sjön.
 * Merge-punkter delas av flera kedjor (rendering ok). Deterministisk (ingen RNG).
 */
export function riverPaths(map: GameMap): RiverPath[] {
  const { width } = map;
  const total = width * map.height;
  const downstream = new Int32Array(total).fill(-1);
  const isRiver = (i: number): boolean => map.tiles[i].river;
  // Nedströmsgranne för varje flod-cell = lägsta grannen (hav räknas som utlopp/mynning).
  for (let i = 0; i < total; i++) {
    if (!isRiver(i)) continue;
    const q = i % width;
    const r = Math.floor(i / width);
    let best = -1;
    let bestE = map.tiles[i].elevation;
    for (const [nq, nr] of neighbors(map, q, r)) {
      const ni = idx(width, nq, nr);
      const e = map.tiles[ni].elevation;
      if (e < bestE) {
        bestE = e;
        best = ni;
      }
    }
    downstream[i] = best; // −1 = lokalt minimum; annars flod-cell eller hav (mynning)
  }
  // Källa = flod-cell utan uppström (ingen annan flod-cell rinner in i den).
  const hasUpstream = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    if (isRiver(i) && downstream[i] >= 0 && isRiver(downstream[i])) hasUpstream[downstream[i]] = 1;
  }
  const paths: RiverPath[] = [];
  for (let i = 0; i < total; i++) {
    if (!isRiver(i) || hasUpstream[i]) continue;
    const cells: number[] = [i];
    const seen = new Set<number>([i]);
    let cur = i;
    while (true) {
      const d = downstream[cur];
      if (d < 0 || seen.has(d)) break;
      cells.push(d);
      if (!isRiver(d)) break; // nådde mynning (hav) → ta med slutpunkten och stanna
      seen.add(d);
      cur = d;
    }
    if (cells.length >= 2) paths.push({ cells });
  }
  return paths;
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

/** Tak på omvägskvoten när ett sund blockeras (disconnected = äkta chokepoint). */
const DETOUR_CAP = 8;

/** Vattenhexar som direkt gränsar till någon hex i `cells` (öns "sjöring"). */
function waterRing(map: GameMap, cells: number[]): number[] {
  const { width } = map;
  const seen = new Set<number>();
  const out: number[] = [];
  for (const c of cells) {
    const q = c % width;
    const r = Math.floor(c / width);
    for (const [nq, nr] of neighbors(map, q, r)) {
      const ni = idx(width, nq, nr);
      if (map.tiles[ni].terrain === "water" && !seen.has(ni)) {
        seen.add(ni);
        out.push(ni);
      }
    }
  }
  return out;
}

/**
 * Omvägskvot (§4, arkipelag-anpassad): mäter det bästa KONTROLLERBARA sundet mellan de
 * NÄRMASTE stora öarna. För det par av stora öar vars kuster ligger närmast (kortaste
 * sjöväg mellan deras sjöringar): hitta trängsta hexen (minsta landavstånd) på vägen,
 * blockera en disk kring den, mät om-vägen. Blockering som splittrar → cap (enda
 * passagen = äkta chokepoint). Öppet hav runt om → kvot ≈ 1. Deterministiskt, ingen RNG.
 */
export function detourRatio(map: GameMap): number {
  const { width, height } = map;
  const total = width * height;
  // Stora öar (topp 6 landmassor ≥ 80 celler) → kandidater för ett sund emellan.
  // Ytnormalisering (0.15): cellgränsen skalar × k² (80·k²) så "stor ö" mäts i verklig
  // yta, inte cellantal — annars räknas småöar som stora vid högre upplösning. k=1 → 80.
  const k = map.resolution ?? 1;
  const minLargeCells = 80 * k * k;
  const comps = landmassComponents(map)
    .filter((c) => c.length >= minLargeCells)
    .slice(0, 6);
  if (comps.length < 2) return 1;
  const rings = comps.map((c) => waterRing(map, c));
  const noBlock = new Uint8Array(total);
  // Närmaste ö-paret = minsta sjöavstånd mellan ringar (mest sannolikt ett sund).
  let bestI = -1;
  let bestJ = -1;
  let bestDist = Infinity;
  let bestFirst: { dist: number; path: number[] } | null = null;
  for (let i = 0; i < comps.length; i++) {
    if (rings[i].length === 0) continue;
    for (let j = i + 1; j < comps.length; j++) {
      if (rings[j].length === 0) continue;
      const f = seaBFS(map, rings[i], new Set(rings[j]), noBlock);
      if (f && f.dist < bestDist) {
        bestDist = f.dist;
        bestI = i;
        bestJ = j;
        bestFirst = f;
      }
    }
  }
  if (!bestFirst || bestI < 0) return 1;
  // Trängsta punkten på vägen = minsta avståndet till land.
  const ld = landDistanceField(map);
  let choke = bestFirst.path[0];
  let narrowest = Infinity;
  for (const h of bestFirst.path) {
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
  const second = seaBFS(map, rings[bestI], new Set(rings[bestJ]), blocked);
  if (!second) return DETOUR_CAP; // enda passagen mellan öarna → äkta chokepoint
  return Math.min(DETOUR_CAP, second.dist / Math.max(1, bestFirst.dist));
}

/** Form- och storleksstatistik för en landmassa (0.12b). */
export interface LandmassStat {
  /** Antal celler (yta). */
  size: number;
  /** Omkrets: antal cellkanter mot hav/utanför kartan. */
  perimeter: number;
  /**
   * Formens oregelbundenhet: omkrets / √yta (skalinvariant). En perfekt cirkel har ~3.5;
   * organiska, flikiga öar ligger klart högre → mått på "naturlig form", inte cirkel.
   */
  roughness: number;
}

/**
 * Statistik per landmassa (0.12b arkipelag): storlek + form-oregelbundenhet. Störst först.
 * Används för att mäta att kartan har MÅNGA STORA öar med NATURLIGA (icke-cirkulära) former.
 */
export function landmassStats(map: GameMap): LandmassStat[] {
  const { width } = map;
  const out: LandmassStat[] = [];
  for (const cells of landmassComponents(map)) {
    let perimeter = 0;
    for (const c of cells) {
      const q = c % width;
      const r = Math.floor(c / width);
      // Varje riktning som INTE leder till en landhex (hav eller utanför kartan) = kant.
      let landN = 0;
      for (const [nq, nr] of neighbors(map, q, r)) {
        if (map.tiles[idx(width, nq, nr)].terrain !== "water") landN++;
      }
      perimeter += 6 - landN;
    }
    const size = cells.length;
    out.push({ size, perimeter, roughness: perimeter / Math.sqrt(size) });
  }
  return out;
}

/**
 * Höjdfält för sjö-arketypen (0.12b arkipelag-omtag): ORGANISKT fBm-värdesbrus —
 * staplade oktaver av bilinjärt interpolerat slumpbrus (smoothstep) → naturliga,
 * oregelbundna landformer (MÅNGA öar av varierande form), inte cirklar. En mild kubisk
 * kantavtoning håller ramen mot hav så öar inte kapas av kanten. Deterministisk (rng).
 */
function smoothStep(t: number): number {
  return t * t * (3 - 2 * t);
}

function buildArchipelagoElevation(map: { width: number; height: number }, rng: Rng, resolution = 1): number[] {
  const { width, height } = map;
  const total = width * height;
  const elev = new Float64Array(total);
  // Oktaver: stor cellstorlek = stora landmassor; mindre = kust-detalj. Amplituden
  // avtar per oktav (fBm). Grundfrekvensen vald så att MÅNGA separata öar (inte en enda
  // sammanhängande kontinent) uppstår när havsnivån skär mellan brustopparna.
  const minDim = Math.min(width, height);
  const octaves = [
    { cell: Math.max(9, minDim / 9), amp: 1.0 },
    { cell: Math.max(6, minDim / 16), amp: 0.62 },
    { cell: Math.max(3.5, minDim / 28), amp: 0.36 },
    { cell: Math.max(2.5, minDim / 46), amp: 0.2 },
  ];
  // 0.15 Steg 2: extra hög-frekventa fBm-oktaver ger FLIKIGARE kust (sub-hex-detalj) på den
  // finkorniga kartan. GATEAT k>1 → de konsumerar rng bara då → k=1-kartan är BIT-IDENTISK
  // (hård invariant). Små amplituder → makroformerna (öar/sund) rörs inte, bara kustranden.
  if (resolution > 1) {
    octaves.push({ cell: Math.max(2, minDim / 72), amp: 0.13 });
    octaves.push({ cell: Math.max(2, minDim / 115), amp: 0.07 });
  }
  for (const oc of octaves) {
    const gw = Math.ceil(width / oc.cell) + 2;
    const gh = Math.ceil(height / oc.cell) + 2;
    const grid = new Float64Array(gw * gh);
    for (let i = 0; i < grid.length; i++) grid[i] = rng.next();
    for (let r = 0; r < height; r++) {
      for (let q = 0; q < width; q++) {
        const gx = q / oc.cell;
        const gy = r / oc.cell;
        const x0 = Math.floor(gx);
        const y0 = Math.floor(gy);
        const tx = smoothStep(gx - x0);
        const ty = smoothStep(gy - y0);
        const v00 = grid[y0 * gw + x0];
        const v10 = grid[y0 * gw + x0 + 1];
        const v01 = grid[(y0 + 1) * gw + x0];
        const v11 = grid[(y0 + 1) * gw + x0 + 1];
        const top = v00 + (v10 - v00) * tx;
        const bot = v01 + (v11 - v01) * tx;
        elev[idx(width, q, r)] += oc.amp * (top + (bot - top) * ty);
      }
    }
  }
  // Mild kant-avtoning (kubisk) → hav vid ramen, öar kapas inte av kartkanten. Hålls
  // svag så land INTE koncentreras till en central klump (arkipelag, ej en kontinent).
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const maxEdge = Math.max(cx, cy);
  for (let r = 0; r < height; r++) {
    for (let q = 0; q < width; q++) {
      const edge = Math.max(Math.abs(q - cx) / maxEdge, Math.abs(r - cy) / maxEdge);
      elev[idx(width, q, r)] *= Math.max(0, 1 - Math.pow(edge, 4) * 0.35);
    }
  }
  // Normalisera 0..1.
  let max = 0;
  let min = Infinity;
  for (const v of elev) {
    if (v > max) max = v;
    if (v < min) min = v;
  }
  const range = max - min || 1;
  const out = new Array<number>(total);
  for (let i = 0; i < total; i++) out[i] = (elev[i] - min) / range;
  return out;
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
 * Sjö-generator (0.12 "Sundet", arkipelag-omtag 0.12b). MÅNGA stora öar av NATURLIGA,
 * varierande former via fBm-brus (inga cirklar, ingen carvad kanal). Straiten mellan
 * närliggande stora öar uppstår NATURLIGT; grafmåtten (detourRatio m.fl.) väljer den
 * karta som både har ett kontrollerbart sund och en organisk arkipelag. Pipeline:
 * fBm-höjd → hav → slät kust → kust → floder → öar (klassisk markIslands: störst =
 * fastland, resten = grundningsbara öar) → terräng-blobbar → resurser. Deterministisk.
 */
export function generateSeaMap(seed: number, params: MapGenParams): GameMap {
  const { width, height, waterFraction, forestFraction, hillsFraction, mountainFraction, resourceDensity } = params;
  const resolution = params.resolution ?? 1;
  const rng = new Rng(seed);
  const map = { width, height };
  const total = width * height;

  // 1. Organiskt fBm-höjdfält → hav.
  const elev = buildArchipelagoElevation(map, rng, resolution);
  const seaLevel = seaLevelForFraction(elev, waterFraction);
  const water: boolean[] = new Array(total);
  for (let i = 0; i < total; i++) water[i] = elev[i] <= seaLevel;

  // 2. Slät kust (erodera 1-hexs nubbar/insjöar; bevarar breda sund mellan öarna).
  smoothCoast(map, water, 1);

  // 3. Kust: landhex som gränsar till hav.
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

  // 4. Floder (samma flödesackumulering som 0.6).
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

  // 5. Öar: klassisk komponentanalys → största massan = fastland, ALLA övriga = öar
  // (grundningsbara via scoreSites includeIslands). MÅNGA stora öar (arkipelag).
  const island = markIslands(map, water);

  // 6. Terräng-blobbar (berg/kullar/skog) + 7. resurser — 0.11 oförändrat.
  const terrain: Terrain[] = new Array(total);
  for (let i = 0; i < total; i++) terrain[i] = water[i] ? "water" : "plain";
  const seedBlobs = (kind: Terrain, fraction: number, blobCount: number) => {
    const cells = Math.floor(total * fraction);
    if (cells <= 0) return;
    const per = Math.max(1, Math.floor(cells / blobCount));
    for (let b = 0; b < blobCount; b++) growBlob(terrain, water, map, rng, kind, per);
  };
  const areaScale = Math.max(1, Math.round(total / (1500 * resolution * resolution)));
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
  return { width, height, tiles, resolution };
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
  // Upplösning (0.15 "Landskapet"): materialisera kartan på EN plats. k>1 → fler celler per
  // ytenhet. Fast karta (utan mapSizing): skala width/height × k. Med mapSizing skalas ytan
  // via baseArea/perPlayerArea × k² (i createMapConfig) → mapSizeForPlayers ger dimensioner × k.
  const k = Math.max(1, Math.floor(config.mapResolution ?? 1));
  params.resolution = k;
  const sizing = config.mapSizing;
  if (!sizing) {
    if (k !== 1) {
      params.width *= k;
      params.height *= k;
    }
    return generateMap(config.seed, params);
  }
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

// ---- Sjö-arketyp: grafmått som regenereringsvillkor (§4) --------------------

/** Grafmått-villkor som sjö-generatorn (arkipelag) regenererar tills de klaras (§4). */
export interface SeaShapeConstraints {
  /** Kräv minst denna omvägskvot på ≥1 passage (ett kontrollerbart sund bland öarna). */
  minDetourRatio: number;
  /** Kustandel-intervall (låg = kontinental, hög = skärgård). */
  coastFractionMin: number;
  coastFractionMax: number;
  /** Antal landmassor ≥ largeLandmassMinCells som krävs (MÅNGA stora öar). */
  minLargeLandmasses: number;
  /** Cellgräns för att en landmassa ska räknas som "stor". */
  largeLandmassMinCells: number;
  /** Min medel-oregelbundenhet (omkrets/√yta) för de stora öarna → NATURLIGA former, ej cirklar. */
  minLargeIslandRoughness: number;
}

/** Resultat av en balanserad sjö-generering (grafmått för telemetri/tester). */
export interface BalancedSeaMap extends BalancedMap {
  detourRatio: number;
  coastFraction: number;
  largeLandmasses: number;
  meanRoughness: number;
}

/**
 * Genererar en sjö-karta (arkipelag) med grafmåtten (§4) som regenereringsvillkor: kräver
 * ≥1 kontrollerbart sund (omvägskvot), kustandel i intervall, MÅNGA stora öar med
 * NATURLIGA former (oregelbundenhet) OCH N×spelare dugliga startlägen (öar inräknade).
 * Klaras inte alla → nästa seed-inkrement (som 0.6:s generateBalancedMap). Ger upp efter
 * maxRegenAttempts → bästa försöket (flest dugliga, sedan högst omvägskvot). Deterministisk.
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
    const stats = landmassStats(map);
    const largeStats = stats.filter((s) => s.size >= constraints.largeLandmassMinCells);
    const large = largeStats.length;
    const meanRoughness = large > 0 ? largeStats.reduce((a, s) => a + s.roughness, 0) / large : 0;
    const candidate: BalancedSeaMap = {
      map,
      seed: s,
      attempts: attempt + 1,
      viableStarts: viable,
      scoreRatio,
      detourRatio: ratio,
      coastFraction: cf,
      largeLandmasses: large,
      meanRoughness,
    };
    const passes =
      viable >= need &&
      ratio >= constraints.minDetourRatio &&
      cf >= constraints.coastFractionMin &&
      cf <= constraints.coastFractionMax &&
      large >= constraints.minLargeLandmasses &&
      meanRoughness >= constraints.minLargeIslandRoughness;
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
