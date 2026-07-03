import { GOODS } from "../engine/types";
import type { Action, GameState } from "../engine/types";
import { Rng } from "../engine/rng";
import type { Bot, BotContext, BotDecision } from "./types";
import {
  candidateKey,
  enumerateCandidates,
  estimateRouteMargin,
  type RouteCandidate,
} from "./routeEval";

/** Brist-nivå som ActiveBot tolkar som en observerbar chock-signal. */
const SHORTAGE_SIGNAL = 0.5;

/**
 * Bas för rutt-ägande botar (M4.5b, prototyp 0.2).
 *
 * Spelarrollen är strukturbyggare/investerare — inte fraktare. Boten:
 *   1. OBSERVERAR marknaden under en uppvärmningsperiod (samlar genomsnittlig
 *      observerbar marginal per kandidatrutt — ingen dold data, ingen framtid).
 *   2. AKTIVERAR sina valda rutter (engångsavgift per rutt, ur ägarens kassa).
 *   3. Är därefter antingen passiv eller ingriper (subklassernas sak).
 *
 * Determinism: bara publik state läses; ingen engine-RNG konsumeras.
 */
export abstract class RouteOwnerBot implements Bot {
  protected activated = false;
  /** Handlar-id (sätts vid första decide). Rutt-kandidater begränsas till EGNA städer. */
  protected ownerId = "";
  private readonly observed = new Map<string, { sum: number; count: number }>();
  private candidateCache: RouteCandidate[] = [];

  constructor(
    protected readonly numRoutes: number,
    protected readonly warmup: number,
  ) {}

  decide(state: GameState, ctx: BotContext): BotDecision {
    this.ownerId = ctx.myId;
    if (!this.activated) {
      if (state.tick < this.warmup) {
        this.observe(state, ctx);
        return { actions: [], rationale: `observerar marknaden (${state.tick + 1}/${this.warmup})` };
      }
      const chosen = this.chooseRoutes(state, ctx);
      this.activated = true;
      const actions: Action[] = chosen.map((c) => ({
        type: "activateRoute",
        routeId: candidateKey(c),
        ownerId: ctx.myId,
        from: c.from,
        to: c.to,
        good: c.good,
      }));
      return {
        actions,
        rationale: `aktiverar ${actions.length} rutter: ${chosen.map(candidateKey).join(", ")}`,
      };
    }
    return this.postActivation(state, ctx);
  }

  /**
   * Städer boten får rutta mellan (0.5): egna (owner === myId) samt klassiska
   * (owner === undefined, enspelarläge). Utesluter en rivals nätverk i ett parti.
   */
  private ownedIds(state: GameState): ReadonlySet<string> {
    return new Set(
      state.cities.filter((c) => c.owner === undefined || c.owner === this.ownerId).map((c) => c.id),
    );
  }

  private observe(state: GameState, ctx: BotContext): void {
    if (this.candidateCache.length === 0) this.candidateCache = enumerateCandidates(state, this.ownedIds(state));
    for (const c of this.candidateCache) {
      const m = estimateRouteMargin(state, ctx, c.from, c.to, c.good);
      if (!Number.isFinite(m)) continue;
      const rec = this.observed.get(candidateKey(c)) ?? { sum: 0, count: 0 };
      rec.sum += m;
      rec.count += 1;
      this.observed.set(candidateKey(c), rec);
    }
  }

  protected candidates(state: GameState): RouteCandidate[] {
    if (this.candidateCache.length === 0) this.candidateCache = enumerateCandidates(state, this.ownedIds(state));
    return this.candidateCache;
  }

  /** Genomsnittlig observerad marginal per kandidat (−∞ om aldrig lönsam). */
  protected avgMargin(c: RouteCandidate): number {
    const rec = this.observed.get(candidateKey(c));
    return rec && rec.count > 0 ? rec.sum / rec.count : Number.NEGATIVE_INFINITY;
  }

