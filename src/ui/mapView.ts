/**
 * Kartvy (0.4 "Grundaren"). En självständig vy vid sidan av classic-UI:t: tom
 * karta, informerat startval, grunda 2–3 städer, koppla rutter, se ekonomin leva.
 *
 * Fult är fint — funktion före polish. Canvas för terräng/noder/städer/omland,
 * HTML-paneler för grundnings-förhandsvisning, rutter, byggnader, logg. Dopamin-
 * lagret (+$-floats, toasts, tickande nettoförmögenhet) följer med.
 */

import { MapController, profileLabel, MAP_START_CASH, COLONY_KIND_LABEL } from "./mapGame";
import type { SitePreview } from "./mapGame";
import { GOODS } from "../engine/types";
import type { Good } from "../engine/types";
import type { BuildingKind, CityState, CityTier } from "../engine/types";
import { EXTRACTOR_RESOURCE, REFINER_CHAIN } from "../engine/types";
import type { Terrain, Resource } from "../engine/map";
import { axialToPixel, offsetToPixel, pixelToOffset, riverPaths } from "../engine/map";
import { goodLabel, goodIcon, money } from "./game";
import type { LedgerEvent } from "../telemetry/buildingLedger";

// Hex-rendering (0.6): pointy-top hexar i offset-koordinater. BASE_HEX = omkretsradie
// (centrum→hörn) vid upplösning k=1. Den FAKTISKA cellstorleken HEX = BASE_HEX / k (0.15
// Steg 2) → den finkorniga kartan (k=3) får ~3× mindre celler men samma totala kartstorlek
// i pixlar. Stads-/markörstorleken (MARK) har ett golv så städer syns vid alla k.
const BASE_HEX = 11;
const SQRT3 = Math.sqrt(3);

/** Terrängfärger som RGB-tripplar (0.15 Steg 2): tillåter seedad ljushets-jitter + kust-blend. */
const TERRAIN_RGB: Record<Terrain, [number, number, number]> = {
  water: [39, 80, 107],
  plain: [169, 189, 99],
  forest: [63, 111, 51],
  hills: [154, 157, 90],
  mountain: [138, 135, 146],
};
/** Sandton för mjuk strand (kustceller blandas mot denna). */
const SAND: [number, number, number] = [222, 205, 150];

const TERRAIN_COLOR: Record<Terrain, string> = {
  water: "#27506b",
  plain: "#a9bd63",
  forest: "#3f6f33",
  hills: "#9a9d5a",
  mountain: "#8a8792",
};
const RESOURCE_GLYPH: Record<Resource, string> = {
  grain: "🌾",
  fish: "🐟",
  timber: "🪵",
  stone: "🪨",
  ironOre: "⛏",
  wool: "🐑",
  salt: "🧂",
};

/** Tier-badge (0.7): visuell progression Village → Town → City ovanför staden. */
const TIER_GLYPH: Record<CityTier, string> = { village: "🏠", town: "🏘️", city: "🏛️" };
const TIER_NAME: Record<CityTier, string> = { village: "Village", town: "Town", city: "City" };

/** Colony-byggnadsglyfer (0.16): typ-symbol som ritas på placerad hex. */
const COLONY_GLYPH: Record<BuildingKind, string> = {
  woodCutter: "🪓",
  ironMiner: "⛏️",
  quarry: "🧱",
  farm: "🌾",
  fishery: "🎣",
  brewery: "🍺",
  smelter: "🔥",
  workshop: "🔧",
};
/** Ordning i byggpaletten: extraktorer först, sedan förädling. */
const COLONY_PALETTE: BuildingKind[] = ["farm", "woodCutter", "fishery", "quarry", "ironMiner", "brewery", "smelter", "workshop"];

/**
 * Marknadsfärg (0.8): en deterministisk kulör per huvudmarknad (hub-id). Hubbens
 * ring, dess submarknaders kopplingslinjer och flödespaket delar färg — så det
 * syns direkt VILKEN marknad en stad tillhör.
 */
