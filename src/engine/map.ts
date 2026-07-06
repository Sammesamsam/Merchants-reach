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
): { q: number; r: number; score: number }[] {
  const out: { q: number; r: number; score: number }[] = [];
  for (let r = 0; r < map.height; r++) {
    for (let q = 0; q < map.width; q++) {
      const tile = map.tiles[idx(map.width, q, r)];
      if (tile.terrain === "water" || tile.island) continue;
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
  return generateBalancedMap(config.seed, params, sizing, harvestRadius, config.basePrices, players, excl).map;
}
