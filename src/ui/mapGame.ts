/**
 * Kart-kontroller (0.4 "Grundaren") — en tunn adapter ovanpå kärnan för kartläget.
 * Parallell till GameController (classic), men map-medveten: spelaren grundar
 * städer fritt på en genererad karta, kopplar rutter mellan dem och investerar.
 *
 * Ingen spellogik bor här; grundande/validering är kärnans ansvar. Kontrollern
 * gör en FÖRHANDSVISNING (previewSite) med samma regler för UI:t innan köp —
 * kärnan förblir sanningskällan vid faktisk grundning (ogiltigt = no-op).
 */

import { Engine } from "../engine/engine";
import { createMapConfig } from "../engine/config";
import { GOODS } from "../engine/types";
import type { Good, GameState, RouteState, BuildingState, BuildingKind, ColonyBuilding, GoodMap, SubmarketFlow } from "../engine/types";
import { profileFromHinterland, hexDistance, hasWaterAccess, RESOURCE_YIELD } from "../engine/map";
import type { GameMap } from "../engine/map";
import { analyzeResourceControl, analyzeImportDependence } from "../engine/controlAnalysis";
import type { ResourceControlAnalysis, CityImportDependence } from "../engine/controlAnalysis";
import { BuildingLedger } from "../telemetry/buildingLedger";
import type { BuildingStat, LedgerEvent } from "../telemetry/buildingLedger";
import { buildBotContext } from "../bots/harness";
import { RivalBot } from "../bots/rivalBot";
import type { Bot, BotContext } from "../bots/types";
import { PLAYER_ID, goodLabel, type Arrival, type Dividend, type LogEntry } from "./game";

export const MAP_START_CASH = 15_000;

/** AI-motståndaren (0.5 "Rivalen"): egen kassa/städer/rutter, samma regler. */
export const RIVAL_ID = "rival";

export interface StrategicControlSummary {
  ownCities: number;
  ownMarkets: number;
  activeRoutes: number;
  connectedCities: number;
  ports: number;
}

/** Svenska etiketter för colony-byggnadstyper (0.16). */
export const COLONY_KIND_LABEL: Record<BuildingKind, string> = {
  woodCutter: "Sågverk",
  ironMiner: "Gruva",
  quarry: "Stenbrott",
  farm: "Gård",
  fishery: "Fiskeläge",
  brewery: "Bryggeri",
  smelter: "Smältverk",
  workshop: "Verkstad",
};

/** Förhandsvisning av ett grundningsläge (för UI:t innan köp). */
export interface SitePreview {
  x: number;
  y: number;
  inBounds: boolean;
  onWater: boolean;
  /** Ligger inom ensamrätts-radien till en befintlig stad (för nära). */
  tooClose: boolean;
  /** Har egna städer men läget är utom räckvidd från alla. */
  outOfRange: boolean;
  affordable: boolean;
  /** Sammantaget: går att grunda här just nu. */
  valid: boolean;
  reason: string;
  /** Produktionsprofil från omlandet (skörderadie). */
  profile: Partial<GoodMap>;
  cost: number;
}

const HISTORY_LEN = 160;
const TREND_LOOKBACK = 24;
const TREND_EPS = 0.01;
export type Trend = "up" | "down" | "flat";

export class MapController {
  readonly config = createMapConfig(1, { dynamics: true, distance: true, ports: true, colony: true, resolution: 3 });
  readonly map: GameMap;
  private engine: Engine;
  private history: { prices: Record<string, Record<Good, number>> }[] = [];
  private _log: LogEntry[] = [];
  private _lastDividends: Dividend[] = [];
  private _lastTierUps: { cityId: string; name: string; tier: string }[] = [];
  private ledger: BuildingLedger;
  private _ledgerEvents: LedgerEvent[] = [];
  private routeSeq = 0;
  /** AI-motståndaren + dess publika kontext (0.5). Kör ett drag per tick. */
  private rivalBot: Bot;
  private rivalCtx: BotContext;
  private _lastRivalEvent: string | null = null;

