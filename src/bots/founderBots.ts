import { GOODS } from "../engine/types";
import type { Action, GameState } from "../engine/types";
import { Rng } from "../engine/rng";
import { profileFromHinterland, tileDistance } from "../engine/map";
import type { Bot, BotContext, BotDecision } from "./types";
import { RouteOnlyBot } from "./routeBots";

/**
 * Botar för 0.4 "Grundaren" — hela poängen är VAR man grundar sina städer.
 *
 * Bägge botar gör exakt samma sak EFTER grundandet (delegerar till RouteOnlyBot:
 * öppnar de mest lönsamma rutterna mellan sina städer). Det enda som skiljer är
 * platsvalet (`chooseSite`) — så test:geography-matters isolerar geografibeslutet:
 * om FounderBot slår RandomFounderBot beror det ENBART på var städerna hamnade.
 *
 * Determinism: FounderBot är en ren skanning; RandomFounderBot har en egen seedad
 * Rng. Ingen engine-RNG konsumeras. Bägge reproducerar exakt över körningar.
 */
abstract class FounderBotBase implements Bot {
  private foundings = 0;
  private readonly routeBot: RouteOnlyBot;

  constructor(
    protected readonly targetCities: number,
    numRoutes: number,
    warmup: number,
  ) {
    this.routeBot = new RouteOnlyBot(numRoutes, warmup);
  }

  decide(state: GameState, ctx: BotContext): BotDecision {
    if (this.foundings < this.targetCities) {
      const me = state.traders.find((t) => t.id === ctx.myId);
      if (me && ctx.map && ctx.founding && me.cash >= ctx.founding.cost) {
        const site = this.chooseSite(state, ctx);
        if (site) {
          this.foundings++;
          return {
            actions: [{ type: "foundCity", ownerId: ctx.myId, x: site.x, y: site.y }],
            rationale: `grundar stad ${this.foundings}/${this.targetCities} @(${site.x},${site.y})`,
          };
        }
      }
      // Ingen giltig plats eller slut på kassa → sluta försöka grunda, gå till rutter.
      this.foundings = this.targetCities;
    }
    return this.routeBot.decide(state, ctx);
  }

  /** Väljer nästa grundningsläge (subklassernas skillnad), eller null om inget dugligt. */
  protected abstract chooseSite(state: GameState, ctx: BotContext): { x: number; y: number } | null;

  /**
   * Replikerar kärnans grundningsregler så boten bara föreslår GILTIGA lägen
   * (annars är foundCity en no-op och boten slösar ett tick). I dessa simuleringar
   * kör varje bot i sin egen engine → alla städer är botens egna (räckvidd = egna).
   */
  protected isValidSite(state: GameState, ctx: BotContext, x: number, y: number): boolean {
    const map = ctx.map;
    const F = ctx.founding;
    if (!map || !F) return false;
    if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
    if (map.tiles[y * map.width + x].terrain === "water") return false;
    let own = 0;
    let inReach = false;
    for (const c of state.cities) {
      if (!c.pos) continue;
      const d = tileDistance(x, y, c.pos.x, c.pos.y);
      if (d < F.exclusionRadius) return false; // för nära någon stad
      own++;
      if (d <= F.rangeRadius) inReach = true;
    }
    return own === 0 || inReach;
  }
}

/**
 * FounderBot (H1v4): poängsätter varje giltigt läge på (a) omlandets råvaruvärde
 * och (b) KOMPLEMENTARITET mot det egna nätverket — 0.3-principen "räkna in egen
 * påverkan": en vara nätverket redan flödar är mindre värd att producera mer av
 * (fallande avkastning), så boten sprider produktionen och skapar interna
 * spreadar (= handel). Den bygger alltså en avsiktligt SPECIALISERAD, ömsesidigt
 * beroende stadskrans i stället för tre självförsörjande kopior.
 */
export class FounderBot extends FounderBotBase {
  constructor(targetCities = 3, numRoutes = 3, warmup = 300) {
    super(targetCities, numRoutes, warmup);
  }

  protected chooseSite(state: GameState, ctx: BotContext): { x: number; y: number } | null {
    const map = ctx.map!;
    const H = ctx.founding!.harvestRadius;
    const base = ctx.priceModel.basePrices;

    // Nuvarande nätverksproduktion (härledd ur egna städers omland via kartan).
    const networkProd: Record<string, number> = {};
    for (const c of state.cities) {
      if (!c.pos) continue;
      const p = profileFromHinterland(map, c.pos.x, c.pos.y, H);
      for (const g of GOODS) networkProd[g] = (networkProd[g] ?? 0) + (p[g] ?? 0);
    }

    let bestScore = 0;
    let best: { x: number; y: number } | null = null;
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        if (!this.isValidSite(state, ctx, x, y)) continue;
        const prof = profileFromHinterland(map, x, y, H);
        let score = 0;
        for (const g of GOODS) {
          const amt = prof[g] ?? 0;
          if (amt <= 0) continue;
          // Fallande avkastning på varor nätverket redan producerar → komplementaritet.
          const already = networkProd[g] ?? 0;
          const weight = 1 / (1 + already * 0.15);
          score += amt * base[g] * weight;
        }
        // Deterministisk tie-break via (x, y): strikt > bevarar första bästa.
        if (score > bestScore) {
          bestScore = score;
          best = { x, y };
        }
      }
    }
    return bestScore > 0 ? best : null;
  }
}

/**
 * RandomFounderBot (kontroll): grundar på slumpmässigt valda GILTIGA lägen.
 * Samma budget, samma ruttlogik efteråt — bara platsvalet är blint. Om geografin
 * spelar roll ska den här förlora robust mot FounderBot (test:geography-matters).
 */
export class RandomFounderBot extends FounderBotBase {
  private readonly rng: Rng;

  constructor(targetCities = 3, numRoutes = 3, warmup = 300, seed = 20260704) {
    super(targetCities, numRoutes, warmup);
    this.rng = new Rng(seed);
  }

  protected chooseSite(state: GameState, ctx: BotContext): { x: number; y: number } | null {
    const map = ctx.map!;
    const valid: { x: number; y: number }[] = [];
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        if (this.isValidSite(state, ctx, x, y)) valid.push({ x, y });
      }
    }
    if (valid.length === 0) return null;
    return valid[Math.floor(this.rng.next() * valid.length)];
  }
}
