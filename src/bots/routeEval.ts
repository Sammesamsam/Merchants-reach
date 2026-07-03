import { GOODS } from "../engine/types";
import type { GameState, Good } from "../engine/types";
import type { BotContext } from "./types";

/** En kandidatrutt en bot kan välja att aktivera: stadspar + vara. */
export interface RouteCandidate {
  from: string;
  to: string;
  good: Good;
}

/** Stabil nyckel/id för en kandidatrutt (deterministisk). */
export function candidateKey(c: RouteCandidate): string {
  return `${c.from}-${c.to}:${c.good}`;
}

/**
 * Räknar upp alla varuspecifika kandidatrutter (stadspar × vara).
 * Paren är oordnade (A-B, inte både A-B och B-A) — rutten är bidirektionell och
 * handlaren väljer riktning per leverans. Deterministisk ordning (id stigande).
 *
 * `allowedIds` (0.5): begränsa till en delmängd städer (t.ex. de EGNA i ett
 * fler-spelar-parti) så en bot inte handlar inne i en rivals nätverk. Utelämnad =
 * alla städer (enspelarläge/bakåtkompat).
 */
export function enumerateCandidates(state: GameState, allowedIds?: ReadonlySet<string>): RouteCandidate[] {
  const ids = state.cities
    .map((c) => c.id)
    .filter((id) => !allowedIds || allowedIds.has(id))
    .sort();
  const out: RouteCandidate[] = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      for (const g of GOODS) out.push({ from: ids[i], to: ids[j], good: g });
    }
  }
  return out;
}

/**
 * Uppskattar bästa förväntade netto för EN leverans på en rutt, ENBART från
 * observerbar state (priser, lager) + publika världsregler (frakt, påverkan,
 * ruttparametrar). Speglar engine.planDelivery men utan dold data och utan
 * kassaklamp — används för att RANKA rutter, inte för att exekvera.
 *
 * Detta är den signal en människa/bot får läsa: ingen framtidskunskap.
 */
export function estimateRouteMargin(
  state: GameState,
  ctx: BotContext,
  from: string,
  to: string,
  good: Good,
): number {
  const coeff = ctx.marketImpactCoeff;
  const { fixedFee, perUnitFee } = ctx.freight;
  const { deliveryVolume, sourceStockFraction } = ctx.routing;
  const cityById = new Map(state.cities.map((c) => [c.id, c]));

  let best = Number.NEGATIVE_INFINITY;
  for (const [srcId, dstId] of [
    [from, to],
    [to, from],
  ] as const) {
    const src = cityById.get(srcId);
    const dst = cityById.get(dstId);
    if (!src || !dst) continue;
    const srcStock = src.inventory[good];
    if (srcStock < 1) continue;
    const srcPrice = src.prices[good];
    const dstPrice = dst.prices[good];
    if (dstPrice <= srcPrice) continue;

    const q = Math.min(deliveryVolume, Math.floor(srcStock * sourceStockFraction));
    if (q < 1) continue;
    const buyCost = q * srcPrice * (1 + coeff * (q / srcStock));
    const freight = fixedFee + perUnitFee * q;
    const destStock = dst.inventory[good];
    const sellImpact = 1 - coeff * (q / (destStock + q));
    const net = q * dstPrice * Math.max(0, sellImpact) - buyCost - freight;
    if (net > best) best = net;
  }
  return best;
}
