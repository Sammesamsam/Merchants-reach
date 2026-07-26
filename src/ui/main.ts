/**
 * M5-UI — spelarens vy. Karta med tre städer, aktivera/pausa/prioritera/tvinga
 * rutter, priser + trender + flöden. Ingen spellogik här: allt går via
 * GameController → engine.applyAction / engine.tick.
 *
 * H3-designkrav (från M4.5b-fyndet): ingripanden ska KÄNNAS större än de är.
 * Därför: nettoförmögenhet som tickar mot målet, flytande "+$" vid leverans,
 * puls vid vinst, och chocker som visuellt larmar så ingripandet känns som räddning.
 */

import { GOODS } from "../engine/types";
import type { Good } from "../engine/types";
import {
  GameController,
  LANES,
  CITY_POS,
  PLAYER_ID,
  goodLabel,
  goodIcon,
  money,
  type Lane,
  type Trend,
} from "./game";
import type { LedgerEvent } from "../telemetry/buildingLedger";
import { mountMapView } from "./mapView";

const controller = new GameController(1);

// ---- Debug/analysläge (?debug=1 eller 🐛-knappen) -------------------------
let debug = new URLSearchParams(location.search).has("debug");
const causalLog: LedgerEvent[] = [];

function setDebug(on: boolean): void {
  debug = on;
  document.body.classList.toggle("debug", debug);
  const btn = el<HTMLButtonElement>("debug-toggle");
  btn.classList.toggle("btn-primary", debug);
  render();
}

// ---- Spelloop -------------------------------------------------------------
let playing = false;
let speed = 1;
let timer: number | undefined;
const TICK_MS_AT_1X = 450;

function loopDelay(): number {
  return TICK_MS_AT_1X / speed;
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
  const btn = el<HTMLButtonElement>("playpause");
  btn.textContent = playing ? "⏸ Pausa" : "▶ Spela";
  btn.classList.toggle("btn-primary", !playing);
  if (playing) scheduleNext();
  else if (timer !== undefined) window.clearTimeout(timer);
}

// ---- Tidsbestämda chocker -------------------------------------------------
interface ActiveShock {
  cityId: string;
  good: Good;
  restoreAt: number;
}
const activeShocks: ActiveShock[] = [];

interface ShockPreset {
  id: string;
  label: string;
  cityId: string;
  good: Good;
  scale: number;
  duration: number;
}
const SHOCK_PRESETS: ShockPreset[] = [
  { id: "s1", label: "🌾 Missväxt i A", cityId: "A", good: "grain", scale: 0.12, duration: 160 },
  { id: "s2", label: "🪵 Torka i C (timmer)", cityId: "C", good: "timber", scale: 0.15, duration: 160 },
  { id: "s3", label: "🍺 Spannmålskris i B", cityId: "B", good: "grain", scale: 0.0, duration: 140 },
];

function triggerShock(p: ShockPreset): void {
  const restoreAt = controller.state.tick + p.duration;
  controller.applyShock(p.cityId, p.good, p.scale, `⚠ ${p.label} — ${p.duration} dagar`);
  activeShocks.push({ cityId: p.cityId, good: p.good, restoreAt });
  spawnFloat(p.cityId, `⚠ ${goodLabel(p.good)}`, "alarm");
  render();
}

function expireShocks(tick: number): void {
  for (let i = activeShocks.length - 1; i >= 0; i--) {
    const s = activeShocks[i];
    if (tick >= s.restoreAt) {
      controller.applyShock(s.cityId, s.good, 1, `✔ ${s.cityId} ${goodLabel(s.good)} normaliserad`);
      activeShocks.splice(i, 1);
    }
  }
}

function activeShockGoods(cityId: string): Good[] {
  return activeShocks.filter((s) => s.cityId === cityId).map((s) => s.good);
}

