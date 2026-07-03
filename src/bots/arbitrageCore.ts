import { GOODS } from "../engine/types";
import type { Action, CityState, GameState, Good } from "../engine/types";
import type { BotContext, BotDecision } from "./types";

interface Opportunity {
  good: Good;
  dest: string;
  quantity: number;
  net: number;
  herePrice: number;
  /** Pris boten RÄKNAR MED vid sälj (nu-pris för greedy, projicerat för forecast). */
  expectedSell: number;
}

/**
 * Uppskattar det pris en bot räknar med att få vid FRAMKOMST i destinationen.
 * Greedy: nuvarande pris (naivt). Forecast: projicerat pris efter restiden.
 */
export type SellPriceEstimator = (
  dest: CityState,
  good: Good,
  ctx: BotContext,
  currentTick: number,
) => number;

/**
 * Gemensam köp-och-frakta-logik för arbitrage-botar.
 *
 * Båda botarna delar EXAKT samma beslutslogik (samma kvantitetssökning, samma
 * hänsyn till frakt och egen marknadspåverkan). Det enda som skiljer är
 * `estimateSell` — hur destinationspriset förutses. Så gapet mellan botarna
 * mäter enbart värdet av att läsa marknaden (H1 på riktigt).
 */
export function decideArbitrage(
  state: GameState,
  ctx: BotContext,
  estimateSell: SellPriceEstimator,
): BotDecision {
  const me = state.traders.find((t) => t.id === ctx.myId);
  if (!me) return { actions: [], rationale: "ingen handlare" };
  if (me.transitRemaining > 0) return { actions: [], rationale: "i transit" };

  const here = state.cities.find((c) => c.id === me.location)!;

  // Bär last → sälj allt här (vi reste hit för att sälja).
  const carried = GOODS.filter((g) => me.cargo[g] > 0);
  if (carried.length > 0) {
    const actions: Action[] = carried.map((g) => ({
      type: "sell" as const,
      traderId: me.id,
      cityId: me.location,
      good: g,
      quantity: me.cargo[g],
    }));
    const desc = carried
      .map((g) => `${me.cargo[g].toFixed(0)} ${g} @${here.prices[g].toFixed(1)}`)
      .join(", ");
    return { actions, rationale: `sälj ${desc} i ${here.id}` };
  }

  // Ingen last → hitta bästa lönsamma köp-och-frakta.
  const best = bestOpportunity(state, here, me.cash, ctx, estimateSell, state.tick);
  if (!best || best.net <= 0) {
    return {
      actions: [],
      rationale: best
        ? `avstår: bästa netto ${best.net.toFixed(0)} (${best.good}→${best.dest}) ej lönsamt`
        : "avstår: ingen lönsam rutt",
    };
  }

  return {
    actions: [
      { type: "buy", traderId: me.id, cityId: me.location, good: best.good, quantity: best.quantity },
      { type: "travel", traderId: me.id, toCityId: best.dest },
    ],
    rationale:
      `köp ${best.quantity} ${best.good} @${best.herePrice.toFixed(1)} → sälj @${best.expectedSell.toFixed(1)} ` +
      `i ${best.dest}, est. netto ${best.net.toFixed(0)}`,
  };
}

function bestOpportunity(
  state: GameState,
  here: CityState,
  cash: number,
  ctx: BotContext,
  estimateSell: SellPriceEstimator,
  currentTick: number,
): Opportunity | null {
  const coeff = ctx.marketImpactCoeff;
  const { fixedFee, perUnitFee } = ctx.freight;
  let best: Opportunity | null = null;

  for (const g of GOODS) {
    const herePrice = here.prices[g];
    const hereStock = here.inventory[g];
    if (hereStock < 1) continue;

    for (const dest of state.cities) {
      if (dest.id === here.id) continue;
      const destStock = dest.inventory[g];
      // Priset boten räknar med att få vid framkomst (skill-axeln).
      const expectedSell = estimateSell(dest, g, ctx, currentTick);
      if (expectedSell <= herePrice) continue; // ingen förväntad spread

      // Sök kvantitet som maximerar nettot (påverkan gör nettot konkavt).
      const affordable = Math.floor(cash / (herePrice * (1 + coeff)));
      const cap = Math.min(affordable, Math.floor(hereStock * 0.4), 80);
      if (cap < 1) continue;

      const step = Math.max(1, Math.floor(cap / 20));
      for (let q = step; q <= cap; q += step) {
        const buyCost = q * herePrice * (1 + coeff * (q / hereStock));
        if (buyCost > cash) break;
        const sellImpact = 1 - coeff * (q / (destStock + q));
        const sellRevenue = q * expectedSell * Math.max(0, sellImpact);
        const net = sellRevenue - buyCost - (fixedFee + perUnitFee * q);
        if (!best || net > best.net) {
          best = { good: g, dest: dest.id, quantity: q, net, herePrice, expectedSell };
        }
      }
    }
  }
  return best;
}
