/**
 * Spelkontroller för M5-UI:t — en tunn adapter ovanpå den rena kärnan.
 * Ingen spellogik bor här; allt går via engine.applyAction / engine.tick.
 * Kontrollern håller BARA presentationstillstånd: prishistorik för trendpilar,
 * upptäckt av leveranser (för "+$"-dopamin) och nettoförmögenhet.
 *
 * Spelarrollen (pivot 0.2): strukturbyggare. Spelaren aktiverar rutter och
 * ingriper (pausa/prioritera/tvinga) — INTE manuell köp/sälj/frakt.
 */

import { Engine } from "../engine/engine";
import { createDefaultConfig } from "../engine/config";
import { GOODS } from "../engine/types";
import type { Good, GameState, RouteState, BuildingState, SimConfig } from "../engine/types";
import { BuildingLedger } from "../telemetry/buildingLedger";
import type { BuildingStat, LedgerEvent } from "../telemetry/buildingLedger";

export const PLAYER_ID = "player";
export const PLAYER_START_CASH = 50_000;

/** En handelsled mellan två städer (oriktad — kärnan väljer riktning per leverans). */
export interface Lane {
  id: string;
  from: string;
  to: string;
}

export const LANES: Lane[] = [
  { id: "AB", from: "A", to: "B" },
  { id: "AC", from: "A", to: "C" },
  { id: "BC", from: "B", to: "C" },
];

/** Abstrakt kartlayout (viewBox 0..100). Fult är fint. */
export const CITY_POS: Record<string, { x: number; y: number }> = {
  A: { x: 22, y: 26 },
  B: { x: 78, y: 30 },
  C: { x: 50, y: 80 },
};

export type Trend = "up" | "down" | "flat";

/** En leverans som just landat — underlag för flytande "+$"-feedback. */
export interface Arrival {
  cityId: string;
  good: Good;
  quantity: number;
  profit: number;
}

/** En utdelning som landat detta tick — underlag för flytande "+$"-feedback vid staden. */
export interface Dividend {
  cityId: string;
  good: Good;
  amount: number;
}

/** En rad i händelseloggen (dopamin + spårbarhet). */
export interface LogEntry {
  tick: number;
  text: string;
  kind: "delivery" | "activate" | "intervene" | "shock" | "invest" | "rival" | "tier";
}

const HISTORY_LEN = 160;
const TREND_LOOKBACK = 24;
const TREND_EPS = 0.01;

export class GameController {
  readonly config: SimConfig;
  private engine: Engine;
  private history: { prices: Record<string, Record<Good, number>> }[] = [];
  private _log: LogEntry[] = [];
  private _lastDividends: Dividend[] = [];
  private ledger: BuildingLedger;
  private _ledgerEvents: LedgerEvent[] = [];

  constructor(seed = 1) {
    this.config = createDefaultConfig(seed);
    this.config.traders = [{ id: PLAYER_ID, startCash: PLAYER_START_CASH, startCity: "A" }];
    this.engine = new Engine(this.config);
    this.ledger = new BuildingLedger(this.config, PLAYER_ID);
    this.snapshot();
  }

  get state(): GameState {
    return this.engine.getState();
  }

  get log(): readonly LogEntry[] {
    return this._log;
  }