// ---- Ett steg -------------------------------------------------------------
function doTick(): void {
  const arrivals = controller.tick();
  expireShocks(controller.state.tick);
  for (const a of arrivals) {
    spawnFloat(a.cityId, money(a.profit, true), a.profit >= 0 ? "gain" : "loss");
    if (a.profit > 0) pulseNetWorth();
  }
  // Utdelningar från egna byggnader — aggregeras per stad till en "+$"-float.
  const divByCity = new Map<string, number>();
  for (const d of controller.lastDividends) {
    divByCity.set(d.cityId, (divByCity.get(d.cityId) ?? 0) + d.amount);
  }
  for (const [cityId, amount] of divByCity) {
    dividendAccum.set(cityId, (dividendAccum.get(cityId) ?? 0) + amount);
    const acc = dividendAccum.get(cityId)!;
    if (acc >= 3) {
      spawnFloat(cityId, `+${Math.round(acc)} 💰`, "dividend");
      pulseNetWorth();
      dividendAccum.set(cityId, 0);
    }
  }
  // Telemetri: orsakslogg + milstolpar (endast synligt/hörbart i debug-läge).
  const events = controller.drainLedgerEvents();
  for (const ev of events) {
    causalLog.push(ev);
    if (debug) {
      if (ev.kind === "breakeven") spawnToast(`🎉 ${ev.text}`, "good");
      else if (ev.kind === "bleeding") spawnToast(`💸 ${ev.text}`, "bad");
      else spawnToast(`📉 Dag ${ev.day}: ${ev.text}`, "info");
    }
  }
  if (causalLog.length > 60) causalLog.splice(0, causalLog.length - 60);
  render();
}

// Utdelningar ackumuleras tills de är värda en float (annars pixelbrus varje tick).
const dividendAccum = new Map<string, number>();

// ---- Rendering ------------------------------------------------------------
function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`saknar #${id}`);
  return node as T;
}

const TRAVEL_TIME = controller.config.freight.travelTime;

function trendGlyph(t: Trend): string {
  return t === "up" ? "▲" : t === "down" ? "▼" : "–";
}

function render(): void {
  const state = controller.state;
  el("day").textContent = String(state.tick);
  el("cash").textContent = money(controller.cash(state));
  targetNetWorth = controller.netWorth(state);

  renderNodes();
  renderLanes();
  renderParcels();
  renderRoutes();
  renderBuildPanel();
  renderLog();
  renderCausalLog();
}

function renderNodes(): void {
  const state = controller.state;
  const host = el("nodes");
  host.innerHTML = state.cities
    .map((c) => {
      const pos = CITY_POS[c.id];
      const shocked = activeShockGoods(c.id);
      const anyShortage = GOODS.some((g) => c.shortage[g] > 0.5);
      const selected = selectedCity === c.id ? " selected" : "";
      const cls = ["city", anyShortage || shocked.length ? "alarm" : "", selected].filter(Boolean).join(" ");
      const prices = GOODS.map((g) => {
        const t = controller.trend(c.id, g);
        const hot = shocked.includes(g) ? " hot" : "";
        const owned = controller.playerBuilding(c.id, g);
        const mark = owned && owned.level > 0 ? `<span class="own-dot" title="Din byggnad nivå ${owned.level}">◆${owned.level}</span>` : "";
        return `<div class="price-row${hot}">
          <span class="g">${goodIcon(g)}</span>
          <span class="p">${c.prices[g].toFixed(1)}</span>
          <span class="tr tr-${t}">${trendGlyph(t)}</span>
          ${mark}
        </div>`;
      }).join("");
      // Byggindikator: pågående bygge för spelaren i staden.
      const building = state.buildings.find(
        (b) => b.cityId === c.id && b.ownerId === PLAYER_ID && b.buildTicksRemaining > 0,
      );
      const buildBar = building
        ? `<div class="build-progress" title="${goodLabel(building.good)} byggs">
             <div class="build-fill" style="width:${Math.round((1 - building.buildTicksRemaining / controller.config.investment.buildTime) * 100)}%"></div>
           </div>`
        : "";
      return `<div class="${cls}" data-city="${c.id}" style="left:${pos.x}%;top:${pos.y}%">
        <div class="city-head"><span class="tag">${c.id}</span><span class="city-name">${c.name}</span><span class="build-cue">🏗</span></div>
        <div class="prices">${prices}</div>
        ${buildBar}
      </div>`;
    })
    .join("");
}

