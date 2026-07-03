import { GOODS } from "../engine/types";
import type { Action, GameState, Good } from "../engine/types";
import { Rng } from "../engine/rng";
import type { Bot, BotContext, BotDecision } from "./types";

/**
 * RandomBot: handlar helt slumpmässigt (baslinje för H1).
 * Samma startkassa och fraktvillkor som GreedyBot — bara besluten skiljer.
 * Seedbar egen RNG (påverkar inte engines RNG-sekvens).
 */
export class RandomBot implements Bot {
  private readonly rng: Rng;

  constructor(seed = 1) {
    this.rng = new Rng(seed);
  }

  decide(state: GameState, ctx: BotContext): BotDecision {
    const me = state.traders.find((t) => t.id === ctx.myId);
    if (!me) return { actions: [], rationale: "ingen handlare" };
    if (me.transitRemaining > 0) return { actions: [], rationale: "i transit" };

    const roll = this.rng.next();
    const good = GOODS[Math.floor(this.rng.next() * GOODS.length)] as Good;
    const here = state.cities.find((c) => c.id === me.location)!;

    if (roll < 0.4) {
      // Köp slumpmässig mängd av en slumpvara.
      const q = 1 + Math.floor(this.rng.next() * 30);
      return {
        actions: [{ type: "buy", traderId: me.id, cityId: me.location, good, quantity: q }],
        rationale: `slumpköp ${q} ${good} @${here.prices[good].toFixed(1)}`,
      };
    }
    if (roll < 0.7) {
      // Sälj en slumpvara om något bärs, annars res.
      const carried = GOODS.filter((g) => me.cargo[g] > 0);
      if (carried.length > 0) {
        const g = carried[Math.floor(this.rng.next() * carried.length)];
        return {
          actions: [{ type: "sell", traderId: me.id, cityId: me.location, good: g, quantity: me.cargo[g] }],
          rationale: `slumpsälj ${me.cargo[g].toFixed(0)} ${g} @${here.prices[g].toFixed(1)}`,
        };
      }
    }
    // Res till en slumpmässig annan stad.
    const others = state.cities.filter((c) => c.id !== me.location);
    const dest = others[Math.floor(this.rng.next() * others.length)];
    return {
      actions: [{ type: "travel", traderId: me.id, toCityId: dest.id }],
      rationale: `slumpresa → ${dest.id}`,
    };
  }
}