  /** De numRoutes bästa rutterna efter observerad genomsnittsmarginal. */
  protected topRoutes(state: GameState): RouteCandidate[] {
    return [...this.candidates(state)]
      .sort(
        (a, b) =>
          this.avgMargin(b) - this.avgMargin(a) ||
          (candidateKey(a) < candidateKey(b) ? -1 : 1),
      )
      .slice(0, this.numRoutes);
  }

  /**
   * DIVERSIFIERAT strukturval: bästa rutt per vara först, sedan fyll på. Undviker
   * att stapla flera rutter på SAMMA vara — de skulle kannibalisera varandras
   * spread (autonom konvergens tömmer den gemensamma spreaden snabbt). En bra
   * strukturbyggare sprider kapitalet över oberoende spreadar, inte en fet vara.
   */
  protected diversifiedTopRoutes(state: GameState): RouteCandidate[] {
    const sorted = [...this.candidates(state)].sort(
      (a, b) =>
        this.avgMargin(b) - this.avgMargin(a) || (candidateKey(a) < candidateKey(b) ? -1 : 1),
    );
    const picked: RouteCandidate[] = [];
    const usedGoods = new Set<string>();
    // Pass 1: bästa lönsamma rutt per ny vara.
    for (const c of sorted) {
      if (picked.length >= this.numRoutes) break;
      if (usedGoods.has(c.good)) continue;
      if (!Number.isFinite(this.avgMargin(c))) continue;
      picked.push(c);
      usedGoods.add(c.good);
    }
    // Pass 2: fyll ev. återstående platser med nästa bästa (oavsett vara).
    for (const c of sorted) {
      if (picked.length >= this.numRoutes) break;
      if (picked.includes(c)) continue;
      if (!Number.isFinite(this.avgMargin(c))) continue;
      picked.push(c);
    }
    return picked;
  }

  protected abstract chooseRoutes(state: GameState, ctx: BotContext): RouteCandidate[];

  protected postActivation(_state: GameState, _ctx: BotContext): BotDecision {
    return { actions: [], rationale: "passiv (rör inte strukturen)" };
  }
}

/**
 * StructureBot (H1v2 del 1): aktiverar de mest lönsamma rutterna, mätt på
 * observerad spread minus frakt. Passiv efter aktivering.
 */
export class StructureBot extends RouteOwnerBot {
  constructor(numRoutes = 3, warmup = 300) {
    super(numRoutes, warmup);
  }
  protected chooseRoutes(state: GameState): RouteCandidate[] {
    return this.diversifiedTopRoutes(state);
  }
}

/**
 * RandomRouteBot (H1v2 del 1, baslinje): aktiverar numRoutes SLUMPADE rutter
 * (seedad RNG, deterministisk). Samma budget/kapacitet/seed som StructureBot —
 * bara strukturvalet skiljer. Passiv efter aktivering.
 */
export class RandomRouteBot extends RouteOwnerBot {
  private readonly rng: Rng;
  constructor(seed = 1, numRoutes = 3, warmup = 300) {
    super(numRoutes, warmup);
    this.rng = new Rng(seed);
  }
  protected chooseRoutes(state: GameState): RouteCandidate[] {
    const pool = [...this.candidates(state)];
    // Fisher–Yates med seedad RNG.
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng.next() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, this.numRoutes);
  }
}

/**
 * PassiveBot (H1v2 del 2, golv): bra rutter (samma val som StructureBot),
 * rör aldrig strukturen efteråt. Automationsgolvet — ska gå PLUS ändå.
 */
export class PassiveBot extends RouteOwnerBot {
  constructor(numRoutes = 3, warmup = 300) {
    super(numRoutes, warmup);
  }
  protected chooseRoutes(state: GameState): RouteCandidate[] {
    return this.diversifiedTopRoutes(state);
  }
}