function renderLanes(): void {
  const state = controller.state;
  const svg = el("lanes");
  svg.innerHTML = LANES.map((lane) => {
    const a = CITY_POS[lane.from];
    const b = CITY_POS[lane.to];
    const route = state.routes.find((r) => r.id === lane.id && r.ownerId === PLAYER_ID);
    const active = route && route.active;
    const paused = route && !route.active;
    const cls = active ? "lane-line active" : paused ? "lane-line paused" : "lane-line";
    return `<line class="${cls}" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" />`;
  }).join("");
}

function renderParcels(): void {
  const state = controller.state;
  const host = el("parcels");
  const dots: string[] = [];
  for (const r of state.routes) {
    if (r.ownerId !== PLAYER_ID || !r.delivery) continue;
    const dest = r.delivery.dest;
    const src = r.from === dest ? r.to : r.from;
    const progress = 1 - r.delivery.arrivalIn / TRAVEL_TIME;
    const a = CITY_POS[src];
    const b = CITY_POS[dest];
    const x = a.x + (b.x - a.x) * progress;
    const y = a.y + (b.y - a.y) * progress;
    dots.push(
      `<div class="parcel" style="left:${x}%;top:${y}%" title="${r.delivery.quantity} ${goodLabel(r.delivery.good)} → ${dest}">
        ${goodIcon(r.delivery.good)}<span class="parcel-q">${r.delivery.quantity}</span>
      </div>`,
    );
  }
  host.innerHTML = dots.join("");
}

function goodOptions(): string {
  return (
    `<option value="">Auto (bästa)</option>` +
    GOODS.map((g) => `<option value="${g}">${goodIcon(g)} ${goodLabel(g)}</option>`).join("")
  );
}

function renderRoutes(): void {
  const host = el("routes");
  host.innerHTML = LANES.map((lane) => {
    const r = controller.playerRoute(lane.id);
    if (!r) {
      return `<div class="route-card inactive">
        <div class="route-title">${lane.from} – ${lane.to}</div>
        <div class="route-actions">
          <select class="good-select" id="good-${lane.id}">${goodOptions()}</select>
          <button class="btn btn-primary" data-action="activate" data-lane="${lane.id}">Öppna rutt</button>
        </div>
        <div class="route-fee">Avgift ${controller.config.routing.activationFee} mynt</div>
      </div>`;
    }
    const d = r.delivery;
    const status = d
      ? `<span class="badge shipping">🚚 ${d.quantity} ${goodIcon(d.good)} → ${d.dest} · ${d.arrivalIn}d</span>`
      : r.active
        ? `<span class="badge idle">Söker spread…</span>`
        : `<span class="badge paused">⏸ Pausad</span>`;
    return `<div class="route-card ${r.active ? "active" : "paused"}">
      <div class="route-title">${lane.from} – ${lane.to} ${r.good ? `<small>(${goodLabel(r.good)})</small>` : ""}</div>
      <div class="route-status">${status}</div>
      <div class="route-meta">
        <span class="prio">Prioritet ${r.priority}</span>
        <button class="btn tiny" data-action="prio-down" data-lane="${lane.id}">−</button>
        <button class="btn tiny" data-action="prio-up" data-lane="${lane.id}">+</button>
      </div>
      <div class="route-actions">
        ${
          r.active
            ? `<button class="btn" data-action="pause" data-lane="${lane.id}">⏸ Pausa</button>`
            : `<button class="btn btn-primary" data-action="resume" data-lane="${lane.id}">▶ Återuppta</button>`
        }
        <button class="btn btn-force" data-action="force" data-lane="${lane.id}">⚡ Tvinga leverans</button>
      </div>
    </div>`;
  }).join("");
}