  constructor(seed = 1) {
    this.config = createMapConfig(seed, { dynamics: true, distance: true, ports: true, colony: true, resolution: 3 });
    this.config.traders = [
      { id: PLAYER_ID, startCash: MAP_START_CASH, startCity: "" },
      { id: RIVAL_ID, startCash: MAP_START_CASH, startCity: "" },
    ];
    this.engine = new Engine(this.config);
    this.map = this.engine.getMap()!;
    this.ledger = new BuildingLedger(this.config, PLAYER_ID);
    this.rivalBot = new RivalBot();
    this.rivalCtx = buildBotContext(this.config, RIVAL_ID);
    this.snapshot();
  }

  get state(): GameState {
    return this.engine.getState();
  }

  get log(): readonly LogEntry[] {
    return this._log;
  }

  get founding() {
    return this.config.founding!;
  }

  cash(state = this.state): number {
    return state.traders.find((t) => t.id === PLAYER_ID)?.cash ?? 0;
  }

  /** Städer spelaren grundat (klassiska utan ägare räknas som egna för bakåtkompat). */
  ownCities(state = this.state) {
    return state.cities.filter((c) => c.pos && (c.owner === PLAYER_ID || c.owner === undefined));
  }

  /** AI-motståndarens grundade städer (0.5). */
  rivalCities(state = this.state) {
    return state.cities.filter((c) => c.pos && c.owner === RIVAL_ID);
  }

  /** Härledd översikt av spelarens nätverkskontroll för kartans UI. */
  strategicControl(state = this.state): StrategicControlSummary {
    const own = this.ownCities(state);
    const routes = this.playerRoutes(state).filter((r) => r.active);
    const connected = new Set<string>();
    for (const route of routes) {
      connected.add(route.from);
      connected.add(route.to);
    }
    const markets = new Set(own.map((city) => city.marketId ?? city.id));
    const ports = state.ports.filter((port) => port.ownerId === PLAYER_ID && port.level > 0).length;
    return {
      ownCities: own.length,
      ownMarkets: markets.size,
      activeRoutes: routes.length,
      connectedCities: connected.size,
      ports,
    };
  }

  resourceControl(state = this.state): ResourceControlAnalysis {
    return analyzeResourceControl(state, this.config);
  }

  importDependence(state = this.state): CityImportDependence[] {
    return analyzeImportDependence(state, this.config);
  }

  /** AI-motståndarens rutter (0.5). */
  rivalRoutes(state = this.state): RouteState[] {
    return state.routes.filter((r) => r.ownerId === RIVAL_ID);
  }

  /** Senaste notabla rival-händelse för rival-panelen ("Rivalen grundade …"). */
  get lastRivalEvent(): string | null {
    return this._lastRivalEvent;
  }

  /** Rivalens nettoförmögenhet (kapplöpningskänsla — relativ jämförelse i UI:t). */
  rivalNetWorth(state = this.state): number {
    const r = state.traders.find((t) => t.id === RIVAL_ID);
    let nw = r ? r.cash : 0;
    for (const rt of state.routes) {
      if (rt.ownerId !== RIVAL_ID || !rt.delivery) continue;
      const dest = state.cities.find((c) => c.id === rt.delivery!.dest);
      if (dest) nw += rt.delivery.quantity * dest.prices[rt.delivery.good];
    }
    for (const b of state.buildings) {
      if (b.ownerId === RIVAL_ID) nw += this.bookValue(b);
    }
    return nw;
  }

  /**
   * AI-motståndaren agerar ETT drag (0.5): samma regler, egen kassa. Körs i början
   * av varje tick (efter spelarens redan applicerade drag → människan "först").
   * Notabla händelser (ny stad/rutt) plockas upp för rival-panelen och loggen.
   * Deterministiskt: boten läser bara publik state, konsumerar ingen engine-RNG.
   */
  private runRival(): void {
    const before = this.engine.getState();
    const citiesBefore = before.cities.length;
    const routesBefore = before.routes.filter((r) => r.ownerId === RIVAL_ID).length;
    const decision = this.rivalBot.decide(before, this.rivalCtx);
    for (const a of decision.actions) this.engine.applyAction(a);
    if (decision.actions.length === 0) return;
    const after = this.engine.getState();
    if (after.cities.length > citiesBefore) {
      const nc = after.cities[after.cities.length - 1];
      this._lastRivalEvent = `Rivalen grundade ${this.cityName(nc.id)}`;
      this.pushLog({ tick: after.tick, kind: "rival", text: this._lastRivalEvent });
    }
    const routesAfter = after.routes.filter((r) => r.ownerId === RIVAL_ID).length;
    if (routesAfter > routesBefore) {
      this._lastRivalEvent = `Rivalen öppnade ${routesAfter - routesBefore} rutt(er)`;
      this.pushLog({ tick: after.tick, kind: "rival", text: this._lastRivalEvent });
    }
  }