/**
 * ActiveBot (H1v2 del 2, tak): samma rutter som PassiveBot, men INGRIPER på
 * OBSERVERBARA signaler — aldrig på chock-schemat (ingen framtidskunskap):
 *
 *   - Prioriterar varje tick den rutt som JUST NU har högst observerbar marginal,
 *     så knapp kapacitet går till den fetaste spreaden. En chock syns som en
 *     förhöjd marginal (priset spikar) → prioriteringen fångar den automatiskt.
 *   - Vid observerbar brist (shortage>0) tvingar den en leverans på matchande
 *     rutt för att fånga spiken NU (preempterar knapp kapacitet).
 *
 * Detta är automationsparadoxen i mätbar form: golv (Passive går plus) + alfa
 * (Active slår Passive) — utan att någon läser framtiden.
 */
export class ActiveBot extends RouteOwnerBot {
  constructor(numRoutes = 3, warmup = 300) {
    super(numRoutes, warmup);
  }
  protected chooseRoutes(state: GameState): RouteCandidate[] {
    return this.diversifiedTopRoutes(state);
  }

  protected postActivation(state: GameState, ctx: BotContext): BotDecision {
    const mine = state.routes.filter((r) => r.ownerId === ctx.myId);
    if (mine.length === 0) return { actions: [], rationale: "inga rutter" };

    const marginOf = (r: (typeof mine)[number]) =>
      estimateRouteMargin(state, ctx, r.from, r.to, r.good ?? GOODS[0]);
    const ranked = mine
      .map((r) => ({ r, m: marginOf(r) }))
      .sort((a, b) => (Number.isFinite(b.m) ? b.m : -1e9) - (Number.isFinite(a.m) ? a.m : -1e9));

    const actions: Action[] = [];
    // Prioritet = fallande rank (bäst marginal → högst prioritet).
    ranked.forEach(({ r }, i) => {
      const pr = ranked.length - i;
      if (r.priority !== pr) actions.push({ type: "prioritizeRoute", routeId: r.id, priority: pr });
    });

    // Observerbar chock → tvinga leverans på matchande rutt (fånga spiken nu).
    for (const city of state.cities) {
      for (const g of GOODS) {
        if (city.shortage[g] <= SHORTAGE_SIGNAL) continue;
        const r = mine.find(
          (rr) =>
            rr.good === g &&
            (rr.from === city.id || rr.to === city.id) &&
            rr.delivery === null &&
            rr.forcedUnits === 0,
        );
        if (r) actions.push({ type: "forceDelivery", routeId: r.id, quantity: ctx.routing.deliveryVolume });
      }
    }

    const top = ranked[0];
    return {
      actions,
      rationale: top
        ? `prioriterar ${top.r.id} (marginal ${Number.isFinite(top.m) ? top.m.toFixed(0) : "—"})`
        : "inga åtgärder",
    };
  }
}

/** Är varan native för staden (produceras eller förädlas där)? Publik profil. */
function isNativeGood(ctx: BotContext, cityId: string, good: (typeof GOODS)[number]): boolean {
  const rules = ctx.cityRules[cityId];
  if (!rules) return false;
  if ((rules.production[good] ?? 0) > 0) return true;
  return rules.refineries.some((r) => r.output === good);
}

/**
 * RouteOnlyBot (H1v3, baslinje): öppnar samma diversifierade rutter som
 * InvestorBot men investerar ALDRIG — sparar kapitalet. Golvet: rutter räcker.
 */
export class RouteOnlyBot extends RouteOwnerBot {
  constructor(numRoutes = 2, warmup = 300) {
    super(numRoutes, warmup);
  }
  protected chooseRoutes(state: GameState): RouteCandidate[] {
    return this.diversifiedTopRoutes(state);
  }
}