function renderLog(): void {
  const host = el("log");
  const entries = controller.log.slice(-14).reverse();
  host.innerHTML = entries
    .map((e) => `<div class="log-row log-${e.kind}"><span class="log-tick">d${e.tick}</span>${e.text}</div>`)
    .join("");
}

// ---- Byggpanel (0.3): klicka en stad → investera i produktion --------------
let selectedCity: string | null = null;

function levelDots(level: number, pending: number): string {
  const dots: string[] = [];
  for (let i = 1; i <= 3; i++) {
    const on = i <= level ? "on" : i <= pending ? "pending" : "";
    dots.push(`<span class="lvl-dot ${on}"></span>`);
  }
  return `<span class="lvl-dots">${dots.join("")}</span>`;
}

function renderBuildPanel(): void {
  const panel = el("build-panel");
  if (!selectedCity) {
    panel.classList.add("hidden");
    return;
  }
  const city = controller.state.cities.find((c) => c.id === selectedCity);
  if (!city) {
    panel.classList.add("hidden");
    return;
  }
  panel.classList.remove("hidden");
  const buildTime = controller.config.investment.buildTime;
  const statByGood = new Map(controller.buildingStats().map((s) => [s.good, s]));
  const rows = GOODS.map((g) => {
    const b = controller.playerBuilding(city.id, g);
    const native = controller.isNativeGood(city.id, g);
    const cost = controller.nextInvestCost(city.id, g);
    const effect = controller.effectAtNextLevel(city.id, g);
    const level = b?.level ?? 0;
    const pending = b?.pendingLevel ?? 0;
    const building = b && b.buildTicksRemaining > 0;
    const affordable = controller.canInvest(city.id, g);

    let action: string;
    if (building) {
      const pct = Math.round((1 - b!.buildTicksRemaining / buildTime) * 100);
      action = `<div class="bp-progress"><div class="bp-fill" style="width:${pct}%"></div><span>${b!.buildTicksRemaining}d kvar</span></div>`;
    } else if (cost === undefined) {
      action = `<span class="bp-max">Maxnivå ✦</span>`;
    } else {
      const label = level > 0 ? `Uppgradera → ${level + 1}` : "Bygg";
      action = `<button class="btn ${affordable ? "btn-primary" : ""} bp-btn" ${affordable ? "" : "disabled"} data-build="${g}">
          ${label} · ${cost.toLocaleString("sv-SE")}<br><small>+${effect.toFixed(0)}/dag ${goodIcon(g)}</small>
        </button>`;
    }
    // Debug: ROI-block per ägd byggnad (insats/utdelning/netto/payback).
    const stat = statByGood.get(g);
    const roi =
      debug && stat
        ? (() => {
            const netCls = stat.net >= 0 ? "roi-pos" : "roi-neg";
            const payback =
              stat.net >= 0
                ? "återbetald ✓"
                : stat.paybackDays === null
                  ? "ingen payback i sikte"
                  : `≈ ${Math.round(stat.paybackDays)} dagar`;
            return `<div class="bp-roi">
              <div class="roi-row"><span>Insats</span><span>${money(stat.invested)}</span></div>
              <div class="roi-row"><span>Utdelning ack.</span><span>${money(stat.cumulativeDividends)}</span></div>
              <div class="roi-row"><span>Netto</span><span class="${netCls}">${money(stat.net, true)}</span></div>
              <div class="roi-row"><span>Utdelning/dag ≈</span><span>${stat.dividendPerDay.toFixed(1)}</span></div>
              <div class="roi-row"><span>Payback</span><span>${payback}</span></div>
            </div>`;
          })()
        : "";
    return `<div class="bp-row">
      <div class="bp-good">
        <span class="bp-icon">${goodIcon(g)}</span>
        <div>
          <div class="bp-name">${goodLabel(g)} ${native ? '<span class="bp-native" title="Hemmavara: full effekt">native</span>' : '<span class="bp-foreign" title="Ej hemmavara: halv effekt">import</span>'}</div>
          ${levelDots(level, pending)}
        </div>
      </div>
      <div class="bp-action">${action}</div>
    </div>${roi}`;
  }).join("");

  panel.innerHTML = `
    <div class="bp-head">
      <div><span class="tag">${city.id}</span> <strong>${city.name}</strong></div>
      <button class="bp-close" data-build-close="1">✕</button>
    </div>
    <p class="bp-hint">Investera i produktion. Du får utdelning på det som marknaden faktiskt köper — bygg där varan är knapp.</p>
    <div class="bp-rows">${rows}</div>
    <div class="bp-foot">Kassa: <strong>${money(controller.cash())}</strong></div>
  `;
}