  /** Ett simuleringssteg. Returnerar leveranser + utdelningar för dopamin-feedback. */
  tick(): { arrivals: Arrival[]; dividends: Dividend[] } {
    // AI-motståndaren gör sitt drag INNAN tick:en (människans redan applicerade drag
    // gäller — turordning: människan först, rivalen sedan). Deterministiskt per seed.
    this.runRival();
    const before = this.engine.getState();
    const landing = before.routes
      .filter((r) => r.ownerId === PLAYER_ID && r.delivery && r.delivery.arrivalIn === 1)
      .map((r) => ({ good: r.delivery!.good, quantity: r.delivery!.quantity, dest: r.delivery!.dest, paid: r.delivery!.paid }));

    this.engine.tick();
    const after = this.engine.getState();
    this.snapshot(after);
    const rawDividends = this.engine.getLastDividends();
    this._lastDividends = rawDividends
      .filter((d) => d.ownerId === PLAYER_ID)
      .map((d) => ({ cityId: d.cityId, good: d.good, amount: d.amount }));
    this._ledgerEvents.push(...this.ledger.record(after, rawDividends));

    // Tier-lyft (0.7): toast-underlag + händelselogg ("… har blivit Town!") — dopamin.
    this._lastTierUps = this.engine.getLastTierUps().map((t) => ({ cityId: t.cityId, name: t.name, tier: t.tier }));
    for (const t of this._lastTierUps) {
      const label = t.tier === "town" ? "Town" : t.tier === "city" ? "City" : t.tier;
      this.pushLog({ tick: after.tick, kind: "tier", text: `${this.cityName(t.cityId)} har blivit ${label}!` });
    }

    const coeff = this.config.marketImpactCoeff;
    const arrivals: Arrival[] = [];
    for (const l of landing) {
      const city = after.cities.find((c) => c.id === l.dest);
      if (!city) continue;
      const afterStock = city.inventory[l.good];
      const impact = 1 - coeff * (l.quantity / Math.max(1e-6, afterStock));
      const proceeds = l.quantity * city.prices[l.good] * Math.max(0, impact);
      const profit = proceeds - l.paid;
      arrivals.push({ cityId: l.dest, good: l.good, quantity: l.quantity, profit });
      this.pushLog({
        tick: after.tick,
        kind: "delivery",
        text: `Leverans till ${this.cityName(l.dest)}: ${l.quantity} ${goodLabel(l.good)}  ${signed(profit)}`,
      });
    }
    return { arrivals, dividends: this._lastDividends.slice() };
  }

  get lastDividends(): readonly Dividend[] {
    return this._lastDividends;
  }

  /** Städer som lyfte en tier detta tick (0.7) — underlag för toast-feedback. */
  get lastTierUps(): readonly { cityId: string; name: string; tier: string }[] {
    return this._lastTierUps;
  }

  /** Nettoförmögenhet: kassa + last i transit + bokfört värde av ägda byggnader. */
  netWorth(state = this.state): number {
    const player = state.traders.find((t) => t.id === PLAYER_ID);
    let nw = player ? player.cash : 0;
    for (const r of state.routes) {
      if (r.ownerId !== PLAYER_ID || !r.delivery) continue;
      const dest = state.cities.find((c) => c.id === r.delivery!.dest);
      if (dest) nw += r.delivery.quantity * dest.prices[r.delivery.good];
    }
    for (const b of state.buildings) {
      if (b.ownerId !== PLAYER_ID) continue;
      nw += this.bookValue(b);
    }
    return nw;
  }

  private bookValue(b: BuildingState): number {
    const costs = this.config.investment.costs[b.good];
    const levels = Math.max(b.level, b.pendingLevel);
    let v = 0;
    for (let i = 0; i < levels; i++) v += costs[i];
    return v;
  }

