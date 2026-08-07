import { createEngine } from "../engine/engine";
import { GOODS } from "../engine/types";
import { REFINER_CHAIN } from "../engine/types";
import type { GameState, SimConfig } from "../engine/types";
import { resolveMap } from "../engine/map";
import type { Bot, BotContext, CityRules } from "./types";

export interface BotResult {
  finalCash: number;
  /** Kassa + last värderad till lokalt pris (mark-to-market). */
  netWorth: number;
  trades: number;
  travels: number;
  /** Motiveringar (för felsökning: skill saknas vs bot korkad). */
  rationaleCounts: Record<string, number>;
  sampleRationales: string[];
}

/** En hook som körs precis före varje engine.tick() (t.ex. för att injicera chocker). */
export type BotSimHook = (engine: ReturnType<typeof createEngine>, tick: number) => void;

/** Bygger den publika BotContext (världsregler) för en given handlare. */
export function buildBotContext(config: SimConfig, traderId: string): BotContext {
  const cityRules: Record<string, CityRules> = {};
  for (const c of config.cities) {
    cityRules[c.id] = { production: c.production, refineries: c.refineries };
  }
  return {
    myId: traderId,
    freight: config.freight,
    marketImpactCoeff: config.marketImpactCoeff,
    priceModel: {
      basePrices: config.basePrices,
      convergenceRate: config.convergenceRate,
      bufferFactor: config.bufferFactor,
      priceFloorFactor: config.priceFloorFactor,
      priceCeilFactor: config.priceCeilFactor,
      consumptionPerCapita: config.consumptionPerCapita,
      decayRate: config.decayRate,
      productionNoise: config.productionNoise,
      seasonality: config.seasonality,
    },
    routing: config.routing,
    investment: config.investment,
    cityRules,
    map: resolveMap(config) ?? undefined,
    founding: config.founding,
    colony: config.colony,
  };
}

/**
 * Kör EN bot mot en egen engine-instans. Två botar jämförs genom att köra
 * detta två gånger med IDENTISK config och seed — samma marknad, samma kassa,
 * samma frakt; bara beslutslogiken skiljer (H1-jämförelsen ska vara rättvis).
 */
export function runBotSim(
  config: SimConfig,
  bot: Bot,
  traderId: string,
  ticks: number,
  hook?: BotSimHook,
): BotResult {
  const engine = createEngine(config);
  const ctx = buildBotContext(config, traderId);

  let trades = 0;
  let travels = 0;
  const rationaleCounts: Record<string, number> = {};
  const sampleRationales: string[] = [];

  for (let t = 0; t < ticks; t++) {
    if (hook) hook(engine, t);
    const state = engine.getState();
    const decision = bot.decide(state, ctx);
    for (const action of decision.actions) {
      engine.applyAction(action);
      if (action.type === "buy" || action.type === "sell") trades++;
      if (action.type === "travel") travels++;
    }
    if (decision.actions.length > 0) {
      const key = decision.rationale.replace(/[\d.]+/g, "#"); // gruppera bort siffror
      rationaleCounts[key] = (rationaleCounts[key] ?? 0) + 1;
      if (sampleRationales.length < 12) sampleRationales.push(`t${t}: ${decision.rationale}`);
    }
    engine.tick();
  }

  const final = engine.getState();
  const me = final.traders.find((tr) => tr.id === traderId)!;
  const here = final.cities.find((c) => c.id === me.location);
  // I kartläge (0.4) kan en grundar-bot sakna startstad (location "") och bär då
  // ingen last — cargoValue blir 0. Utan stad finns inget lokalt pris att värdera mot.
  const cargoValue = here ? GOODS.reduce((sum, g) => sum + me.cargo[g] * here.prices[g], 0) : 0;

  // Last som ägarens rutter har i transit värderas mark-to-market vid destinationen
  // (kapitalet är inte förlorat, bara bundet) — så netWorth inte dippar under leverans.
  let inTransitValue = 0;
  for (const r of final.routes) {
    if (r.ownerId !== traderId || !r.delivery) continue;
    const dest = final.cities.find((c) => c.id === r.delivery!.dest);
    if (dest) inTransitValue += r.delivery.quantity * dest.prices[r.delivery.good];
  }

  // Ägda produktionsbyggnader är REALA tillgångar — bokförs till anskaffningsvärdet
  // (summan av kostnaderna för uppnådda/pågående nivåer). Kapitalet är bundet, inte
  // förlorat; avkastningen (utdelning + billigare egna inköp) är ren uppsida.
  let buildingValue = 0;
  for (const b of final.buildings) {
    if (b.ownerId !== traderId) continue;
    const bookLevels = Math.max(b.level, b.pendingLevel);
    const costs = config.investment.costs[b.good];
    for (let i = 0; i < bookLevels; i++) buildingValue += costs[i];
  }
  buildingValue += colonyBuildingValue(config, final, traderId);

  return {
    finalCash: me.cash,
    netWorth: me.cash + cargoValue + inTransitValue + buildingValue,
    trades,
    travels,
    rationaleCounts,
    sampleRationales,
  };
}