function marketColor(hubId: string): string {
  let h = 0;
  for (let i = 0; i < hubId.length; i++) h = (h * 31 + hubId.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360}, 68%, 62%)`;
}

interface FloatMsg {
  x: number;
  y: number;
  text: string;
  kind: string;
  born: number;
}

export function mountMapView(root: HTMLElement, seed: number): () => void {
  let controller = new MapController(seed);
  let playing = false;
  let speed = 1;
  let timer: number | undefined;
  let foundMode = true;
  let selectedCity: string | null = null;
  /** Colony-byggläge (0.16): vald byggnadstyp att placera vid nästa kartklick, annars null. */
  let placeKind: BuildingKind | null = null;
  let hover: { x: number; y: number } | null = null;
  let debug = false;
  const floats: FloatMsg[] = [];
  const causalLog: LedgerEvent[] = [];
  let targetNetWorth = controller.netWorth();
  let shownNetWorth = targetNetWorth;
  const dividendAccum = new Map<string, number>();

  // Upplösningsmedveten rendering (0.15 "Landskapet" Steg 2). HEX krymper med kartans k så
  // den finkorniga kartan ryms i samma pixelyta; MARGIN är en k-oberoende ram; MARK (stads-/
  // markörstorlek) har ett golv (9 px) så städer/etiketter syns även vid k=3. Vid k=1 är
  // MARK === HEX === BASE_HEX → oförändrad rendering. Upplösningen är fast för kartläget.
  const RES = controller.map.resolution ?? 1;
  const HEX = BASE_HEX / RES;
  const MARGIN = BASE_HEX * 2;
  const MARK = Math.max(HEX, 9);
  let showGrid = false;

  root.innerHTML = `
    <div class="mv-toolbar">
      <div class="mv-seed">
        <label>Seed <input type="number" id="mv-seed" value="${seed}" /></label>
        <button class="btn" id="mv-newmap">🗺 Ny karta</button>
      </div>
      <div class="mv-play">
        <button class="btn btn-primary" id="mv-playpause">▶ Spela</button>
        <button class="btn" id="mv-step">⏭ Steg</button>
        <span class="mv-speeds" id="mv-speeds">
          <button class="btn speed selected" data-speed="1">1×</button>
          <button class="btn speed" data-speed="2">2×</button>
          <button class="btn speed" data-speed="4">4×</button>
        </span>
      </div>
      <div class="mv-stats">
        <div class="stat"><span class="stat-label">Nettoförmögenhet</span><span class="stat-value" id="mv-networth">—</span></div>
        <div class="stat"><span class="stat-label">Kassa</span><span class="stat-value" id="mv-cash">—</span></div>
        <div class="stat"><span class="stat-label">Dag</span><span class="stat-value" id="mv-day">0</span></div>
        <div class="stat mv-control"><span class="stat-label">Ditt nätverk</span><span class="stat-value" id="mv-control-cities">—</span><span class="stat-sub" id="mv-control-detail"></span><span class="stat-sub" id="mv-control-power"></span></div>
        <div class="stat mv-rival"><span class="stat-label">★ Rivalen</span><span class="stat-value" id="mv-rival-nw">—</span><span class="stat-sub" id="mv-rival-lead"></span></div>
      </div>
      <div class="mv-modes">
        <button class="btn btn-primary" id="mv-found">🏗 Grunda: PÅ</button>
        <button class="btn" id="mv-grid">▦ Rutnät</button>
        <button class="btn" id="mv-debug">🐛 Debug</button>
      </div>
    </div>
    <div class="mv-body">
      <div class="mv-canvas-wrap" id="mv-canvas-wrap">
        <div class="mv-stage" id="mv-stage">
          <canvas id="mv-canvas" width="${canvasDims(controller).w}" height="${canvasDims(controller).h}"></canvas>
          <div class="mv-floats" id="mv-floats"></div>
        </div>
        <div class="mv-zoom" id="mv-zoom">
          <button class="btn" id="mv-zoom-in" title="Zooma in">＋</button>
          <button class="btn" id="mv-zoom-out" title="Zooma ut">－</button>
          <button class="btn" id="mv-zoom-fit" title="Passa in hela kartan">⤢</button>
        </div>
        <div class="mv-rival-event" id="mv-rival-event"></div>
        <div class="mv-legend">
          🌾 spannmål (slätt) · 🪵 timmer (skog) · ⛏ malm→verktyg (berg) · blått = hav ·
          sandig strand = kust · blå slinga = flod · grön ring = omland (skörd) ·
          röd ring = din ensamrätt · lila = rivalen (★) · blå led = vattenrutt (billig frakt) ·
          🏗 stadsläge: klicka egen stad → placera byggnader (blå ring = byggbar radie)        </div>
      </div>
      <aside class="mv-panel">
        <div id="mv-side"></div>
        <h3>Rutter</h3>
        <div id="mv-routes"></div>
        <h3>Logg</h3>
        <div class="log" id="mv-log"></div>
        <section class="mv-debug" id="mv-debug-section" style="display:none">
          <h3>📊 Analys</h3>
          <button class="btn" id="mv-export">⬇ Byggnads-CSV</button>
          <div class="causal-log" id="mv-causal"></div>
        </section>
      </aside>
    </div>
    <div class="toasts" id="mv-toasts"></div>
  `;

  const canvas = root.querySelector<HTMLCanvasElement>("#mv-canvas")!;
  const ctx = canvas.getContext("2d")!;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // Statiskt terränglager (0.15 Steg 2, prestanda): terräng/kust/floder/resurser ändras
  // ALDRIG under spel → rendera EN gång till en offscreen-canvas och blitta (drawImage) per
  // frame. Utan detta ritas ~85k hexpolygoner varje tick vid k=3 → oanvändbart. Görs "smutsig"
  // (staticDirty) vid ny karta eller rutnäts-toggle → renderas om vid nästa drawMap.
  const off = document.createElement("canvas");
  off.width = canvas.width;
  off.height = canvas.height;
  const offctx = off.getContext("2d")!;
  offctx.textAlign = "center";
  offctx.textBaseline = "middle";
  let staticDirty = true;

  function $(id: string): HTMLElement {
    return root.querySelector<HTMLElement>(`#${id}`)!;
  }

  // ---- Zoom & panorering (0.14, rent vy-state) ----------------------------
  // CSS-transform (väg (a) i spec §7): stagen (canvas + floats) skalas/translateras i en
  // overflow-gömd viewport. Klick/hover hit-testar via canvas.getBoundingClientRect() som
  // redan speglar transformen → ingen manuell zoom/pan-avräkning behövs (se tileFromEvent).
  const wrap = $("mv-canvas-wrap");
  const stage = $("mv-stage");
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let dragging = false;
  let dragMoved = false;
  let suppressClick = false;

  function viewportSize(): { w: number; h: number } {
    const r = wrap.getBoundingClientRect();
    return { w: r.width, h: r.height };
  }
  /** Skala som får HELA kartan att rymmas i viewporten (minsta tillåtna zoom = "passa in"). */
  function fitScale(): number {
    const vp = viewportSize();
    if (vp.w === 0 || vp.h === 0 || canvas.width === 0) return 1;
    return Math.min(vp.w / canvas.width, vp.h / canvas.height);
  }
  function applyTransform(): void {
    stage.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
  }
  /** Håll kartan inom viewporten: centrera om den är mindre, annars klampa kanterna. */
  function clampPan(): void {
    const vp = viewportSize();
    const sw = canvas.width * zoom;
    const sh = canvas.height * zoom;
    panX = sw <= vp.w ? (vp.w - sw) / 2 : Math.min(0, Math.max(vp.w - sw, panX));
    panY = sh <= vp.h ? (vp.h - sh) / 2 : Math.min(0, Math.max(vp.h - sh, panY));
  }
  function fitToView(): void {
    zoom = fitScale();
    panX = 0;
    panY = 0;
    clampPan();
    applyTransform();
  }
  /** Zooma mot en viewport-punkt (cx, cy) och håll den punkten stationär (mus-/knapp-zoom). */
  function zoomTo(next: number, cx: number, cy: number): void {
    const min = fitScale();
    const max = Math.max(min * 8, 3);
    const z = Math.max(min, Math.min(max, next));
    const sx = (cx - panX) / zoom;
    const sy = (cy - panY) / zoom;
    zoom = z;
    panX = cx - sx * zoom;
    panY = cy - sy * zoom;
    clampPan();
    applyTransform();
  }
  function zoomAtCenter(factor: number): void {
    const vp = viewportSize();
    zoomTo(zoom * factor, vp.w / 2, vp.h / 2);
  }
  /** Ge viewporten kartans proportioner → kartan fyller kolumnbredden utan tomma band. */
  function syncViewportAspect(): void {
    wrap.style.aspectRatio = `${canvas.width} / ${canvas.height}`;
  }
  syncViewportAspect();

  // ---- Rendering av kartan ------------------------------------------------
  // Pixelcentrum för en hex (offset col=x, row=y) med marginal-offset (0.14: fyller rutan).
  function hexCenter(pos: { x: number; y: number }): { px: number; py: number } {
    const { px, py } = offsetToPixel(pos.x, pos.y, HEX);
    return { px: px + MARGIN, py: py + MARGIN };
  }
  // Bakåtkompatibelt alias: städer/paket ritas på hexcentrum.
  function cityPixel(pos: { x: number; y: number }): { px: number; py: number } {
    return hexCenter(pos);
  }

  // Ritar en pointy-top-hex (spets upp/ner, plana sidor vänster/höger) vid (px, py) på en
  // given canvas-kontext (delas av det statiska lagret och det dynamiska överlägget).
  function hexPathOn(c: CanvasRenderingContext2D, px: number, py: number, radius: number): void {
    c.beginPath();
    for (let i = 0; i < 6; i++) {
      const ang = (Math.PI / 180) * (60 * i - 90);
      const vx = px + radius * Math.cos(ang);
      const vy = py + radius * Math.sin(ang);
      if (i === 0) c.moveTo(vx, vy);
      else c.lineTo(vx, vy);
    }
    c.closePath();
  }
  function hexPath(px: number, py: number, radius: number): void {
    hexPathOn(ctx, px, py, radius);
  }

  // Deterministisk cell-hash (0.15 Steg 2, seedad dekor-jitter) → 0..1. Samma cell ger samma
  // värde varje render → texturen är stabil, inte flimrig, och "stämplas" inte likformigt.
  function cellHash(x: number, y: number): number {
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0;
    h = (h ^ (h >>> 13)) >>> 0;
    return (h % 1000) / 1000;
  }
  const clamp255 = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
  const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
  const JITTER = 11; // ± ljushet per cell (dekor-jitter)

  /**
   * Statiskt terränglager (0.15 Steg 2): renderar kartan som ett LANDSKAP, inte ett bräde.
   *   - hav som slät bakgrund; land som lätt förstorade hexar (sömlöst, inga cellkanter),
   *   - seedad ljushets-jitter per cell → organisk textur (inget ser stämplat ut),
   *   - kustceller blandas mot sand → mjuk strand utan hex-kontur,
   *   - floder som SLINGRANDE kurvor (riverPaths, källa→mynning), inte per-hex-ådror,
   *   - resursglyfer, samt ett TOGGLEBART rutnät (dev). Ritas EN gång (offscreen).
   */
  function renderStaticLayer(octx: CanvasRenderingContext2D): void {
    const map = controller.map;
    octx.clearRect(0, 0, off.width, off.height);
    // 1. Hav som slät bakgrund (öar/sund tecknas av landet ovanpå → inga hav-hexkanter).
    octx.fillStyle = TERRAIN_COLOR.water;
    octx.fillRect(0, 0, off.width, off.height);
    // 2. Land: lätt förstorade hexar (× 1.03 → sömlös tegling) med seedad ljushets-jitter;
    //    kustceller dras mot sand för en mjuk strandbård.
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const t = map.tiles[y * map.width + x];
        if (t.terrain === "water") continue;
        const { px, py } = hexCenter({ x, y });
        let [r, g, b] = TERRAIN_RGB[t.terrain];
        if (t.coast) {
          r = mix(r, SAND[0], 0.28);
          g = mix(g, SAND[1], 0.28);
          b = mix(b, SAND[2], 0.28);
        }
        const j = (cellHash(x, y) - 0.5) * 2 * JITTER;
        octx.fillStyle = `rgb(${clamp255(r + j)},${clamp255(g + j)},${clamp255(b + j)})`;
        hexPathOn(octx, px, py, HEX * 1.03);
        octx.fill();
      }
    }
    // 3. Floder som slingrande kurvor (0.15 Steg 2). Ansluter till mynningen (havet).
    drawRiversOn(octx);
    // 4. Resursglyfer (små; blir läsbara vid inzoomning via CSS-transformen).
    octx.fillStyle = "#10131a";
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const t = map.tiles[y * map.width + x];
        if (!t.resource) continue;
        const { px, py } = hexCenter({ x, y });
        octx.font = `${HEX * 1.15}px serif`;
        octx.fillText(RESOURCE_GLYPH[t.resource], px, py + 0.5);
      }
    }
    // 5. Rutnät (dev-toggle): tunn hex-kontur så man KAN inspektera cellerna vid behov.
    if (showGrid) {
      octx.strokeStyle = "rgba(0,0,0,0.16)";
      octx.lineWidth = 0.4;
      for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
          const { px, py } = hexCenter({ x, y });
          hexPathOn(octx, px, py, HEX);
          octx.stroke();
        }
      }
    }
  }

  /** Ritar flodårorna som mjuka kurvor genom cellcentrumen (kvadratiska via mittpunkter). */
  function drawRiversOn(octx: CanvasRenderingContext2D): void {
    const map = controller.map;
    const paths = riverPaths(map);
    octx.strokeStyle = "rgba(90,170,225,0.9)";
    octx.lineWidth = Math.max(1.2, HEX * 0.5);
    octx.lineCap = "round";
    octx.lineJoin = "round";
    for (const p of paths) {
      if (p.cells.length < 2) continue;
      const pts = p.cells.map((i) => hexCenter({ x: i % map.width, y: Math.floor(i / map.width) }));
      octx.beginPath();
      octx.moveTo(pts[0].px, pts[0].py);
      // Mjuk kurva: dra kvadratiska segment med cellcentrum som kontrollpunkter och
      // mittpunkterna mellan grannar som ändpunkter → åran slingrar utan hörn.
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].px + pts[i + 1].px) / 2;
        const my = (pts[i].py + pts[i + 1].py) / 2;
        octx.quadraticCurveTo(pts[i].px, pts[i].py, mx, my);
      }
      const last = pts[pts.length - 1];
      octx.lineTo(last.px, last.py);
      octx.stroke();
    }
  }

  function drawMap(): void {
    // Rita om det statiska lagret bara när det är smutsigt (ny karta / rutnäts-toggle).
    if (staticDirty) {
      renderStaticLayer(offctx);
      staticDirty = false;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(off, 0, 0);

    const state = controller.state;
    const own = controller.ownCities(state);
    const rivals = controller.rivalCities(state);

    // Aktiva rutter som linjer: vattenleder (billig transport, H4) i blått, land i grått.
    drawRouteLines(controller.playerRoutes(state), own);
    drawRouteLines(controller.rivalRoutes(state), rivals);

    // Marknadstillhörighet (0.8): prickad linje sub → hub i marknadens färg. Ritas
    // UNDER städerna så markörerna ligger överst.
    drawMarketLinks(state.cities);

    // Grundningsläge: ensamrätts-radie runt varje stad + omland/markör vid hover.
    if (foundMode) {
      for (const c of own) {
        if (!c.pos) continue;
        hexRing(c.pos, controller.founding.exclusionRadius, "rgba(220,80,80,0.9)", "rgba(220,80,80,0.10)");
      }
      // Rivalens zoner: huvudstaden radierar den STÖRRE startskyddszonen (lila),
      // övriga städer vanlig ensamrätt — så spelaren ser vart hen INTE får grunda.
      for (const c of rivals) {
        if (!c.pos) continue;
        const r =
          c.isCapital && controller.founding.startExclusionRadius
            ? controller.founding.startExclusionRadius
            : controller.founding.exclusionRadius;
        hexRing(c.pos, r, "rgba(150,110,230,0.9)", "rgba(150,110,230,0.10)");
      }
      if (hover) {
        const preview = controller.previewSite(hover.x, hover.y, state);
        hexRing(hover, controller.founding.harvestRadius, "rgba(120,220,120,0.95)", "rgba(120,220,120,0.10)");
        const { px, py } = hexCenter(hover);
        hexPath(px, py, HEX);
        ctx.fillStyle = preview.valid ? "rgba(120,220,120,0.5)" : "rgba(220,80,80,0.45)";
        ctx.fill();
        ctx.strokeStyle = preview.valid ? "#eaffea" : "#ffdada";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // Colony-byggläge (0.16): markera stadens byggbara radie + hover-rutans giltighet.
    if (!foundMode && placeKind && selectedCity) {
      const sel = own.find((c) => c.id === selectedCity);
      if (sel?.pos) {
        hexRing(sel.pos, controller.buildableRadius(selectedCity), "rgba(120,200,255,0.9)", "rgba(120,200,255,0.08)");
        if (hover) {
          const chk = controller.canPlaceColony(selectedCity, placeKind, hover.x, hover.y);
          const { px, py } = hexCenter(hover);
          hexPath(px, py, HEX);
          ctx.fillStyle = chk.ok ? "rgba(120,220,120,0.5)" : "rgba(220,80,80,0.45)";
          ctx.fill();
          ctx.strokeStyle = chk.ok ? "#eaffea" : "#ffdada";
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }
    }

    // Rivalens städer (0.5): lila markör med annan glyf — visuellt åtskild från egna.
    for (const c of rivals) {
      if (!c.pos) continue;
      const { px, py } = cityPixel(c.pos);
      const isHub = (c.role ?? "hub") === "hub";
      const r = isHub ? MARK * 0.62 : MARK * 0.48;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fillStyle = "#9b6ee8";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#efe6ff";
      ctx.stroke();
      if (isHub) drawMarketRing(px, py, r, c.id);
      ctx.fillStyle = "#efe6ff";
      ctx.font = `bold ${isHub ? MARK : MARK * 0.8}px sans-serif`;
      ctx.fillText(isHub ? "★" : "☆", px, py + 1);
      drawTierLabel(c, px, py);
    }

    // Städer.
    for (const c of own) {
      if (!c.pos) continue;
      const { px, py } = cityPixel(c.pos);
      const isHub = (c.role ?? "hub") === "hub";
      const r = isHub ? MARK * 0.62 : MARK * 0.48;
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fillStyle = c.id === selectedCity ? "#ffd76a" : "#e8b13a";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = c.id === selectedCity ? "#ffffff" : "#7a5a10";
      ctx.stroke();
      // Hub = huvudmarknad: färgad marknadsring. Sub = mindre markör (auto-försörjer hubben).
      if (isHub) drawMarketRing(px, py, r, c.id);
      ctx.fillStyle = "#10131a";
      ctx.font = `bold ${isHub ? MARK : MARK * 0.8}px sans-serif`;
      ctx.fillText(isHub ? "⚑" : "•", px, py + 1);
      drawTierLabel(c, px, py);
      drawPortBadge(c.id, px, py);
    }

    // Paket i transit (ekonomin lever) — egna (guld) + rivalens (lila).
    drawPackages(controller.playerRoutes(state), own, "#ffe08a");
    drawPackages(controller.rivalRoutes(state), rivals, "#c9b3ff");

    // Submarknadsflöden (0.8): varor på väg mellan buffert och pool i marknadsfärg.
    drawSubmarketFlows(state);

    // Colony-byggnader (0.16): typ-glyfer på placerade hexar (ovanpå terräng, under paneler).
    if (controller.colonyEnabled) drawColonyBuildings(state);
  }

  /** Ritar colony-byggnadernas glyfer på kartan (typ + nivå + ev. pågående bygge). */
  function drawColonyBuildings(state: typeof controller.state): void {
    for (const b of controller.colonyBuildings(state)) {
      const { px, py } = hexCenter(b.pos);
      ctx.beginPath();
      ctx.arc(px, py, MARK * 0.5, 0, Math.PI * 2);
      ctx.fillStyle = b.ownerId === "rival" ? "rgba(120,90,180,0.85)" : "rgba(30,38,52,0.85)";
      ctx.fill();
      ctx.font = `${Math.round(MARK * 0.9)}px sans-serif`;
      ctx.fillText(COLONY_GLYPH[b.kind], px, py + 1);
      if (b.buildTicksRemaining > 0) {
        // Pågående bygge: streckad ring.
        ctx.save();
        ctx.strokeStyle = "rgba(255,224,138,0.95)";
        ctx.lineWidth = 2;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.arc(px, py, MARK * 0.62, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (b.level > 0) {
        // Nivå-punkter under glyfen.
        ctx.fillStyle = "#ffe08a";
        ctx.font = `bold ${Math.round(MARK * 0.55)}px sans-serif`;
        ctx.fillText("•".repeat(b.level), px, py + MARK * 0.92);
      }
    }
  }

  /** Marknadsring runt en hub: signalerar "huvudmarknad" i marknadens kulör. */
  function drawMarketRing(px: number, py: number, r: number, hubId: string): void {
    ctx.beginPath();
    ctx.arc(px, py, r + 3, 0, Math.PI * 2);
    ctx.strokeStyle = marketColor(hubId);
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }

  /** Hamn-glyf (0.13): ⚓ nedanför staden, storleksgraderad (kaj → hamn → storhamn). */
  function drawPortBadge(cityId: string, px: number, py: number): void {
    const port = controller.playerPort(cityId);
    if (!port || port.level < 1) return;
    ctx.fillStyle = "#7fd0ff";
    ctx.font = `${MARK * (0.6 + 0.18 * port.level)}px sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText("⚓", px + MARK * 0.75, py + MARK * 0.75);
  }

  /** Prickad kopplingslinje sub → hub i marknadens färg (0.8). */
  function drawMarketLinks(cities: readonly CityState[]): void {
    for (const c of cities) {
      if (!c.pos || (c.role ?? "hub") === "hub") continue;
      const hub = cities.find((x) => x.id === (c.marketId ?? c.id));
      if (!hub?.pos) continue;
      const a = cityPixel(c.pos);
      const b = cityPixel(hub.pos);
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ctx.moveTo(a.px, a.py);
      ctx.lineTo(b.px, b.py);
      ctx.strokeStyle = marketColor(hub.id);
      ctx.lineWidth = 2;
      ctx.setLineDash([2, 4]);
      ctx.stroke();
      ctx.restore();
      ctx.setLineDash([]);
    }
  }

  /**
   * Submarknadsflöden (0.8): ett paket per vara på väg mellan en subs buffert och
   * hubbens pool. toPool = sub → hub (överskott exporteras), toBuffer = hub → sub
   * (brist fylls). Positionen interpoleras på arrivalIn/totalTime — spelaren ser
   * VAR varan är och ÅT VILKET HÅLL den rör sig.
   */
  function drawSubmarketFlows(state: typeof controller.state): void {
    for (const f of controller.submarketFlows(state)) {
      const sub = state.cities.find((c) => c.id === f.subId);
      const hub = state.cities.find((c) => c.id === f.hubId);
      if (!sub?.pos || !hub?.pos) continue;
      const src = f.direction === "toPool" ? sub : hub;
      const dst = f.direction === "toPool" ? hub : sub;
      const progress = 1 - f.arrivalIn / Math.max(1, f.totalTime);
      const a = cityPixel(src.pos!);
      const b = cityPixel(dst.pos!);
      const px = a.px + (b.px - a.px) * progress;
      const py = a.py + (b.py - a.py) * progress;
      ctx.beginPath();
      ctx.arc(px, py, MARK * 0.3, 0, Math.PI * 2);
      ctx.fillStyle = marketColor(f.hubId);
      ctx.fill();
      ctx.font = `${Math.round(MARK * 0.82)}px serif`;
      ctx.fillStyle = "#10131a";
      ctx.fillText(goodIcon(f.good), px, py);
    }
  }

  /**
   * Tier-badge + tickande befolkning ovanför en stad (0.7). Village → Town → City
   * signalerar progression; befolkningssiffran tickar synligt så tillväxten känns.
   */
  function drawTierLabel(c: CityState, px: number, py: number): void {
    const tier = c.tier ?? "village";
    const pop = Math.round(c.population);
    ctx.save();
    ctx.textAlign = "center";
    ctx.font = `${MARK + 1}px sans-serif`;
    ctx.fillText(TIER_GLYPH[tier], px, py - MARK * 1.25);
    ctx.font = `bold ${Math.round(MARK * 0.82)}px sans-serif`;
    ctx.fillStyle = "#f4ecd8";
    ctx.strokeStyle = "rgba(10,14,20,0.85)";
    ctx.lineWidth = 3;
    ctx.strokeText(String(pop), px, py + MARK * 1.7);
    ctx.fillText(String(pop), px, py + MARK * 1.7);
    // Migrationsriktning (0.10): en subtil pil bredvid pop — ▲ drar folk (obesatta jobb),
    // ▼ tappar folk (överbefolkad). Så spelaren SER varför en stad växer/krymper.
    const gap = c.employment?.gap;
    if (gap !== undefined && Math.abs(gap) >= 3) {
      ctx.font = `bold ${Math.round(MARK * 0.8)}px sans-serif`;
      ctx.fillStyle = gap > 0 ? "#7ed07e" : "#e08a6a";
      const glyph = gap > 0 ? "▲" : "▼";
      ctx.strokeText(glyph, px + MARK * 1.35, py + MARK * 1.7);
      ctx.fillText(glyph, px + MARK * 1.35, py + MARK * 1.7);
    }
    ctx.restore();
  }

  /** Ritar aktiva rutter längs sin FAKTISKA väg (0.12); vattenben blå/tjocka, landben grå. */
  function drawRouteLines(
    routes: ReturnType<typeof controller.playerRoutes>,
    cities: ReturnType<typeof controller.ownCities>,
  ): void {
    for (const r of routes) {
      if (!r.active) continue;
      const from = cities.find((c) => c.id === r.from);
      const to = cities.find((c) => c.id === r.to);
      if (!from?.pos || !to?.pos) continue;
      const water = controller.isWaterRoute(r.from, r.to);
      const path = controller.routePath?.(r.from, r.to);
      if (path && path.length >= 2) {
        // Rita längs billigaste-vägens hexar: varje segment färgas efter om det ligger
        // på vatten (blått) eller land (grått) → spelaren SER att billiga leder följer vattnet.
        for (let i = 1; i < path.length; i++) {
          const a = cityPixel(path[i - 1]);
          const b = cityPixel(path[i]);
          const seg = controller.map.tiles[path[i].y * controller.map.width + path[i].x];
          const onWater = seg.terrain === "water";
          ctx.beginPath();
          ctx.moveTo(a.px, a.py);
          ctx.lineTo(b.px, b.py);
          ctx.strokeStyle = onWater ? "rgba(90,170,225,0.9)" : "rgba(210,210,215,0.5)";
          ctx.lineWidth = onWater ? 3 : 1.5;
          ctx.setLineDash(onWater ? [] : [4, 5]);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        continue;
      }
      // Fallback (platt läge / onåbart): rakt streck stad→stad.
      const a = cityPixel(from.pos);
      const b = cityPixel(to.pos);
      ctx.beginPath();
      ctx.moveTo(a.px, a.py);
      ctx.lineTo(b.px, b.py);
      ctx.strokeStyle = water ? "rgba(90,170,225,0.85)" : "rgba(210,210,215,0.45)";
      ctx.lineWidth = water ? 3 : 1.5;
      ctx.setLineDash(water ? [] : [4, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  /** Ritar paket i transit för en uppsättning rutter mot deras städer. */
  function drawPackages(
    routes: ReturnType<typeof controller.playerRoutes>,
    cities: ReturnType<typeof controller.ownCities>,
    tint: string,
  ): void {
    for (const r of routes) {
      const d = r.delivery;
      if (!d) continue;
      const dest = cities.find((c) => c.id === d.dest);
      const srcId = r.from === d.dest ? r.to : r.from;
      const src = cities.find((c) => c.id === srcId);
      if (!dest?.pos || !src?.pos) continue;
      // totalTime speglar sträckkostnadens restid (0.12) — paketet rör sig rätt.
      const total = d.totalTime ?? controller.config.freight.travelTime;
      const progress = 1 - d.arrivalIn / total;
      // 0.12: följ den faktiska vägen (path-hexar) från källa → mål; annars rak linje.
      const path = controller.routePath?.(srcId, d.dest);
      let px: number;
      let py: number;
      if (path && path.length >= 2) {
        const t = Math.max(0, Math.min(1, progress)) * (path.length - 1);
        const seg = Math.min(path.length - 2, Math.floor(t));
        const frac = t - seg;
        const a = cityPixel(path[seg]);
        const b = cityPixel(path[seg + 1]);
        px = a.px + (b.px - a.px) * frac;
        py = a.py + (b.py - a.py) * frac;
      } else {
        const a = cityPixel(src.pos);
        const b = cityPixel(dest.pos);
        px = a.px + (b.px - a.px) * progress;
        py = a.py + (b.py - a.py) * progress;
      }
      ctx.fillStyle = tint;
      ctx.beginPath();
      ctx.arc(px, py, MARK * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = `${MARK}px serif`;
      ctx.fillStyle = "#10131a";
      ctx.fillText(goodIcon(d.good), px, py);
    }
  }

  // Hex-ring: zonen på hex-avstånd n bildar en hexagon. Vi ritar polygonen genom
  // de sex hörncellerna (center + (n+0.5)·riktningsvektor) så cellerna ryms innanför.
  const RING_DIRS: Array<{ q: number; r: number }> = [
    { q: 1, r: 0 },
    { q: 1, r: -1 },
    { q: 0, r: -1 },
    { q: -1, r: 0 },
    { q: -1, r: 1 },
    { q: 0, r: 1 },
  ];
  function hexRing(
    pos: { x: number; y: number },
    n: number,
    stroke: string,
    fill: string,
  ): void {
    const c = hexCenter(pos);
    const reach = n + 0.5;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const d = RING_DIRS[i];
      const off = axialToPixel(d.q * reach, d.r * reach, HEX);
      const vx = c.px + off.px;
      const vy = c.py + off.py;
      if (i === 0) ctx.moveTo(vx, vy);
      else ctx.lineTo(vx, vy);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = stroke;
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Canvasmått: baserat på hexcentrum för nedersta/högsta cellen + marginal.
  function canvasDims(c: MapController): { w: number; h: number } {
    // Offset-rektangel (0.14): bredaste raden = udda rad (+0,5 hex-skift), ej kumulativt.
    const maxCenterPx = SQRT3 * HEX * (c.map.width - 1 + 0.5);
    const far = offsetToPixel(0, c.map.height - 1, HEX);
    const w = maxCenterPx + HEX * SQRT3 + MARGIN * 2;
    const h = far.py + HEX * 2 + MARGIN * 2;
    return { w: Math.ceil(w), h: Math.ceil(h) };
  }

  // ---- Sidopanel ----------------------------------------------------------
  function renderSide(): void {
    const host = $("mv-side");
    if (foundMode) {
      host.innerHTML = renderFoundingCard();
      return;
    }
    if (selectedCity) {
      host.innerHTML = renderBuildPanel(selectedCity);
      return;
    }
    host.innerHTML = `<p class="mv-hint">Klicka en stad för att ${controller.colonyEnabled ? "bygga upp den (placera extraktorer/förädling)" : "investera i produktion"}, eller slå på <strong>🏗 Grunda</strong> för att grunda fler städer.</p>`;
  }

  function renderFoundingCard(): string {
    const preview: SitePreview | null = hover ? controller.previewSite(hover.x, hover.y) : null;
    const own = controller.ownCities();
    const intro = `<p class="mv-hint">Hovra över kartan för att se omlandet. ${own.length === 0 ? "Din <strong>första stad är gratis</strong> och kan placeras var som helst på land." : `Nästa stad måste ligga inom räckvidd (${controller.founding.rangeRadius} rutor) från en egen stad, men utanför ensamrätten (${controller.founding.exclusionRadius}).`}</p>`;
    if (!preview) {
      return `<div class="mv-card">${intro}<p class="mv-muted">Ingen ruta vald.</p></div>`;
    }
    const cls = preview.valid ? "ok" : "bad";
    return `<div class="mv-card">
      ${intro}
      <div class="mv-preview ${cls}">
        <div class="mv-preview-head">Läge (${preview.x}, ${preview.y})</div>
        <div class="mv-profile">${profileLabel(preview.profile)}</div>
        <div class="mv-reason">${preview.valid ? "✓ " : "✗ "}${preview.reason}</div>
        <button class="btn ${preview.valid ? "btn-primary" : ""}" id="mv-do-found" ${preview.valid ? "" : "disabled"}>
          Grunda här · ${preview.cost} mynt
        </button>
      </div>
    </div>`;
  }

  function renderBuildPanel(cityId: string): string {
    const city = controller.state.cities.find((c) => c.id === cityId);
    if (!city) return "";
    const rows = GOODS.map((g) => {
      const b = controller.playerBuilding(cityId, g);
      const native = controller.isNativeGood(cityId, g);
      const cost = controller.nextInvestCost(cityId, g);
      const effect = controller.effectAtNextLevel(cityId, g);
      const level = b?.level ?? 0;
      const building = b && b.buildTicksRemaining > 0;
      const affordable = controller.canInvest(cityId, g);
      let action: string;
      if (building) {
        const pct = Math.round((1 - b!.buildTicksRemaining / controller.config.investment.buildTime) * 100);
        action = `<div class="bp-progress"><div class="bp-fill" style="width:${pct}%"></div><span>${b!.buildTicksRemaining}d</span></div>`;
      } else if (cost === undefined) {
        action = `<span class="bp-max">Max ✦</span>`;
      } else {
        action = `<button class="btn ${affordable ? "btn-primary" : ""} bp-btn" ${affordable ? "" : "disabled"} data-build="${g}">
          ${level > 0 ? `→ ${level + 1}` : "Bygg"} · ${cost}<br><small>+${effect.toFixed(0)}/d ${goodIcon(g)}</small>
        </button>`;
      }
      return `<div class="bp-row">
        <div class="bp-good"><span class="bp-icon">${goodIcon(g)}</span>
          <div><div class="bp-name">${goodLabel(g)} ${native ? '<span class="bp-native">native</span>' : '<span class="bp-foreign">import</span>'}</div>
          <span class="mv-price">pris ${city.prices[g].toFixed(1)} · lager ${Math.round(city.inventory[g])}</span></div>
        </div>
        <div class="bp-action">${action}</div>
      </div>`;
    }).join("");
    return `<div class="mv-card">
      <div class="bp-head"><strong>${controller.cityName(cityId)}</strong> <small>(${city.pos?.x},${city.pos?.y}) · ${Math.round(city.population)} inv</small>
        <button class="bp-close" id="mv-deselect">✕</button></div>
      ${renderTierProgress(city)}
      ${renderEmployment(city)}
      ${renderMarketRole(city)}
      ${
        controller.colonyEnabled
          ? renderColonySection(city)
          : `<p class="mv-hint">Investera där varan är knapp — utdelning på det marknaden faktiskt köper.</p>
      <div class="bp-rows">${rows}</div>`
      }
      ${renderPortRow(city)}
    </div>`;
  }

  /**
   * Colony-sektion i stadspanelen (0.16): lista placerade byggnader (med uppgradering) +
   * en byggpalett (välj typ → klicka en ruta inom byggbar radie). Extraktorer visar sin
   * extraktion/tick; sysselsättningen (👷 ovan) säger när staden är för hårt byggd.
   */
  function renderColonySection(city: CityState): string {
    const col = controller.colonyConfig;
    const builds = controller.playerColonyBuildings(city.id);
    const R = controller.buildableRadius(city.id);
    const list = builds.length
      ? builds
          .map((b) => {
            const glyph = COLONY_GLYPH[b.kind];
            const isExtractor = b.kind in EXTRACTOR_RESOURCE;
            const building = b.buildTicksRemaining > 0;
            let action: string;
            if (building) {
              const pct = Math.round((1 - b.buildTicksRemaining / col.buildTime) * 100);
              action = `<div class="bp-progress"><div class="bp-fill" style="width:${pct}%"></div><span>${b.buildTicksRemaining}d</span></div>`;
            } else if (b.level >= 3) {
              action = `<span class="bp-max">Max ✦</span>`;
            } else {
              const cost = controller.colonyBuildCost(b.kind, b.level);
              const afford = controller.cash() >= cost;
              action = `<button class="btn ${afford ? "btn-primary" : ""} bp-btn" ${afford ? "" : "disabled"} data-cup="${b.id}">→ ${b.level + 1} · ${cost}</button>`;
            }
            const detail =
              isExtractor && b.level >= 1
                ? `<span class="mv-price">${controller.colonyOutput(b.id).toFixed(0)}/d ${glyph}</span>`
                : b.kind in REFINER_CHAIN
                  ? `<span class="mv-price">förädling</span>`
                  : "";
            return `<div class="bp-row">
              <div class="bp-good"><span class="bp-icon">${glyph}</span>
                <div><div class="bp-name">${COLONY_KIND_LABEL[b.kind]} <span class="bp-native">nivå ${b.level}</span></div>${detail}</div>
              </div>
              <div class="bp-action">${action}</div>
            </div>`;
          })
          .join("")
      : `<p class="mv-muted">Inga byggnader än — staden föds tom. Välj en typ och klicka en ruta inom byggbar radie (${R}).</p>`;
    const palette = COLONY_PALETTE.map((kind) => {
      const cost = controller.colonyBuildCost(kind, 0);
      const afford = controller.cash() >= cost;
      const sel = placeKind === kind ? " cp-sel" : "";
      return `<button class="btn cp-btn${sel}" data-place="${kind}"${afford ? "" : " disabled"} title="${COLONY_KIND_LABEL[kind]} · ${cost} mynt">
        <span class="cp-glyph">${COLONY_GLYPH[kind]}</span><span class="cp-cost">${cost}</span></button>`;
    }).join("");
    const hint = placeKind
      ? `<p class="mv-hint">Klicka en ruta inom <strong>byggbar radie (${R})</strong> för att placera <strong>${COLONY_GLYPH[placeKind]} ${COLONY_KIND_LABEL[placeKind]}</strong>. En extraktor skördar matchande noder i sin räckvidd.</p>`
      : `<p class="mv-hint">Bygg upp staden: extraktorer på ådror, förädling omvandlar råvaran. Uppgradera medan 👷 sysselsättningen räcker. Mat importeras via rutter.</p>`;
    return `${hint}<div class="bp-rows">${list}</div><div class="cp-palette">${palette}</div>`;
  }

  /**
   * Hamn-rad i stadspanelen (0.13): sjöhandel kräver hamn i båda ändar. Visar storlek +
   * sjökapacitet, byggknapp/uppgradering med tydlig avvisningsorsak (tier/vattenaccess/råd).
   */
  function renderPortRow(city: CityState): string {
    const pc = controller.config.ports;
    if (!pc || !controller.cityHasWaterAccess(city.id)) return ""; // hamn bara relevant vid vatten
    const port = controller.playerPort(city.id);
    const level = port?.level ?? 0;
    const building = port && port.buildTicksRemaining > 0;
    const cost = controller.nextPortCost(city.id);
    const nextSize = controller.nextPortSizeLabel(city.id);
    const canPort = controller.canActPort(city.id);
    const reason = controller.portBlockReason(city.id);
    const capNow = controller.portCapacity(city.id);
    let action: string;
    if (building) {
      const pct = Math.round((1 - port!.buildTicksRemaining / pc.buildTime) * 100);
      action = `<div class="bp-progress"><div class="bp-fill" style="width:${pct}%"></div><span>${port!.buildTicksRemaining}d</span></div>`;
    } else if (cost === undefined) {
      action = `<span class="bp-max">Storhamn ⚓</span>`;
    } else {
      action = `<button class="btn ${canPort ? "btn-primary" : ""} bp-btn" ${canPort ? "" : "disabled"} data-port="1"${canPort ? "" : ` title="${reason}"`}>
        ${level > 0 ? `→ ${nextSize}` : `Bygg ${nextSize}`} · ${cost}<br><small>${canPort ? `${pc.capacityByLevel[level]}/leverans ⚓` : reason}</small>
      </button>`;
    }
    const status = level > 0 ? `${controller.portSizeLabel(level)} ⚓ · ${capNow}/leverans` : "ingen hamn";
    return `<div class="bp-row">
      <div class="bp-good"><span class="bp-icon">⚓</span>
        <div><div class="bp-name">Hamn <span class="${level > 0 ? "bp-native" : "bp-foreign"}">${status}</span></div>
        <span class="mv-price">sjöhandel kräver hamn i båda ändar</span></div>
      </div>
      <div class="bp-action">${action}</div>
    </div>`;
  }

  /**
   * Sysselsättning i stadspanelen (0.10): arbetskraft (L), arbetskraftsbehov (need) och
   * gapet som en enkel indikator. Positivt gap = obesatta jobb → staden DRAR folk; ≈0 =
   * full sysselsättning; negativt = överbefolkad → folk söker sig bort. Så spelaren
   * förstår VARFÖR en stad växer eller krymper (migration följer arbete, inte export).
   */
  function renderEmployment(city: CityState): string {
    const e = city.employment;
    if (!e) return "";
    const gap = e.gap;
    let label: string;
    let cls: string;
    if (gap >= 3) {
      label = "söker folk ▲";
      cls = "mv-emp-pull";
    } else if (gap <= -3) {
      label = "överbefolkad ▼";
      cls = "mv-emp-shed";
    } else {
      label = "full sysselsättning";
      cls = "mv-emp-full";
    }
    const detail = debug
      ? ` <small>(arbetskraft ${Math.round(e.labor)} · behov ${Math.round(e.need)} · gap ${gap.toFixed(1)})</small>`
      : "";
    return `<p class="mv-hint">👷 Sysselsättning: <strong class="${cls}">${label}</strong>${detail}</p>`;
  }

  /**
   * Marknadsroll i stadspanelen (0.8): är staden en huvudmarknad (pool) eller en
   * submarknad som auto-försörjer sin hub? Färgpricken matchar kartans marknadsfärg.
   */
  function renderMarketRole(city: CityState): string {    const role = city.role ?? "hub";
    const hubId = city.marketId ?? city.id;
    const dot = `<span class="mv-dot" style="background:${marketColor(hubId)}"></span>`;
    if (role === "sub") {
      return `<p class="mv-hint">${dot}<strong>Submarknad</strong> → huvudmarknad <strong>${controller.cityName(
        hubId,
      )}</strong>. Överskott exporteras automatiskt, brister fylls från poolen.</p>`;
    }
    const subs = controller
      .ownCities()
      .filter((c) => (c.role ?? "hub") === "sub" && (c.marketId ?? c.id) === city.id);
    return `<p class="mv-hint">${dot}<strong>Huvudmarknad</strong>${
      subs.length ? ` · ${subs.length} submarknad${subs.length > 1 ? "er" : ""}` : ""
    }.</p>`;
  }

  /**
   * Tier-status + VAG progress mot nästa tier (0.7 §5). Spelaren ser signaler
   * ("växande handelsöverskott ✓, befolkning 340/500"), dev-läget ser exakta tal.
   */
  function renderTierProgress(city: CityState): string {
    const tier = city.tier;
    if (!tier) return "";
    const badge = `${TIER_GLYPH[tier]} ${TIER_NAME[tier]}`;
    const p = city.tierProgress;
    if (!p || !p.nextTier) {
      return `<p class="mv-hint"><strong>${badge}</strong> · högsta tier</p>`;
    }
    const popOk = p.population >= p.populationNeeded;
    const surplusOk = p.surplusTicks >= p.surplusNeeded;
    const goodOk = p.tierGoodAvailable;
    const mark = (ok: boolean) => (ok ? "✓" : "…");
    const detail = debug
      ? ` <small>(pop ${Math.round(p.population)}/${p.populationNeeded} · överskott ${p.surplusTicks}/${p.surplusNeeded} · vara ${goodOk ? "ja" : "nej"})</small>`
      : "";
    return `<p class="mv-hint"><strong>${badge}</strong> → ${TIER_NAME[p.nextTier]}:
      befolkning ${mark(popOk)} · handelsöverskott ${mark(surplusOk)} · tier-vara ${mark(goodOk)}${detail}</p>`;
  }

  function renderRoutes(): void {
    const host = $("mv-routes");
    const own = controller.ownCities();
    const hubs = own.filter((c) => (c.role ?? "hub") === "hub");
    const subs = own.filter((c) => (c.role ?? "hub") === "sub");

    // Medlemskap (0.8): subs auto-försörjer sin huvudmarknad — ingen rutt behövs/går.
    let membership = "";
    if (subs.length) {
      membership =
        `<div class="mv-membership"><div class="mv-membership-head">🏘 Submarknader · auto-försörjer sin huvudmarknad</div>` +
        subs
          .map(
            (s) =>
              `<div class="mv-membership-row"><span class="mv-dot" style="background:${marketColor(
                s.marketId ?? s.id,
              )}"></span>${controller.cityName(s.id)} → <strong>${controller.cityName(
                s.marketId ?? s.id,
              )}</strong></div>`,
          )
          .join("") +
        `</div>`;
    }

    if (hubs.length < 2) {
      host.innerHTML =
        membership +
        `<p class="mv-muted">Handelsrutter kopplar <strong>huvudmarknader</strong> till varandra. Charta en submarknad (Town+) till egen huvudmarknad för att få fler att handla mellan.</p>`;
      return;
    }
    const pairs: string[] = [];
    for (let i = 0; i < hubs.length; i++) {
      for (let j = i + 1; j < hubs.length; j++) {
        const a = hubs[i].id;
        const b = hubs[j].id;
        const r = controller.routeBetween(a, b);
        if (!r) {
          pairs.push(`<div class="route-card inactive">
            <div class="route-title">${controller.cityName(a)} – ${controller.cityName(b)}</div>
            <div class="route-actions">
              <select class="good-select" data-from="${a}" data-to="${b}">
                <option value="">Auto (bästa)</option>
                ${GOODS.map((g) => `<option value="${g}">${goodIcon(g)} ${goodLabel(g)}</option>`).join("")}
              </select>
              <button class="btn btn-primary" data-open="${a}|${b}">Öppna · ${controller.config.routing.activationFee}</button>
            </div>
          </div>`);
        } else {
          const d = r.delivery;
          const status = d
            ? `<span class="badge shipping">🚚 ${d.quantity} ${goodIcon(d.good)} → ${controller.cityName(d.dest)} · ${d.arrivalIn}d</span>`
            : r.active
              ? `<span class="badge idle">Söker spread…</span>`
              : `<span class="badge paused">⏸ Pausad</span>`;
          pairs.push(`<div class="route-card ${r.active ? "active" : "paused"}">
            <div class="route-title">${controller.cityName(a)} – ${controller.cityName(b)} ${r.good ? `<small>(${goodLabel(r.good)})</small>` : ""}</div>
            <div class="route-status">${status}</div>
            <div class="route-meta"><span class="prio">Prio ${r.priority}</span>
              <button class="btn tiny" data-prio="${r.id}" data-d="-1">−</button>
              <button class="btn tiny" data-prio="${r.id}" data-d="1">+</button></div>
            <div class="route-actions">
              ${r.active
                ? `<button class="btn" data-pause="${r.id}">⏸</button>`
                : `<button class="btn btn-primary" data-resume="${r.id}">▶</button>`}
              <button class="btn btn-force" data-force="${r.id}">⚡ Tvinga</button>
            </div>
          </div>`);
        }
      }
    }
    host.innerHTML = membership + pairs.join("");
  }

  function renderLog(): void {
    const host = $("mv-log");
    host.innerHTML = controller.log
      .slice(-14)
      .reverse()
      .map((e) => `<div class="log-row log-${e.kind}"><span class="log-tick">d${e.tick}</span>${e.text}</div>`)
      .join("");
  }

  function renderCausal(): void {
    if (!debug) return;
    const host = $("mv-causal");
    const rows = causalLog.slice(-20).reverse();
    host.innerHTML = rows.length
      ? rows.map((e) => {
          const icon = e.kind === "breakeven" ? "🎉" : e.kind === "bleeding" ? "💸" : "📉";
          return `<div class="causal-row causal-${e.kind}"><span class="log-tick">d${e.day}</span>${icon} ${e.text}</div>`;
        }).join("")
      : `<div class="causal-empty">Inga händelser än.</div>`;
  }

  function renderFloats(): void {
    const host = $("mv-floats");
    const now = performance.now();
    host.innerHTML = floats
      .map((f) => {
        const age = (now - f.born) / 1200;
        if (age > 1) return "";
        return `<div class="mv-float float-${f.kind}" style="left:${f.x}px;top:${f.y - age * 30}px;opacity:${1 - age}">${f.text}</div>`;
      })
      .join("");
    while (floats.length && now - floats[0].born > 1200) floats.shift();
  }

  function spawnFloat(cityId: string, text: string, kind: string): void {
    const c = controller.ownCities().find((x) => x.id === cityId);
    if (!c?.pos) return;
    const { px, py } = cityPixel(c.pos);
    floats.push({ x: px, y: py, text, kind, born: performance.now() });
  }

  function spawnToast(text: string, kind: string): void {
    const node = document.createElement("div");
    node.className = `toast toast-${kind}`;
    node.textContent = text;
    $("mv-toasts").appendChild(node);
    window.setTimeout(() => node.classList.add("leaving"), 4200);
    node.addEventListener("transitionend", () => node.remove());
  }

  function render(): void {
    drawMap();
    $("mv-day").textContent = String(controller.state.tick);
    $("mv-cash").textContent = money(controller.cash());
    targetNetWorth = controller.netWorth();
    renderControl();
    renderRival();
    renderSide();
    renderRoutes();
    renderLog();
    renderCausal();
  }

  /** Nätverkets omfattning är en konkret strategisignal, inte ett slutmålspoängtal. */
  function renderControl(): void {
    const control = controller.strategicControl();
    $("mv-control-cities").textContent = `${control.ownCities} ${control.ownCities === 1 ? "stad" : "städer"}`;
    $("mv-control-detail").textContent = `${control.ownMarkets} marknad${control.ownMarkets === 1 ? "" : "er"} · ${control.activeRoutes} aktiva rutter · ${control.ports} hamn${control.ports === 1 ? "" : "ar"}`;
    const resourceControl = controller.resourceControl();
    const player = resourceControl.byOwner.find((owner) => owner.ownerId === "player");
    const strongest = player
      ? Object.entries(player.shareByGood).reduce<{ good: string; share: number } | null>((best, [good, share]) =>
        !best || share > best.share ? { good, share } : best, null)
      : null;
    $("mv-control-power").textContent = strongest && strongest.share > 0
      ? `starkast kontroll: ${strongest.good} ${Math.round(strongest.share * 100)}%`
      : "ingen egen produktionskontroll ännu";
  }

  /** Rival-panel (0.5): relativ förmögenhet (kapplöpning) + senaste händelse. */
  function renderRival(): void {
    const rivalNW = controller.rivalNetWorth();
    const lead = controller.netWorth() - rivalNW;
    $("mv-rival-nw").textContent = money(rivalNW);
    const leadEl = $("mv-rival-lead");
    if (lead >= 0) {
      leadEl.textContent = `du leder ${money(lead)}`;
      leadEl.className = "stat-sub lead-good";
    } else {
      leadEl.textContent = `du ligger ${money(-lead)} efter`;
      leadEl.className = "stat-sub lead-bad";
    }
    const ev = controller.lastRivalEvent;
    const evEl = $("mv-rival-event");
    evEl.textContent = ev ? `★ ${ev}` : "";
    evEl.style.display = ev ? "block" : "none";
  }

  // ---- Speltick -----------------------------------------------------------
  function doTick(): void {
    const { arrivals } = controller.tick();
    for (const a of arrivals) {
      spawnFloat(a.cityId, money(a.profit, true), a.profit >= 0 ? "gain" : "loss");
    }
    for (const d of controller.lastDividends) {
      const acc = (dividendAccum.get(d.cityId) ?? 0) + d.amount;
      if (acc >= 3) {
        spawnFloat(d.cityId, `+${Math.round(acc)} 💰`, "dividend");
        dividendAccum.set(d.cityId, 0);
      } else {
        dividendAccum.set(d.cityId, acc);
      }
    }
    for (const ev of controller.drainLedgerEvents()) {
      causalLog.push(ev);
      if (debug) {
        if (ev.kind === "breakeven") spawnToast(`🎉 ${ev.text}`, "good");
        else if (ev.kind === "bleeding") spawnToast(`💸 ${ev.text}`, "bad");
      }
    }
    // Tier-lyft (0.7): toast + flytande text vid staden — belöning för handelsdrivna städer.
    for (const t of controller.lastTierUps) {
      const label = t.tier === "town" ? "Town" : t.tier === "city" ? "City" : t.tier;
      spawnToast(`${TIER_GLYPH[t.tier as CityTier] ?? "🏘️"} ${t.name} → ${label}!`, "good");
      spawnFloat(t.cityId, `${label}! ⬆`, "gain");
    }
    if (causalLog.length > 60) causalLog.splice(0, causalLog.length - 60);
    render();
  }

  function loopDelay(): number {
    return 450 / speed;
  }
  function scheduleNext(): void {
    if (!playing) return;
    timer = window.setTimeout(() => {
      doTick();
      scheduleNext();
    }, loopDelay());
  }
  function setPlaying(next: boolean): void {
    playing = next;
    const btn = $("mv-playpause");
    btn.textContent = playing ? "⏸ Pausa" : "▶ Spela";
    btn.classList.toggle("btn-primary", !playing);
    if (playing) scheduleNext();
    else if (timer !== undefined) window.clearTimeout(timer);
  }

  function animate(): void {
    const diff = targetNetWorth - shownNetWorth;
    shownNetWorth = Math.abs(diff) > 0.5 ? shownNetWorth + diff * 0.18 : targetNetWorth;
    $("mv-networth").textContent = money(shownNetWorth);
    renderFloats();
    raf = requestAnimationFrame(animate);
  }
  let raf = requestAnimationFrame(animate);

  // ---- Interaktion --------------------------------------------------------
  function tileFromEvent(ev: MouseEvent): { x: number; y: number } | null {
    const rect = canvas.getBoundingClientRect();
    // Skala klientkoordinat → canvas-pixel (canvas kan vara CSS-skalad), dra av marginal.
    const cx = ((ev.clientX - rect.left) / rect.width) * canvas.width - MARGIN;
    const cy = ((ev.clientY - rect.top) / rect.height) * canvas.height - MARGIN;
    const { col, row } = pixelToOffset(cx, cy, HEX);
    if (col < 0 || row < 0 || col >= controller.map.width || row >= controller.map.height) return null;
    return { x: col, y: row };
  }

  canvas.addEventListener("mousemove", (ev) => {
    if (dragging) return;
    const t = tileFromEvent(ev);
    if (t && (!hover || hover.x !== t.x || hover.y !== t.y)) {
      hover = t;
      drawMap();
      if (foundMode) renderSide();
    }
  });
  canvas.addEventListener("mouseleave", () => {
    hover = null;
    drawMap();
  });
  canvas.addEventListener("click", (ev) => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const t = tileFromEvent(ev);
    if (!t) return;
    if (foundMode) {
      const id = controller.foundCity(t.x, t.y);
      if (id) {
        spawnToast(`⚑ ${controller.cityName(id)} grundad`, "good");
        render();
      }
      return;
    }
    // Colony-byggläge: en byggnadstyp är vald → placera den vid klick (0.16).
    if (placeKind && selectedCity) {
      if (controller.buildColony(selectedCity, placeKind, t.x, t.y)) {
        spawnToast(`${COLONY_GLYPH[placeKind]} ${COLONY_KIND_LABEL[placeKind]} byggd`, "good");
        placeKind = null;
        render();
      } else {
        spawnToast(controller.canPlaceColony(selectedCity, placeKind, t.x, t.y).reason || "Ogiltig placering", "bad");
      }
      return;
    }
    // Väljarläge: klicka en stad för byggpanel.
    const city = controller.ownCities().find((c) => c.pos && c.pos.x === t.x && c.pos.y === t.y);
    selectedCity = city ? (selectedCity === city.id ? null : city.id) : null;
    placeKind = null; // byta/avmarkera stad avbryter pågående placering
    render();
  });

  // Sidopanel + rutter (delegerad klickhantering).
  root.addEventListener("click", (ev) => {
    const el = ev.target as HTMLElement;
    if (el.closest("#mv-do-found") && hover) {
      const id = controller.foundCity(hover.x, hover.y);
      if (id) spawnToast(`⚑ ${controller.cityName(id)} grundad`, "good");
      render();
      return;
    }
    if (el.closest("#mv-deselect")) {
      selectedCity = null;
      placeKind = null;
      render();
      return;
    }
    // Colony (0.16): välj byggnadstyp att placera (toggle), eller uppgradera en byggnad.
    const place = el.closest<HTMLElement>("[data-place]");
    if (place && !(place as HTMLButtonElement).disabled) {
      const kind = place.dataset.place as BuildingKind;
      placeKind = placeKind === kind ? null : kind;
      render();
      return;
    }
    const cup = el.closest<HTMLElement>("[data-cup]");
    if (cup && !(cup as HTMLButtonElement).disabled) {
      controller.upgradeColony(cup.dataset.cup!);
      render();
      return;
    }
    const build = el.closest<HTMLElement>("[data-build]");
    if (build && selectedCity && !(build as HTMLButtonElement).disabled) {
      controller.invest(selectedCity, build.dataset.build as Good);
      render();
      return;
    }
    const port = el.closest<HTMLElement>("[data-port]");
    if (port && selectedCity && !(port as HTMLButtonElement).disabled) {
      controller.buildOrUpgradePort(selectedCity);
      render();
      return;
    }
    const open = el.closest<HTMLElement>("[data-open]");
    if (open) {
      const [a, b] = open.dataset.open!.split("|");
      const sel = root.querySelector<HTMLSelectElement>(`select[data-from="${a}"][data-to="${b}"]`);
      const good = sel && sel.value ? (sel.value as Good) : undefined;
      controller.activateRoute(a, b, good);
      render();
      return;
    }
    const pause = el.closest<HTMLElement>("[data-pause]");
    if (pause) { controller.pause(pause.dataset.pause!); render(); return; }
    const resume = el.closest<HTMLElement>("[data-resume]");
    if (resume) { controller.resume(resume.dataset.resume!); render(); return; }
    const force = el.closest<HTMLElement>("[data-force]");
    if (force) { controller.forceDelivery(force.dataset.force!); render(); return; }
    const prio = el.closest<HTMLElement>("[data-prio]");
    if (prio) { controller.bumpPriority(prio.dataset.prio!, Number(prio.dataset.d)); render(); return; }
  });

  // Verktygsrad.
  $("mv-playpause").addEventListener("click", () => setPlaying(!playing));
  $("mv-step").addEventListener("click", () => { if (!playing) doTick(); });
  $("mv-speeds").addEventListener("click", (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>(".speed");
    if (!b) return;
    speed = Number(b.dataset.speed);
    for (const s of root.querySelectorAll<HTMLElement>(".mv-speeds .speed")) {
      s.classList.toggle("selected", Number(s.dataset.speed) === speed);
    }
  });
  $("mv-found").addEventListener("click", () => {
    foundMode = !foundMode;
    const btn = $("mv-found");
    btn.textContent = `🏗 Grunda: ${foundMode ? "PÅ" : "AV"}`;
    btn.classList.toggle("btn-primary", foundMode);
    if (foundMode) {
      selectedCity = null;
      placeKind = null;
    }
    render();
  });
  $("mv-debug").addEventListener("click", () => {
    debug = !debug;
    $("mv-debug").classList.toggle("btn-primary", debug);
    $("mv-debug-section").style.display = debug ? "" : "none";
    render();
  });
  $("mv-grid").addEventListener("click", () => {
    showGrid = !showGrid;
    $("mv-grid").classList.toggle("btn-primary", showGrid);
    staticDirty = true; // rita om det statiska lagret med/utan rutnät
    render();
  });
  $("mv-export").addEventListener("click", () => {
    const blob = new Blob([controller.ledgerCSV()], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `map-buildings-day${controller.state.tick}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  });
  $("mv-newmap").addEventListener("click", () => {
    const input = root.querySelector<HTMLInputElement>("#mv-seed")!;
    const newSeed = Number(input.value) || 1;
    setPlaying(false);
    controller = new MapController(newSeed);
    canvas.width = canvasDims(controller).w;
    canvas.height = canvasDims(controller).h;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    // Statiska lagret följer den nya kartans mått och ritas om vid nästa drawMap.
    off.width = canvas.width;
    off.height = canvas.height;
    offctx.textAlign = "center";
    offctx.textBaseline = "middle";
    staticDirty = true;
    syncViewportAspect();
    fitToView(); // ny karta → passa in hela på nytt
    selectedCity = null;
    hover = null;
    foundMode = true;
    floats.length = 0;
    causalLog.length = 0;
    dividendAccum.clear();
    const fb = $("mv-found");
    fb.textContent = "🏗 Grunda: PÅ";
    fb.classList.add("btn-primary");
    targetNetWorth = shownNetWorth = controller.netWorth();
    render();
  });

  // ---- Zoom/pan-kontroller (0.14) ----------------------------------------
  $("mv-zoom-in").addEventListener("click", () => zoomAtCenter(1.25));
  $("mv-zoom-out").addEventListener("click", () => zoomAtCenter(1 / 1.25));
  $("mv-zoom-fit").addEventListener("click", () => fitToView());
  wrap.addEventListener(
    "wheel",
    (ev) => {
      ev.preventDefault();
      const rect = wrap.getBoundingClientRect();
      const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
      zoomTo(zoom * factor, ev.clientX - rect.left, ev.clientY - rect.top);
    },
    { passive: false },
  );
  let panStartX = 0;
  let panStartY = 0;
  let dragOriginX = 0;
  let dragOriginY = 0;
  wrap.addEventListener("mousedown", (ev) => {
    if (ev.button !== 0) return;
    dragging = true;
    dragMoved = false;
    dragOriginX = ev.clientX;
    dragOriginY = ev.clientY;
    panStartX = panX;
    panStartY = panY;
  });
  const onWinMove = (ev: MouseEvent): void => {
    if (!dragging) return;
    const dx = ev.clientX - dragOriginX;
    const dy = ev.clientY - dragOriginY;
    if (!dragMoved && Math.hypot(dx, dy) > 4) {
      dragMoved = true;
      wrap.classList.add("panning");
    }
    if (dragMoved) {
      panX = panStartX + dx;
      panY = panStartY + dy;
      clampPan();
      applyTransform();
    }
  };
  const onWinUp = (): void => {
    if (dragging && dragMoved) suppressClick = true; // svälj klicket som avslutar en panorering
    dragging = false;
    wrap.classList.remove("panning");
  };
  const onResize = (): void => {
    if (zoom < fitScale()) zoom = fitScale();
    clampPan();
    applyTransform();
  };
  window.addEventListener("mousemove", onWinMove);
  window.addEventListener("mouseup", onWinUp);
  window.addEventListener("resize", onResize);

  render();
  // Passa in hela kartan när layouten satt sig (viewporten har mått först efter montering).
  requestAnimationFrame(() => fitToView());

  // Cleanup-hook (om vyn byts bort).
  return () => {
    if (timer !== undefined) window.clearTimeout(timer);
    cancelAnimationFrame(raf);
    window.removeEventListener("mousemove", onWinMove);
    window.removeEventListener("mouseup", onWinUp);
    window.removeEventListener("resize", onResize);
  };
}

// referens så importen inte fälls av noUnusedLocals när MAP_START_CASH exponeras för test/UI
export { MAP_START_CASH };