  /** Ett simuleringssteg. Returnerar leveranser som landat (för "+$"-effekter). */
  tick(): Arrival[] {
    const before = this.engine.getState();
    // Leveranser med arrivalIn === 1 landar detta tick (kärnan dekrementerar sedan säljer).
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
    // Mata ROI-huvudboken och samla nya orsaks-/milstolpehändelser.
    this._ledgerEvents.push(...this.ledger.record(after, rawDividends));

    const coeff = this.config.marketImpactCoeff;
    const arrivals: Arrival[] = [];
    for (const l of landing) {
      const city = after.cities.find((c) => c.id === l.dest);
      if (!city) continue;
      // Lasten är redan inbokad i lagret efter tick → beräkna säljintäkt exakt.
      const afterStock = city.inventory[l.good];
      const impact = 1 - coeff * (l.quantity / Math.max(1e-6, afterStock));
      const proceeds = l.quantity * city.prices[l.good] * Math.max(0, impact);
      const profit = proceeds - l.paid;
      arrivals.push({ cityId: l.dest, good: l.good, quantity: l.quantity, profit });
      this.pushLog({
        tick: after.tick,
        kind: "delivery",
        text: `Leverans till ${l.dest}: ${l.quantity} ${goodLabel(l.good)}  ${money(profit, true)}`,
      });
    }
    return arrivals;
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

  /** Bokfört värde av en byggnad = summan av kostnaderna för uppnådda/pågående nivåer. */
  private bookValue(b: BuildingState): number {
    const costs = this.config.investment.costs[b.good];
    const levels = Math.max(b.level, b.pendingLevel);
    let v = 0;
    for (let i = 0; i < levels; i++) v += costs[i];
    return v;
  }

  cash(state = this.state): number {
    return state.traders.find((t) => t.id === PLAYER_ID)?.cash ?? 0;
  }

  /** Prisrörelse för en vara i en stad över de senaste ~24 tickarna. */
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

  playerRoute(laneId: string): RouteState | undefined {
    return this.state.routes.find((r) => r.id === laneId && r.ownerId === PLAYER_ID);
  }

  /** Aktivera en handelsled (engångsavgift dras av kärnan). Auto-vara = bästa spread. */
  activateLane(lane: Lane, good?: Good): void {
    if (this.playerRoute(lane.id)) return;
    if (this.cash() < this.config.routing.activationFee) return;
    this.engine.applyAction({
      type: "activateRoute",
      routeId: lane.id,
      ownerId: PLAYER_ID,
      from: lane.from,
      to: lane.to,
      ...(good ? { good } : {}),
    });
    this.pushLog({
      tick: this.state.tick,
      kind: "activate",
      text: `Rutt ${lane.from}–${lane.to} öppnad${good ? ` (${goodLabel(good)})` : " (auto)"}  −${this.config.routing.activationFee}`,
    });
  }

  pause(laneId: string): void {
    this.engine.applyAction({ type: "pauseRoute", routeId: laneId });
    this.pushLog({ tick: this.state.tick, kind: "intervene", text: `Rutt ${laneId} pausad` });
  }

  resume(laneId: string): void {
    this.engine.applyAction({ type: "resumeRoute", routeId: laneId });
    this.pushLog({ tick: this.state.tick, kind: "intervene", text: `Rutt ${laneId} återupptagen` });
  }

  bumpPriority(laneId: string, delta: number): void {
    const r = this.playerRoute(laneId);
    if (!r) return;
    const priority = Math.max(0, r.priority + delta);
    this.engine.applyAction({ type: "prioritizeRoute", routeId: laneId, priority });
    this.pushLog({ tick: this.state.tick, kind: "intervene", text: `Rutt ${laneId} prioritet → ${priority}` });
  }

  forceDelivery(laneId: string): void {
    this.engine.applyAction({ type: "forceDelivery", routeId: laneId, quantity: this.config.routing.deliveryVolume });
    this.pushLog({ tick: this.state.tick, kind: "intervene", text: `Rutt ${laneId}: tvingad leverans (${this.config.routing.deliveryVolume})` });
  }

  /** Chock-primitiv för "händelser": skala en stads produktion (t.ex. missväxt). */
  applyShock(cityId: string, good: Good, scale: number, label: string): void {
    this.engine.setProductionScale(cityId, good, scale);
    this.pushLog({ tick: this.state.tick, kind: "shock", text: label });
  }

  /** Utdelningar som betalats till spelaren senaste tick (för "+$"-floats vid staden). */
  get lastDividends(): readonly Dividend[] {
    return this._lastDividends;
  }

  /** ROI-statistik per ägd byggnad (debug-läge: insats/utdelning/netto/payback). */
  buildingStats(): BuildingStat[] {
    return this.ledger.rows(this.state);
  }

  /** Töm och returnera nya telemetrihändelser (orsakslogg + milstolpar) sedan förra anropet. */
  drainLedgerEvents(): LedgerEvent[] {
    const out = this._ledgerEvents;
    this._ledgerEvents = [];
    return out;
  }

  /** Per-byggnad CSV (för export/analys). */
  ledgerCSV(): string {
    return this.ledger.toCSV(this.state);
  }

  /** Spelarens byggnad för (stad, vara), om någon. */
  playerBuilding(cityId: string, good: Good): BuildingState | undefined {
    return this.state.buildings.find(
      (b) => b.cityId === cityId && b.good === good && b.ownerId === PLAYER_ID,
    );
  }

  /** Kostnaden för nästa steg (bygga nivå 1, eller uppgradera till nästa nivå). */
  nextInvestCost(cityId: string, good: Good): number | undefined {
    const costs = this.config.investment.costs[good];
    const b = this.playerBuilding(cityId, good);
    if (!b) return costs[0];
    if (b.level >= 3) return undefined; // maxnivå
    return costs[b.level];
  }

  /** Är varan native (produceras/förädlas) i staden? Halv effekt annars. */
  isNativeGood(cityId: string, good: Good): boolean {
    const city = this.config.cities.find((c) => c.id === cityId);
    if (!city) return false;
    if ((city.production[good] ?? 0) > 0) return true;
    return city.refineries.some((r) => r.output === good);
  }

  /** Bonusproduktion/tick som byggnaden skulle ge på nästa nivå (native = full, annars halv). */
  effectAtNextLevel(cityId: string, good: Good): number {
    const b = this.playerBuilding(cityId, good);
    const nextLevel = b ? b.level + 1 : 1;
    const factor = this.isNativeGood(cityId, good) ? 1 : this.config.investment.foreignFactor;
    return this.config.investment.effectPerLevel[good] * nextLevel * factor;
  }

  /** Kan spelaren bygga/uppgradera (har råd, ej mitt i bygge, ej maxnivå)? */
  canInvest(cityId: string, good: Good): boolean {
    const cost = this.nextInvestCost(cityId, good);
    if (cost === undefined || this.cash() < cost) return false;
    const b = this.playerBuilding(cityId, good);
    if (b && b.buildTicksRemaining > 0) return false; // bygge pågår
    return true;
  }

  /** Bygg ny byggnad eller uppgradera en befintlig för (stad, vara). */
  invest(cityId: string, good: Good): void {
    if (!this.canInvest(cityId, good)) return;
    const b = this.playerBuilding(cityId, good);
    const cost = this.nextInvestCost(cityId, good)!;
    if (b) {
      this.engine.applyAction({ type: "investUpgrade", cityId, good, ownerId: PLAYER_ID });
      this.pushLog({
        tick: this.state.tick,
        kind: "invest",
        text: `${goodLabel(good)} i ${cityId} uppgraderas → nivå ${b.level + 1}  −${cost}`,
      });
    } else {
      this.engine.applyAction({ type: "investBuild", cityId, good, ownerId: PLAYER_ID });
      this.pushLog({
        tick: this.state.tick,
        kind: "invest",
        text: `${goodLabel(good)} i ${cityId}: bygge påbörjat  −${cost}`,
      });
    }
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

export function goodLabel(g: Good): string {
  return {
    grain: "Spannmål",
    timber: "Timmer",
    beer: "Öl",
    tools: "Verktyg",
    fish: "Fisk",
    stone: "Sten",
    ironOre: "Järnmalm",
    wool: "Ull",
    salt: "Salt",
    cloth: "Kläde",
    steel: "Stål",
  }[g];
}

export function goodIcon(g: Good): string {
  return {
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
  }[g];
}

export function money(n: number, signed = false): string {
  const sign = signed && n > 0 ? "+" : n < 0 ? "−" : signed ? "+" : "";
  return `${sign}${Math.abs(Math.round(n)).toLocaleString("sv-SE")} mynt`;
}
