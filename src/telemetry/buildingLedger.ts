/**
 * Byggnads-ROI-huvudbok (0.3, mätinstrument). Ackumulerar per ägd byggnad:
 * insats, utdelning, netto, rullande utdelning/dag och därur payback — plus
 * ORSAKSHÄNDELSER (signifikant prisrörelse på egen vara) och MILSTOLPAR
 * (break-even / blödning). Ren historik, ingen prognossimulering: payback är
 * bara `kvar / rullande utdelning per dag`, ärligt märkt "≈".
 *
 * Modulen är DOM-fri och deterministisk → matas både av live-UI:t och av
 * `npm run analyze` (headless InvestorBot) för CSV-export till Excel/Power BI.
 */

import type { GameState, Good, SimConfig } from "../engine/types";

export interface DividendEvent {
  cityId: string;
  ownerId: string;
  good: Good;
  amount: number;
}

/** Byggnadstyp per vara (för läsbara rader: "Smedjan i Timmerdal…"). */
export const BUILDING_LABEL: Record<Good, string> = {
  grain: "Gård",
  timber: "Skogshygge",
  beer: "Bryggeri",
  tools: "Smedja",
  fish: "Fiskeläge",
  stone: "Stenbrott",
  ironOre: "Gruva",
  wool: "Fårfarm",
  salt: "Saltverk",
  cloth: "Väveri",
  steel: "Stålverk",
};

/** Bestämd form + obestämd artikel för korrekt svenska i genererad text. */
const BUILDING_GRAMMAR: Record<Good, { def: string; article: string }> = {
  grain: { def: "Gården", article: "din" },
  timber: { def: "Skogshygget", article: "ditt" },
  beer: { def: "Bryggeriet", article: "ditt" },
  tools: { def: "Smedjan", article: "din" },
  fish: { def: "Fiskeläget", article: "ditt" },
  stone: { def: "Stenbrottet", article: "ditt" },
  ironOre: { def: "Gruvan", article: "din" },
  wool: { def: "Fårfarmen", article: "din" },
  salt: { def: "Saltverket", article: "ditt" },
  cloth: { def: "Väveriet", article: "ditt" },
  steel: { def: "Stålverket", article: "ditt" },
};

/** Varans visningsnamn (fristående kopia så telemetrin ej beror på UI-lagret). */
export const GOOD_LABEL: Record<Good, string> = {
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
};

export interface BuildingStat {
  cityId: string;
  cityName: string;
  good: Good;
  buildingLabel: string;
  level: number;
  /** Bygge pågår (nivå ännu ej i kraft). */
  building: boolean;
  /** Bokfört anskaffningsvärde (summa av kostnader för uppnådda/pågående nivåer). */
  invested: number;
  cumulativeDividends: number;
  /** cumulativeDividends − invested (negativt = ej återbetald ännu). */
  net: number;
  /** Rullande utdelning/dag över de senaste ~ROLL_WINDOW dagarna. */
  dividendPerDay: number;
  /** ≈ dagar tills insatsen är återhämtad (0 = redan återbetald, null = ingen payback i sikte). */
  paybackDays: number | null;
  breakEvenDay: number | null;
  completeDay: number | null;
  daysSinceComplete: number;
}

export type LedgerEventKind = "causal" | "breakeven" | "bleeding";

export interface LedgerEvent {
  kind: LedgerEventKind;
  day: number;
  cityId: string;
  good: Good;
  text: string;
}

/** Dagar i det rullande fönstret för utdelning/dag och payback-extrapolering. */
const ROLL_WINDOW = 30;
/** Prisrörelse (andel) mot baslinjen som triggar en orsaksrad. */
const CAUSAL_THRESHOLD = 0.2;
/** Dagar efter färdigställande utan payback → blödningsvarning. */
const BLEED_DAYS = 100;

interface Entry {
  cumDividends: number;
  history: number[]; // senaste ROLL_WINDOW dagars utdelning (ringbuffert)
  firstSeenDay: number;
  completeDay: number | null;
  lastLevel: number;
  breakEvenDay: number | null;
  breakEvenFlagged: boolean;
  bleedingFlagged: boolean;
  baselinePrice: number | null; // pris när senaste nivå trädde i kraft (orsakslogg)
  causalLoggedLevel: number; // senaste nivå vi loggat en orsaksrad för
}

