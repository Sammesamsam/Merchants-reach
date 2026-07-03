import type { GameState } from "../engine/types";
import type { Bot, BotContext, BotDecision } from "./types";
import { decideArbitrage } from "./arbitrageCore";

/**
 * GreedyBot: köper billigt, säljer dyrt — väger spread mot frakt OCH egen
 * marknadspåverkan (§5), handlar bara vid positivt netto (churnar inte kassan).
 *
 * NAIV prisförutsägelse: antar att destinationens NUVARANDE pris fortfarande
 * gäller när lasten anländer (travelTime tickar senare). Den ser inte att ett
 * transient uppspetsat pris hinner mean-reverta ner innan framkomst.
 * Baslinjen för "räcker det att vara girig?" mot ForecastBot.
 */
export class GreedyBot implements Bot {
  decide(state: GameState, ctx: BotContext): BotDecision {
    return decideArbitrage(state, ctx, (dest, good) => dest.prices[good]);
  }
}