  // ---- Grundande ----------------------------------------------------------

  /** Förhandsvisar ett läge med kärnans regler (för UI:t innan köp). */
  previewSite(x: number, y: number, state = this.state): SitePreview {
    const f = this.founding;
    // Kärnans FAKTISKA (skalade) kostnad för spelarens nästa stad — samma siffra som
    // debiteras i foundCity. Platt f.cost skulle annars visa "har råd" för ett köp
    // motorn tyst avvisar (skalkostnaden överstiger kassan) → grundnings-buggen.
    const cost = this.engine.foundingCostFor(PLAYER_ID);
    const base: SitePreview = {
      x, y,
      inBounds: false, onWater: false, tooClose: false, outOfRange: false,
      affordable: this.cash(state) >= cost, valid: false, reason: "", profile: {}, cost,
    };
    const inBounds =
      Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < this.map.width && y < this.map.height;
    base.inBounds = inBounds;
    if (!inBounds) {
      base.reason = "Utanför kartan";
      return base;
    }
    base.profile = profileFromHinterland(this.map, x, y, f.harvestRadius);
    const onWater = this.map.tiles[y * this.map.width + x].terrain === "water";
    base.onWater = onWater;
    if (onWater) {
      base.reason = "Vatten — kan inte grunda här";
      return base;
    }
    const own = this.ownCities(state);
    // Ensamrätt/startskydd (0.5) gäller mot ALLA städer: en rivals HUVUDSTAD
    // (isCapital) radierar den större startExclusionRadius (sabotage-skydd), övriga
    // städer den vanliga exclusionRadius.
    const startExcl = f.startExclusionRadius ?? f.exclusionRadius;
    let tooClose = false;
    for (const c of state.cities) {
      if (!c.pos) continue;
      const isRivalCapital = c.owner !== PLAYER_ID && c.owner !== undefined && c.isCapital === true;
      const eff = isRivalCapital ? startExcl : f.exclusionRadius;
      if (hexDistance(x, y, c.pos.x, c.pos.y) < eff) {
        tooClose = true;
        break;
      }
    }
    base.tooClose = tooClose;
    if (tooClose) {
      base.reason = "För nära en befintlig stad (ensamrätt/startskydd)";
      return base;
    }
    if (own.length > 0) {
      const inReach = own.some((c) => c.pos && hexDistance(x, y, c.pos.x, c.pos.y) <= f.rangeRadius);
      base.outOfRange = !inReach;
      if (!inReach) {
        base.reason = "Utom räckvidd från dina städer";
        return base;
      }
    }
    if (!base.affordable) {
      base.reason = `För dyrt (${cost} mynt)`;
      return base;
    }
    base.valid = true;
    base.reason = own.length === 0 ? "Första staden — fri placering" : "Går att grunda";
    return base;
  }

  /** Grundar en stad om läget är giltigt. Returnerar stadens id, annars null. */
  foundCity(x: number, y: number): string | null {
    const before = this.state.cities.length;
    const preview = this.previewSite(x, y);
    if (!preview.valid) return null;
    const cost = preview.cost; // faktisk debiterad kostnad (skalad) — loggas exakt
    this.engine.applyAction({ type: "foundCity", ownerId: PLAYER_ID, x, y });
    const after = this.state;
    if (after.cities.length <= before) return null; // kärnan avvisade
    const founded = after.cities[after.cities.length - 1];
    this.pushLog({
      tick: after.tick,
      kind: "activate",
      text: `Grundade ${this.cityName(founded.id)} (${x},${y})  −${cost}`,
    });
    return founded.id;
  }

  // ---- Rutter (dynamiska par av grundade städer) --------------------------

  playerRoutes(state = this.state): RouteState[] {
    return state.routes.filter((r) => r.ownerId === PLAYER_ID);
  }

  /**
   * Submarknadsflöden som rör spelarens städer (0.8): varor på väg mellan en
   * submarknads buffert och dess hubs pool. Ritas som paket på kartan.
   */
  submarketFlows(state = this.state): SubmarketFlow[] {
    const own = new Set(this.ownCities(state).map((c) => c.id));
    return state.submarketFlows.filter((f) => own.has(f.subId) || own.has(f.hubId));
  }

