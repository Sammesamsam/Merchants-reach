import { GOODS } from "../engine/types";
import type { CityState, GameState, Good, GoodMap } from "../engine/types";
import type { Bot, BotContext, BotDecision } from "./types";
import { decideArbitrage } from "./arbitrageCore";

/**
 * ForecastBot: identisk med GreedyBot i beslutslogik, men den GISSAR INTE att
 * destinationens nu-pris gäller vid framkomst. Istället SIMULERAR den stadens
 * egen dynamik (§4) framåt over restiden och handlar på det projicerade priset.
 *
 * Per projicerad tick, för destinationsstaden (utan brus = väntevärde):
 *   produktion → förädling (marginalstyrd) → konsumtion → decay → prisuppdatering
 *
 * Detta är exakt vad motorn gör. Boten kan det eftersom den känner stadens
 * PROFIL (production/refineries — publik kunskap: "A är spannmålsbygd") och de
 * publika prisreglerna. Den ser INTE framtida brus (det är oförutsägbart).
 *
 * Effekt: en stad som är TILLFÄLLIGT dyr men fyller på sitt lager projiceras
 * NER (greedy jagar den och anländer till ett lägre pris → förlust). En stad
 * som är på väg att TÖMMAS projiceras UPP och prioriteras. Gapet mot GreedyBot
 * mäter värdet av att räkna på framtiden istället för nuet = H1 på riktigt.
 */
export class ForecastBot implements Bot {
  decide(state: GameState, ctx: BotContext): BotDecision {
    return decideArbitrage(state, ctx, (dest, good, c, tick) => projectArrivalPrice(dest, good, c, tick));
  }
}

/** Simulerar destinationsstaden travelTime tickar framåt och returnerar projicerat pris. */
function projectArrivalPrice(dest: CityState, good: Good, ctx: BotContext, currentTick: number): number {
  const pm = ctx.priceModel;
  const rules = ctx.cityRules[dest.id];
  if (!rules) return dest.prices[good];

  // Arbetskopior (mutera inte det observerade tillståndet).
  const inv: GoodMap = { ...dest.inventory };
  const prices: GoodMap = { ...dest.prices };

  const desired = Object.fromEntries(GOODS.map((g) => [g, 0])) as GoodMap;
  for (const g of GOODS) {
    desired[g] = dest.population * pm.consumptionPerCapita[g] * pm.bufferFactor;
  }

  const seas = pm.seasonality;

  for (let step = 0; step < ctx.freight.travelTime; step++) {
    const tick = currentTick + step;
    // Produktion (väntevärde: brusfaktorn medelvärdar till 1) med känd säsong.
    for (const g of GOODS) {
      const base = rules.production[g];
      if (!base) continue;
      const seasonal =
        seas && seas.amplitude > 0
          ? 1 + seas.amplitude * Math.sin((2 * Math.PI * tick) / seas.period + seas.phase[g])
          : 1;
      inv[g] += base * seasonal;
    }
    // Förädling (marginalstyrd, som motorn).
    for (const r of rules.refineries) {
      const inputCost = prices[r.input] * r.inputPerOutput;
      if (prices[r.output] <= inputCost) continue;
      const output = Math.min(Math.floor(inv[r.input] / r.inputPerOutput), r.capacityPerTick);
      if (output <= 0) continue;
      inv[r.input] -= output * r.inputPerOutput;
      inv[r.output] += output;
    }
    // Konsumtion.
    for (const g of GOODS) {
      const demand = dest.population * pm.consumptionPerCapita[g];
      inv[g] = Math.max(0, inv[g] - demand);
    }
    // Decay.
    for (const g of GOODS) inv[g] *= 1 - pm.decayRate;
    // Prisuppdatering.
    for (const g of GOODS) {
      const stock = inv[g];
      const ratio = stock > 1e-6 ? desired[g] / stock : pm.priceCeilFactor;
      const clamped = Math.min(pm.priceCeilFactor, Math.max(pm.priceFloorFactor, ratio));
      const target = pm.basePrices[g] * clamped;
      prices[g] += (target - prices[g]) * pm.convergenceRate;
    }
  }

  return prices[good];
}