/**
 * InvestorBot (H1v3, tak): samma rutter som RouteOnlyBot, men satsar kassan på
 * PRODUKTIONSBYGGNADER där avkastningen ser störst ut — mätt på OBSERVERBAR
 * signal (pris), aldrig på framtiden.
 *
 * DISCIPLIN (M7, "gaffel 1 light"): i en knapphetsekonomi förstör girigt
 * överbyggande knappheten det lever på. Boten följer därför tre principer:
 *   1. Bygg bara NATIVE-varor — där staden har en produktionsedge (fördjupa
 *      exporten), aldrig import-varor (halv effekt + flödar någon annans marknad).
 *   2. Bygg ALDRIG i en marknad boten själv importerar till (ruttens destination
 *      för den varan) — det flödar och dödar dess egen knapphetsränta.
 *   3. Tak på antal byggnader (maxBuildings) + reserv → rutterna svälter aldrig
 *      och kapitalet späds inte tunt över mättade marknader.
 * Nettot: byggnaderna är ADDITIVA till handeln (mer exportvolym + lokal utdelning),
 * inte kannibaliserande. Prisåterkoppling sprider ändå kapitalet mellan kandidater.
 */
export class InvestorBot extends RouteOwnerBot {
  constructor(
    numRoutes = 2,
    warmup = 300,
    private readonly reserve = 3000,
    private readonly maxBuildings = 3,
  ) {
    super(numRoutes, warmup);
  }

  protected chooseRoutes(state: GameState): RouteCandidate[] {
    return this.diversifiedTopRoutes(state);
  }

  protected postActivation(state: GameState, ctx: BotContext): BotDecision {
    const me = state.traders.find((t) => t.id === ctx.myId);
    if (!me) return { actions: [], rationale: "ingen ägare" };
    const { costs } = ctx.investment;

    const myBuildings = state.buildings.filter((b) => b.ownerId === ctx.myId);
    // Marknader boten själv importerar till (rutt-destination + vara) — flöda dem aldrig.
    const importTargets = new Set<string>();
    for (const r of state.routes) {
      if (r.ownerId === ctx.myId && r.good) importTargets.add(`${r.to}:${r.good}`);
    }

    let best:
      | { cityId: string; good: (typeof GOODS)[number]; upgrade: boolean; cost: number; score: number }
      | null = null;

    for (const city of state.cities) {
      // Investera bara i EGNA städer (0.5): aldrig i en rivals (klassiska
      // förplacerade i enspelarläge har owner undefined = tillåtet).
      if (city.owner !== undefined && city.owner !== ctx.myId) continue;
      for (const g of GOODS) {
        // Princip 1: bara native-varor (din produktionsedge).
        if (!isNativeGood(ctx, city.id, g)) continue;
        // Princip 2: aldrig en marknad du själv importerar till.
        if (importTargets.has(`${city.id}:${g}`)) continue;
        const score = city.prices[g];
        const existing = state.buildings.find(
          (b) => b.cityId === city.id && b.good === g && b.ownerId === ctx.myId,
        );
        let cost: number;
        let upgrade: boolean;
        if (existing) {
          // Uppgradera bara en färdig byggnad under nivå 3.
          if (existing.buildTicksRemaining > 0 || existing.level >= 3) continue;
          cost = costs[g][existing.level]; // nästa nivå = index level
          upgrade = true;
        } else {
          // Princip 3: tak på antal distinkta byggnader (uppgraderingar tillåtna).
          if (myBuildings.length >= this.maxBuildings) continue;
          cost = costs[g][0];
          upgrade = false;
        }
        if (!best || score > best.score) best = { cityId: city.id, good: g, upgrade, cost, score };
      }
    }

    if (!best || best.cost > me.cash - this.reserve) {
      return { actions: [], rationale: "avvaktar (reserv skyddar rutterna)" };
    }
    const action: Action = best.upgrade
      ? { type: "investUpgrade", cityId: best.cityId, good: best.good, ownerId: ctx.myId }
      : { type: "investBuild", cityId: best.cityId, good: best.good, ownerId: ctx.myId };
    return {
      actions: [action],
      rationale: `${best.upgrade ? "uppgraderar" : "bygger"} ${best.good} i ${best.cityId} (poäng ${best.score.toFixed(0)})`,
    };
  }
}