  /** Hubben (huvudmarknaden) en stad tillhör — sig själv om den redan är hub. */
  hubOf(cityId: string, state = this.state) {
    const c = state.cities.find((x) => x.id === cityId);
    if (!c) return undefined;
    return state.cities.find((x) => x.id === (c.marketId ?? c.id));
  }

  routeBetween(a: string, b: string, state = this.state): RouteState | undefined {
    return this.playerRoutes(state).find(
      (r) => (r.from === a && r.to === b) || (r.from === b && r.to === a),
    );
  }

  /** Är leden mellan två städer en vattenled (billig transport, 0.6)? För UI-distinktion. */
  isWaterRoute(fromId: string, toId: string): boolean {
    return this.engine.isWaterRoute(fromId, toId);
  }

  /**
   * Billigaste-vägens hexar mellan två städer (0.12 "Sundet"). För att rita rutten längs
   * sin FAKTISKA väg (följer vattnet, svänger runt sund) i st.f. ett rakt streck. null i
   * platt läge (fall tillbaka på rak linje).
   */
  routePath(fromId: string, toId: string): { x: number; y: number }[] | null {
    const p = this.engine.routePath(fromId, toId);
    if (!p) return null;
    return p.path.map((i) => ({ x: i % this.map.width, y: Math.floor(i / this.map.width) }));
  }

  activateRoute(from: string, to: string, good?: Good): void {
    if (from === to || this.routeBetween(from, to)) return;
    if (this.cash() < this.config.routing.activationFee) return;
    const routeId = `r${this.routeSeq++}-${from}-${to}`;
    this.engine.applyAction({
      type: "activateRoute",
      routeId,
      ownerId: PLAYER_ID,
      from,
      to,
      ...(good ? { good } : {}),
    });
    this.pushLog({
      tick: this.state.tick,
      kind: "activate",
      text: `Rutt ${this.cityName(from)}–${this.cityName(to)} öppnad${good ? ` (${goodLabel(good)})` : " (auto)"}  −${this.config.routing.activationFee}`,
    });
  }

  pause(routeId: string): void {
    this.engine.applyAction({ type: "pauseRoute", routeId });
    this.pushLog({ tick: this.state.tick, kind: "intervene", text: `Rutt pausad` });
  }

  resume(routeId: string): void {
    this.engine.applyAction({ type: "resumeRoute", routeId });
    this.pushLog({ tick: this.state.tick, kind: "intervene", text: `Rutt återupptagen` });
  }

  bumpPriority(routeId: string, delta: number): void {
    const r = this.state.routes.find((x) => x.id === routeId);
    if (!r) return;
    const priority = Math.max(0, r.priority + delta);
    this.engine.applyAction({ type: "prioritizeRoute", routeId, priority });
  }

  forceDelivery(routeId: string): void {
    this.engine.applyAction({ type: "forceDelivery", routeId, quantity: this.config.routing.deliveryVolume });
    this.pushLog({ tick: this.state.tick, kind: "intervene", text: `Tvingad leverans` });
  }

  // ---- Investeringar (samma modell som classic) ---------------------------

  playerBuilding(cityId: string, good: Good): BuildingState | undefined {
    return this.state.buildings.find((b) => b.cityId === cityId && b.good === good && b.ownerId === PLAYER_ID);
  }

  nextInvestCost(cityId: string, good: Good): number | undefined {
    const costs = this.config.investment.costs[good];
    const b = this.playerBuilding(cityId, good);
    if (!b) return costs[0];
    if (b.level >= 3) return undefined;
    return costs[b.level];
  }

  isNativeGood(cityId: string, good: Good): boolean {
    const city = this.config.cities.find((c) => c.id === cityId);
    if (!city) return false;
    if ((city.production[good] ?? 0) > 0) return true;
    return city.refineries.some((r) => r.output === good);
  }

  effectAtNextLevel(cityId: string, good: Good): number {
    const b = this.playerBuilding(cityId, good);
    const nextLevel = b ? b.level + 1 : 1;
    const factor = this.isNativeGood(cityId, good) ? 1 : this.config.investment.foreignFactor;
    return this.config.investment.effectPerLevel[good] * nextLevel * factor;
  }