export class BuildingLedger {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private readonly config: SimConfig,
    private readonly ownerId: string,
  ) {}

  private key(cityId: string, good: Good): string {
    return `${cityId}|${good}`;
  }

  private bookValue(good: Good, levels: number): number {
    const costs = this.config.investment.costs[good];
    let v = 0;
    for (let i = 0; i < levels && i < costs.length; i++) v += costs[i];
    return v;
  }

  /** Mata in ett tick. Returnerar nya orsaks-/milstolpehändelser (för toasts/logg). */
  record(state: GameState, dividends: readonly DividendEvent[]): LedgerEvent[] {
    const day = state.tick;
    const events: LedgerEvent[] = [];

    const divByKey = new Map<string, number>();
    for (const d of dividends) {
      if (d.ownerId !== this.ownerId) continue;
      const k = this.key(d.cityId, d.good);
      divByKey.set(k, (divByKey.get(k) ?? 0) + d.amount);
    }

    for (const b of state.buildings) {
      if (b.ownerId !== this.ownerId) continue;
      const k = this.key(b.cityId, b.good);
      let e = this.entries.get(k);
      if (!e) {
        e = {
          cumDividends: 0,
          history: [],
          firstSeenDay: day,
          completeDay: null,
          lastLevel: 0,
          breakEvenDay: null,
          breakEvenFlagged: false,
          bleedingFlagged: false,
          baselinePrice: null,
          causalLoggedLevel: 0,
        };
        this.entries.set(k, e);
      }

      const div = divByKey.get(k) ?? 0;
      e.cumDividends += div;
      e.history.push(div);
      if (e.history.length > ROLL_WINDOW) e.history.shift();

      const city = state.cities.find((c) => c.id === b.cityId);

      // Ny nivå träder i kraft → sätt completeDay och fånga baslinjepris.
      if (b.level > e.lastLevel) {
        if (e.completeDay === null) e.completeDay = day;
        if (city) e.baselinePrice = city.prices[b.good];
        e.lastLevel = b.level;
      }

      // Orsakslogg: signifikant prisrörelse på egen vara mot baslinjen.
      if (city && e.baselinePrice && e.baselinePrice > 0 && b.level > 0 && e.causalLoggedLevel < b.level) {
        const now = city.prices[b.good];
        const move = (now - e.baselinePrice) / e.baselinePrice;
        if (Math.abs(move) >= CAUSAL_THRESHOLD) {
          events.push({
            kind: "causal",
            day,
            cityId: b.cityId,
            good: b.good,
            text: `Priset på ${GOOD_LABEL[b.good].toLowerCase()} i ${city.name} ${e.baselinePrice.toFixed(0)}→${now.toFixed(0)} efter ${BUILDING_GRAMMAR[b.good].article} ${BUILDING_LABEL[b.good].toLowerCase()} (nivå ${b.level})`,
          });
          e.causalLoggedLevel = b.level;
        }
      }

      // Break-even milstolpe.
      const invested = this.bookValue(b.good, Math.max(b.level, b.pendingLevel));
      if (e.breakEvenDay === null && invested > 0 && e.cumDividends >= invested) {
        e.breakEvenDay = day;
      }
      if (!e.breakEvenFlagged && e.breakEvenDay !== null) {
        e.breakEvenFlagged = true;
        events.push({
          kind: "breakeven",
          day,
          cityId: b.cityId,
          good: b.good,
          text: `${BUILDING_GRAMMAR[b.good].def} i ${city?.name ?? b.cityId} har betalat tillbaka sig (dag ${day})`,
        });
      }

      // Blödningsvarning: färdig men olönsam efter BLEED_DAYS.
      if (
        !e.bleedingFlagged &&
        e.completeDay !== null &&
        e.breakEvenDay === null &&
        day - e.completeDay >= BLEED_DAYS
      ) {
        e.bleedingFlagged = true;
        events.push({
          kind: "bleeding",
          day,
          cityId: b.cityId,
          good: b.good,
          text: `${BUILDING_GRAMMAR[b.good].def} i ${city?.name ?? b.cityId} blöder — mättad marknad?`,
        });
      }
    }

    return events;
  }

  /** Statistik för EN byggnad (för stadspanelen), eller undefined om ej ägd. */
  stat(cityId: string, good: Good, state: GameState): BuildingStat | undefined {
    const b = state.buildings.find(
      (x) => x.cityId === cityId && x.good === good && x.ownerId === this.ownerId,
    );
    if (!b) return undefined;
    const e = this.entries.get(this.key(cityId, good));
    const cumDividends = e?.cumDividends ?? 0;
    const window = e && e.history.length > 0 ? e.history.length : 1;
    const dividendPerDay = e ? e.history.reduce((a, v) => a + v, 0) / window : 0;
    const invested = this.bookValue(good, Math.max(b.level, b.pendingLevel));
    const net = cumDividends - invested;
    let paybackDays: number | null;
    if (net >= 0) paybackDays = 0;
    else if (dividendPerDay > 1e-6) paybackDays = (invested - cumDividends) / dividendPerDay;
    else paybackDays = null;
    const city = state.cities.find((c) => c.id === cityId);
    return {
      cityId,
      cityName: city?.name ?? cityId,
      good,
      buildingLabel: BUILDING_LABEL[good],
      level: b.level,
      building: b.buildTicksRemaining > 0,
      invested,
      cumulativeDividends: cumDividends,
      net,
      dividendPerDay,
      paybackDays,
      breakEvenDay: e?.breakEvenDay ?? null,
      completeDay: e?.completeDay ?? null,
      daysSinceComplete: e?.completeDay !== null && e?.completeDay !== undefined ? state.tick - e.completeDay : 0,
    };
  }

  /** Alla ägda byggnaders statistik (för panelen och CSV). */
  rows(state: GameState): BuildingStat[] {
    const out: BuildingStat[] = [];
    for (const b of state.buildings) {
      if (b.ownerId !== this.ownerId) continue;
      const s = this.stat(b.cityId, b.good, state);
      if (s) out.push(s);
    }
    return out;
  }

  /** Per-byggnad CSV (analysunderlag): insats/utdelning/payback per rad. */
  toCSV(state: GameState): string {
    const header =
      "city,cityName,good,building,level,invested,cumulativeDividends,net,dividendPerDay,paybackDays,breakEvenDay,completeDay,daysSinceComplete";
    const rows = [header];
    for (const s of this.rows(state)) {
      rows.push(
        [
          s.cityId,
          csvText(s.cityName),
          s.good,
          s.buildingLabel,
          s.level,
          round(s.invested),
          round(s.cumulativeDividends),
          round(s.net),
          round(s.dividendPerDay, 2),
          s.paybackDays === null ? "" : round(s.paybackDays),
          s.breakEvenDay ?? "",
          s.completeDay ?? "",
          s.daysSinceComplete,
        ].join(","),
      );
    }
    return rows.join("\n");
  }
}

function round(n: number, dp = 0): number {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

function csvText(s: string): string {
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