function onNodeClick(ev: Event): void {
  const node = (ev.target as HTMLElement).closest("[data-city]") as HTMLElement | null;
  if (!node) return;
  const id = node.dataset.city!;
  selectedCity = selectedCity === id ? null : id;
  render();
}

function onBuildPanelClick(ev: Event): void {
  const target = ev.target as HTMLElement;
  if (target.closest("[data-build-close]")) {
    selectedCity = null;
    render();
    return;
  }
  const btn = target.closest("[data-build]") as HTMLElement | null;
  if (!btn || (btn as HTMLButtonElement).disabled) return;
  const good = btn.dataset.build as Good;
  controller.invest(selectedCity!, good);
  flashButton(btn);
  render();
}

// ---- Dopamin: tickande nettoförmögenhet + flytande siffror ---------------
let targetNetWorth = controller.netWorth();
let shownNetWorth = targetNetWorth;

function pulseNetWorth(): void {
  const node = el("networth");
  node.classList.remove("pulse");
  void node.offsetWidth; // tvinga omstart av animationen
  node.classList.add("pulse");
}

function animate(): void {
  // Ease displayed value toward target så siffran "tickar" i stället för att hoppa.
  const diff = targetNetWorth - shownNetWorth;
  if (Math.abs(diff) > 0.5) {
    shownNetWorth += diff * 0.18;
  } else {
    shownNetWorth = targetNetWorth;
  }
  el("networth").textContent = money(shownNetWorth);
  requestAnimationFrame(animate);
}

function spawnFloat(cityId: string, text: string, kind: "gain" | "loss" | "alarm" | "dividend"): void {
  const pos = CITY_POS[cityId];
  const node = document.createElement("div");
  node.className = `float float-${kind}`;
  node.style.left = `${pos.x}%`;
  node.style.top = `${pos.y}%`;
  node.textContent = text;
  el("floats").appendChild(node);
  node.addEventListener("animationend", () => node.remove());
}

// ---- Debug: toasts + orsakslogg + CSV-export ------------------------------
function spawnToast(text: string, kind: "good" | "bad" | "info"): void {
  const node = document.createElement("div");
  node.className = `toast toast-${kind}`;
  node.textContent = text;
  el("toasts").appendChild(node);
  window.setTimeout(() => node.classList.add("leaving"), 5200);
  node.addEventListener("transitionend", () => {
    if (node.classList.contains("leaving")) node.remove();
  });
}

function renderCausalLog(): void {
  if (!debug) return;
  const host = el("causal-log");
  const rows = causalLog.slice(-24).reverse();
  host.innerHTML = rows.length
    ? rows
        .map((e) => {
          const icon = e.kind === "breakeven" ? "🎉" : e.kind === "bleeding" ? "💸" : "📉";
          return `<div class="causal-row causal-${e.kind}"><span class="log-tick">d${e.day}</span>${icon} ${e.text}</div>`;
        })
        .join("")
    : `<div class="causal-empty">Inga händelser än — bygg något och låt marknaden reagera.</div>`;
}