  canInvest(cityId: string, good: Good): boolean {
    const cost = this.nextInvestCost(cityId, good);
    if (cost === undefined || this.cash() < cost) return false;
    const b = this.playerBuilding(cityId, good);
    if (b && b.buildTicksRemaining > 0) return false;
    return true;
  }

  invest(cityId: string, good: Good): void {
    if (!this.canInvest(cityId, good)) return;
    const b = this.playerBuilding(cityId, good);
    const cost = this.nextInvestCost(cityId, good)!;
    if (b) {
      this.engine.applyAction({ type: "investUpgrade", cityId, good, ownerId: PLAYER_ID });
      this.pushLog({ tick: this.state.tick, kind: "invest", text: `${goodLabel(good)} i ${this.cityName(cityId)} → nivå ${b.level + 1}  −${cost}` });
    } else {
      this.engine.applyAction({ type: "investBuild", cityId, good, ownerId: PLAYER_ID });
      this.pushLog({ tick: this.state.tick, kind: "invest", text: `${goodLabel(good)} i ${this.cityName(cityId)}: bygge påbörjat  −${cost}` });
    }
  }

  // ---- Kolonier (0.16) ----------------------------------------------------

  /** Är colony-läget på (byggnadsdrivna städer)? */
  get colonyEnabled(): boolean {
    return !!this.config.colony;
  }

  /** Colony-parametrar (radier/kostnader) för UI. */
  get colonyConfig() {
    return this.config.colony!;
  }

  /** Spelarens placerade colony-byggnader i en stad. */
  playerColonyBuildings(cityId: string, state = this.state): ColonyBuilding[] {
    return state.colonyBuildings.filter((b) => b.cityId === cityId && b.ownerId === PLAYER_ID);
  }

  /** Alla colony-byggnader (för kart-rendering av glyfer). */
  colonyBuildings(state = this.state): ColonyBuilding[] {
    return state.colonyBuildings;
  }

  /** Stadens byggbara radie (hexringar). */
  buildableRadius(cityId: string): number {
    return this.engine.buildableRadius(cityId);
  }

  /** Kostnad för nästa nivå av en byggnadstyp (level=0 → bygga). */
  colonyBuildCost(kind: BuildingKind, level: number): number {
    return this.engine.colonyBuildCost(kind, level);
  }

  /** Rå extraktion/tick (före arbetskraft) för en byggnad — UI-avläsning. */
  colonyOutput(id: string): number {
    return this.engine.colonyOutputOf(id);
  }

  /**
   * Kan en byggnad av typ `kind` placeras på (x, y)? Speglar kärnans validering (ägd stad,
   * land, inom byggbar radie, ingen samma-typ-byggnad på hexen, råd) så UI:t kan avvisa med
   * tydlig orsak innan action. Kärnan förblir sanningskällan (ogiltigt = no-op).
   */
  canPlaceColony(cityId: string, kind: BuildingKind, x: number, y: number): { ok: boolean; reason: string } {
    const city = this.state.cities.find((c) => c.id === cityId);
    if (!city?.pos) return { ok: false, reason: "Ingen stad vald" };
    if (x < 0 || y < 0 || x >= this.map.width || y >= this.map.height) return { ok: false, reason: "Utanför kartan" };
    if (this.map.tiles[y * this.map.width + x].terrain === "water") return { ok: false, reason: "Kan inte bygga på hav" };
    if (hexDistance(x, y, city.pos.x, city.pos.y) > this.buildableRadius(cityId)) return { ok: false, reason: "Utanför byggbar radie" };
    if (this.state.colonyBuildings.some((b) => b.kind === kind && b.pos.x === x && b.pos.y === y)) {
      return { ok: false, reason: "Redan en sådan byggnad här" };
    }
    if (this.cash() < this.colonyBuildCost(kind, 0)) return { ok: false, reason: "För dyrt" };
    return { ok: true, reason: "" };
  }

