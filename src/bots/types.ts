import type {
  Action,
  ColonyConfig,
  FoundingConfig,
  FreightConfig,
  GameState,
  GoodMap,
  InvestmentConfig,
  RefineryConfig,
  RoutingConfig,
  SeasonalityConfig,
} from "../engine/types";
import type { GameMap } from "../engine/map";

/**
 * Prismodellens publika parametrar (§4) — "världens regler", inte gömd data.
 * En bot får känna till HUR priser sätts (target + konvergens) och därmed
 * projicera vart ett synligt pris är på väg. Den känner INTE till städers
 * dolda produktionssiffror — bara det observerbara lagret och befolkningen.
 */
export interface PriceModel {
  basePrices: GoodMap;
  convergenceRate: number;
  bufferFactor: number;
  priceFloorFactor: number;
  priceCeilFactor: number;
  consumptionPerCapita: GoodMap;
  decayRate: number;
  productionNoise: number;
  /** Säsongscykeln (publik: "alla vet när skörden kommer"). Undefined = ingen säsong. */
  seasonality?: SeasonalityConfig;
}

/**
 * En stads observerbara "profil": vad den producerar och förädlar.
 * Detta är kunskap en handlare bygger upp över tid ("A är spannmålsbygd") —
 * publik nog för att en ForecastBot ska få simulera stadens utveckling framåt.
 */
export interface CityRules {
  production: Partial<GoodMap>;
  refineries: RefineryConfig[];
}

/** Publika spelregler en bot får resonera kring (frakt + marknadspåverkan + prismodell). */
export interface BotContext {
  myId: string;
  freight: FreightConfig;
  marketImpactCoeff: number;
  priceModel: PriceModel;
  /** Ruttparametrar (publika världsregler) för rutt-ägande botar (M4.5b). */
  routing: RoutingConfig;
  /** Investeringsparametrar (publika världsregler) för investerar-botar (0.3). */
  investment: InvestmentConfig;
  /** Stadsprofiler per stad-id (för framåtsimulering av pris vid framkomst). */
  cityRules: Record<string, CityRules>;
  /** Genererad karta (0.4). Undefined i kartlöst "classic mode". */
  map?: GameMap;
  /** Regler för stadsgrundande (0.4). Undefined utan karta. */
  founding?: FoundingConfig;
  /** Kolonimodell (0.16). Undefined utan colony-läge → botarna spelar auto-omlandsmodellen. */
  colony?: ColonyConfig;
}

/**
 * Ett bot-beslut: åtgärder att applicera + en klartext-motivering.
 * Motiveringen loggas så vi kan skilja "marknaden saknar skill"
 * från "boten är korkad" när resultatet läses (BA-krav M4).
 */
export interface BotDecision {
  actions: Action[];
  rationale: string;
}

/** En bot observerar tillståndet och beslutar per tick. */
export interface Bot {
  decide(state: GameState, ctx: BotContext): BotDecision;
}