/** En bot + dess handlar-id i en fler-bot-körning. Array-ordningen = turordning. */
export interface BotEntry {
  id: string;
  bot: Bot;
}

/** Resultatet av en fler-bot-körning: per-bot-resultat + slut-state för inspektion. */
export interface MultiBotResult {
  results: Record<string, BotResult>;
  engine: ReturnType<typeof createEngine>;
  finalState: GameState;
}

/**
 * Kör FLERA botar mot EN delad engine (0.5 "Rivalen") — så de KONKURRERAR om
 * samma lägen och samma marknader. Determinism per seed.
 *
 * Turordning: botarna beslutar i array-ordning INOM varje tick, och varje bots
 * åtgärder appliceras direkt innan nästa bot ser tillståndet. En bot som väljer
 * SENARE ser alltså redan de städer som grundats tidigare denna tick och tvingas
 * till näst-bäst (test:contested-locations). Sätt entries[0] = den som väljer först.
 */
export function runMultiBotSim(
  config: SimConfig,
  entries: BotEntry[],
  ticks: number,
): MultiBotResult {
  const engine = createEngine(config);
  const ctxById = new Map(entries.map((e) => [e.id, buildBotContext(config, e.id)]));
  const trackers = new Map<
    string,
    { trades: number; travels: number; counts: Record<string, number>; samples: string[] }
  >(entries.map((e) => [e.id, { trades: 0, travels: 0, counts: {}, samples: [] }]));

  for (let t = 0; t < ticks; t++) {
    for (const { id, bot } of entries) {
      // Färskt tillstånd per bot: den som agerar senare ser tidigares drag (turordning).
      const state = engine.getState();
      const decision = bot.decide(state, ctxById.get(id)!);
      const tr = trackers.get(id)!;
      for (const action of decision.actions) {
        engine.applyAction(action);
        if (action.type === "buy" || action.type === "sell") tr.trades++;
        if (action.type === "travel") tr.travels++;
      }
      if (decision.actions.length > 0) {
        const key = decision.rationale.replace(/[\d.]+/g, "#");
        tr.counts[key] = (tr.counts[key] ?? 0) + 1;
        if (tr.samples.length < 12) tr.samples.push(`t${t}: ${decision.rationale}`);
      }
    }
    engine.tick();
  }

  const finalState = engine.getState();
  const results: Record<string, BotResult> = {};
  for (const { id } of entries) {
    const tr = trackers.get(id)!;
    results[id] = {
      ...evaluateTrader(config, finalState, id),
      trades: tr.trades,
      travels: tr.travels,
      rationaleCounts: tr.counts,
      sampleRationales: tr.samples,
    };
  }
  return { results, engine, finalState };
}

/**
 * Beräknar en handlares slutresultat (kassa + last + transit + byggnader) ur ett
 * färdigt tillstånd. Delad bokföring för fler-bot-körningar (samma modell som
 * runBotSim: mark-to-market på last/transit, byggnader till anskaffningsvärde).
 */
function evaluateTrader(
  config: SimConfig,
  final: GameState,
  traderId: string,
): Pick<BotResult, "finalCash" | "netWorth"> {
  const me = final.traders.find((tr) => tr.id === traderId)!;
  const here = final.cities.find((c) => c.id === me.location);
  const cargoValue = here ? GOODS.reduce((sum, g) => sum + me.cargo[g] * here.prices[g], 0) : 0;

  let inTransitValue = 0;
  for (const r of final.routes) {
    if (r.ownerId !== traderId || !r.delivery) continue;
    const dest = final.cities.find((c) => c.id === r.delivery!.dest);
    if (dest) inTransitValue += r.delivery.quantity * dest.prices[r.delivery.good];
  }

  let buildingValue = 0;
  for (const b of final.buildings) {
    if (b.ownerId !== traderId) continue;
    const bookLevels = Math.max(b.level, b.pendingLevel);
    const costs = config.investment.costs[b.good];
    for (let i = 0; i < bookLevels; i++) buildingValue += costs[i];
  }
  buildingValue += colonyBuildingValue(config, final, traderId);

  return {
    finalCash: me.cash,
    netWorth: me.cash + cargoValue + inTransitValue + buildingValue,
  };
}

/**
 * Bokvärde för en handlares colony-byggnader (0.16): summan av kostnaderna för uppnådda/
 * pågående nivåer (extraktor/förädling), som produktionsbyggnaderna. Kapitalet är bundet,
 * inte förlorat → räknas in i netWorth så en byggande koloni-bot inte ser ut att gå back.
 */
function colonyBuildingValue(config: SimConfig, final: GameState, traderId: string): number {
  const col = config.colony;
  if (!col) return 0;
  let value = 0;
  for (const b of final.colonyBuildings) {
    if (b.ownerId !== traderId) continue;
    const costs = b.kind in REFINER_CHAIN ? col.refinerCosts : col.extractorCosts;
    const bookLevels = Math.max(b.level, b.pendingLevel);
    for (let i = 0; i < bookLevels; i++) value += costs[Math.min(costs.length - 1, i)];
  }
  return value;
}