function exportCSV(): void {
  const csv = controller.ledgerCSV();
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `buildings-day${controller.state.tick}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ---- Händelsehantering ----------------------------------------------------
function onRoutesClick(ev: Event): void {
  const target = (ev.target as HTMLElement).closest("[data-action]") as HTMLElement | null;
  if (!target) return;
  const lane = target.dataset.lane!;
  const laneDef = LANES.find((l) => l.id === lane) as Lane;
  switch (target.dataset.action) {
    case "activate": {
      const sel = document.getElementById(`good-${lane}`) as HTMLSelectElement | null;
      const good = sel && sel.value ? (sel.value as Good) : undefined;
      controller.activateLane(laneDef, good);
      break;
    }
    case "pause":
      controller.pause(lane);
      break;
    case "resume":
      controller.resume(lane);
      break;
    case "force":
      controller.forceDelivery(lane);
      flashButton(target);
      break;
    case "prio-up":
      controller.bumpPriority(lane, +1);
      break;
    case "prio-down":
      controller.bumpPriority(lane, -1);
      break;
  }
  render();
}

function flashButton(btn: HTMLElement): void {
  btn.classList.remove("flash");
  void btn.offsetWidth;
  btn.classList.add("flash");
}

function renderShocks(): void {
  const host = el("shocks");
  host.innerHTML = SHOCK_PRESETS.map(
    (p) => `<button class="btn btn-shock" data-shock="${p.id}">${p.label}</button>`,
  ).join("");
}

function onShocksClick(ev: Event): void {
  const btn = (ev.target as HTMLElement).closest("[data-shock]") as HTMLElement | null;
  if (!btn) return;
  const preset = SHOCK_PRESETS.find((p) => p.id === btn.dataset.shock);
  if (preset) triggerShock(preset);
}

// ---- Init -----------------------------------------------------------------
function setSpeed(next: number): void {
  speed = next;
  for (const b of Array.from(document.querySelectorAll<HTMLButtonElement>(".speed"))) {
    b.classList.toggle("selected", Number(b.dataset.speed) === speed);
  }
}

function init(): void {
  el<HTMLButtonElement>("playpause").addEventListener("click", () => setPlaying(!playing));
  el<HTMLButtonElement>("step").addEventListener("click", () => {
    if (!playing) doTick();
  });
  el("speeds").addEventListener("click", (ev) => {
    const b = (ev.target as HTMLElement).closest(".speed") as HTMLElement | null;
    if (b) setSpeed(Number(b.dataset.speed));
  });
  el("routes").addEventListener("click", onRoutesClick);
  el("shocks").addEventListener("click", onShocksClick);
  el("nodes").addEventListener("click", onNodeClick);
  el("build-panel").addEventListener("click", onBuildPanelClick);
  el<HTMLButtonElement>("debug-toggle").addEventListener("click", () => setDebug(!debug));
  el<HTMLButtonElement>("export-csv").addEventListener("click", exportCSV);

  // Vy-växlare (0.4): classic 3-stadsvy ↔ kartvy. Kartvyn monteras lat en gång.
  // 0.14 "Kartvyn": kartan är STANDARDVYN (hjälten); classic demoteras bakom växlaren.
  let mapMounted = false;
  function switchView(mapView: boolean): void {
    for (const btn of Array.from(document.querySelectorAll<HTMLElement>(".view-btn"))) {
      btn.classList.toggle("selected", (btn.dataset.view === "map") === mapView);
    }
    document.body.classList.toggle("map-mode", mapView);
    el("classic-view").classList.toggle("hidden", mapView);
    el("map-view").classList.toggle("hidden", !mapView);
    if (mapView) {
      if (playing) setPlaying(false); // pausa classic-loopen
      if (!mapMounted) {
        mountMapView(el("map-view"), 1);
        mapMounted = true;
      }
    }
  }
  el("view-toggle").addEventListener("click", (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLElement>(".view-btn");
    if (!b) return;
    switchView(b.dataset.view === "map");
  });

  setSpeed(1);
  setDebug(debug); // sätter body-klass + knappstatus utifrån ?debug=1
  renderShocks();
  render();
  switchView(true); // 0.14: starta i kartläge (kartan som hjälte)
  requestAnimationFrame(animate);
}

init();