  /** Placerar en colony-byggnad. Returnerar true om kärnan accepterade. */
  buildColony(cityId: string, kind: BuildingKind, x: number, y: number): boolean {
    const before = this.state.colonyBuildings.length;
    this.engine.applyAction({ type: "buildColonyBuilding", cityId, ownerId: PLAYER_ID, kind, x, y });
    const after = this.state;
    if (after.colonyBuildings.length <= before) return false;
    this.pushLog({
      tick: after.tick,
      kind: "invest",
      text: `${COLONY_KIND_LABEL[kind]} placerad i ${this.cityName(cityId)} (${x},${y})  −${this.colonyBuildCost(kind, 0)}`,
    });
    return true;
  }

  /** Uppgraderar en colony-byggnad ett steg. */
  upgradeColony(id: string): void {
    const b = this.state.colonyBuildings.find((x) => x.id === id && x.ownerId === PLAYER_ID);
    if (!b || b.buildTicksRemaining > 0 || b.level >= 3) return;
    const cost = this.colonyBuildCost(b.kind, b.level);
    if (this.cash() < cost) return;
    this.engine.applyAction({ type: "upgradeColonyBuilding", buildingId: id, ownerId: PLAYER_ID });
    this.pushLog({
      tick: this.state.tick,
      kind: "invest",
      text: `${COLONY_KIND_LABEL[b.kind]} i ${this.cityName(b.cityId)} → nivå ${b.level + 1}  −${cost}`,
    });
  }

  // ---- Hamnar (0.13) ------------------------------------------------------

  /** Svenska storleksetiketter per hamnnivå: 1=Kaj, 2=Hamn, 3=Storhamn. */
  private static readonly PORT_LABELS = ["Kaj", "Hamn", "Storhamn"] as const;

  portSizeLabel(level: number): string {
    return MapController.PORT_LABELS[Math.max(0, Math.min(2, level - 1))];
  }

  playerPort(cityId: string) {
    return this.state.ports.find((p) => p.cityId === cityId && p.ownerId === PLAYER_ID);
  }

  /** Sjö-laststorlek/leverans stadens FÄRDIGA hamn tillåter (0 = ingen hamn). */
  portCapacity(cityId: string): number {
    return this.engine.portCapacityOf(cityId);
  }

  /** Kan staden alls bära en hamn (kust/flod)? */
  cityHasWaterAccess(cityId: string): boolean {
    const c = this.state.cities.find((x) => x.id === cityId);
    return !!c?.pos && hasWaterAccess(this.map, c.pos.x, c.pos.y);
  }

  /** Kostnad för nästa hamnsteg (bygga kaj eller uppgradera), eller undefined om max. */
  nextPortCost(cityId: string): number | undefined {
    const pc = this.config.ports;
    if (!pc) return undefined;
    const p = this.playerPort(cityId);
    if (!p) return pc.costs[0];
    if (p.level >= 3) return undefined;
    return pc.costs[p.level];
  }

  /** Etikett för nästa hamnstorlek, eller undefined om redan maximal. */
  nextPortSizeLabel(cityId: string): string | undefined {
    const p = this.playerPort(cityId);
    const nextLevel = p ? p.level + 1 : 1;
    if (nextLevel > 3) return undefined;
    return this.portSizeLabel(nextLevel);
  }

  /** Går nästa hamnsteg att göra just nu? (portBlockReason ger skälet om inte.) */
  canActPort(cityId: string): boolean {
    return this.portBlockReason(cityId) === null;
  }

  /**
   * Varför kan nästa hamnsteg INTE göras (för UI), eller null om det går. Kaj fri i
   * kuststad; dock/storhamn kräver Town+ (tier-gate); kräver vattenaccess + råd + inget
   * pågående bygge.
   */
  portBlockReason(cityId: string): string | null {
    const pc = this.config.ports;
    if (!pc) return "Hamnar ej aktiva";
    if (!this.cityHasWaterAccess(cityId)) return "Ingen vattenaccess (kust/flod krävs)";
    const p = this.playerPort(cityId);
    if (p && p.buildTicksRemaining > 0) return "Bygge pågår";
    const nextLevel = p ? p.level + 1 : 1;
    if (nextLevel > 3) return "Redan storhamn";
    const needTier = pc.minTierByLevel[nextLevel - 1];
    const tier = this.state.cities.find((c) => c.id === cityId)?.tier ?? "village";
    const order = { village: 0, town: 1, city: 2 } as const;
    if (order[tier] < order[needTier]) return `${this.portSizeLabel(nextLevel)} kräver ${needTier === "town" ? "Town" : "City"}+`;
    const cost = this.nextPortCost(cityId);
    if (cost === undefined || this.cash() < cost) return `För dyrt (${cost} mynt)`;
    return null;
  }

  buildOrUpgradePort(cityId: string): void {
    if (!this.canActPort(cityId)) return;
    const p = this.playerPort(cityId);
    const cost = this.nextPortCost(cityId)!;
    if (p) {
      this.engine.applyAction({ type: "upgradePort", cityId, ownerId: PLAYER_ID });
      this.pushLog({ tick: this.state.tick, kind: "invest", text: `Hamn i ${this.cityName(cityId)} → ${this.portSizeLabel(p.level + 1)}  −${cost}` });
    } else {
      this.engine.applyAction({ type: "buildPort", cityId, ownerId: PLAYER_ID });
      this.pushLog({ tick: this.state.tick, kind: "invest", text: `Kaj i ${this.cityName(cityId)}: bygge påbörjat  −${cost}` });
    }
  }

  buildingStats(): BuildingStat[] {
    return this.ledger.rows(this.state);
  }

  drainLedgerEvents(): LedgerEvent[] {
    const out = this._ledgerEvents;
    this._ledgerEvents = [];
    return out;
  }

  ledgerCSV(): string {
    return this.ledger.toCSV(this.state);
  }

  // ---- Presentationstillstånd --------------------------------------------

  trend(cityId: string, good: Good): Trend {
    if (this.history.length < 2) return "flat";
    const cur = this.history[this.history.length - 1].prices[cityId]?.[good];
    const past = this.history[Math.max(0, this.history.length - 1 - TREND_LOOKBACK)].prices[cityId]?.[good];
    if (cur === undefined || past === undefined || past === 0) return "flat";
    const rel = (cur - past) / past;
    if (rel > TREND_EPS) return "up";
    if (rel < -TREND_EPS) return "down";
    return "flat";
  }

  /** Ett läsbart, kort namn för en grundad stad (id är "founded-i-x-y"). */
  cityName(id: string): string {
    const m = /^founded-(\d+)-/.exec(id);
    return m ? `Stad ${Number(m[1]) + 1}` : id;
  }

  private snapshot(state = this.state): void {
    const prices: Record<string, Record<Good, number>> = {};
    for (const c of state.cities) {
      prices[c.id] = {} as Record<Good, number>;
      for (const g of GOODS) prices[c.id][g] = c.prices[g];
    }
    this.history.push({ prices });
    if (this.history.length > HISTORY_LEN) this.history.shift();
  }

  private pushLog(entry: LogEntry): void {
    this._log.push(entry);
    if (this._log.length > 200) this._log.shift();
  }
}

/** Kort profil-etikett för förhandsvisning: "🌾18 🪵4 🔨0". */
export function profileLabel(profile: Partial<GoodMap>): string {
  const icon: Record<Good, string> = {
    grain: "🌾",
    timber: "🪵",
    beer: "🍺",
    tools: "🔨",
    fish: "🐟",
    stone: "🪨",
    ironOre: "⛏️",
    wool: "🐑",
    salt: "🧂",
    cloth: "🧵",
    steel: "⚙️",
  };
  // Visa de varor geografin faktiskt ger (grain/timber/tools via noder).
  const shown: Good[] = ["grain", "timber", "tools"];
  return shown.map((g) => `${icon[g]}${Math.round(profile[g] ?? 0)}`).join("  ");
}

/** Summan av nod-yields i en profil (för att sortera/jämföra lägen). */
export function profileTotal(profile: Partial<GoodMap>): number {
  return GOODS.reduce((s, g) => s + (profile[g] ?? 0), 0);
}

/** Referens till råvaru-yields (för legend/tooltip). */
export { RESOURCE_YIELD };

function signed(n: number): string {
  const sign = n > 0 ? "+" : n < 0 ? "−" : "";
  return `${sign}${Math.abs(Math.round(n)).toLocaleString("sv-SE")} mynt`;
}
