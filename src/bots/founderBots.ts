import { GOODS } from "../engine/types";
import { EXTRACTOR_RESOURCE, REFINER_CHAIN } from "../engine/types";
import type { BuildingKind, CityState, GameState, Good } from "../engine/types";
import { Rng } from "../engine/rng";
import { profileFromHinterland, hexDistance, hasWaterAccess, RESOURCE_YIELD } from "../engine/map";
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
  private readonly postBot: Bot;

  constructor(
    protected readonly targetCities: number,
    numRoutes: number,
    warmup: number,
  ) {
    this.postBot = this.makePostFoundingBot(numRoutes, warmup);
  }

  /**
   * Boten som tar över EFTER grundandet. Default: RouteOnlyBot (rutter, ingen
   * investering) — så FounderBot/RandomFounderBot isolerar just PLATSVALET.
   * RivalBot (0.5) överlagrar detta med en InvestorBot (rutter + byggnader).
   */
  protected makePostFoundingBot(numRoutes: number, warmup: number): Bot {
    return new RouteOnlyBot(numRoutes, warmup);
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
    // 0.16-colony: efter grundandet BYGGER boten upp sina städer (placerar extraktorer/
    // förädling där arbetskraften har slack). Utan colony-läge (ctx.colony undefined) hoppas
    // detta HELT över → FounderBot/RivalBot bit-identiska i 0.4–0.15. Deterministiskt (ingen RNG).
    if (ctx.colony && ctx.map) {
      const colonyDecision = this.colonyStep(state, ctx);
      if (colonyDecision) return colonyDecision;
    }
    return this.postBot.decide(state, ctx);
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
    // Startskydd (0.5): en rivals HUVUDSTAD (isCapital) radierar en större zon;
    // egna städer och rivalers senare städer använder vanlig exclusionRadius.
    const startExcl = F.startExclusionRadius ?? F.exclusionRadius;
    let own = 0;
    let inReach = false;
    for (const c of state.cities) {
      if (!c.pos) continue;
      // Klassiska (owner===undefined) städer räknas som egna (enspelar-bakåtkompat).
      const mine = c.owner === undefined || c.owner === ctx.myId;
      const effExcl = !mine && c.isCapital ? startExcl : F.exclusionRadius;
      const d = hexDistance(x, y, c.pos.x, c.pos.y);
      if (d < effExcl) return false; // för nära någon stad (startskydd/ensamrätt)
      if (mine) {
        own++;
        if (d <= F.rangeRadius) inReach = true;
      }
    }
    return own === 0 || inReach;
  }

  // ── 0.16 "Kolonierna" — auto-placering (deterministisk, ingen engine-RNG) ─────

  /**
   * Bygger upp de egna kolonierna (§10): placerar den högst värderade matchande extraktorn
   * på den rikaste täckta noden inom byggbar radie, sen matchande förädling, och uppgraderar
   * medan arbetskraften ännu har SLACK (employment.gap < 0 = plats för fler jobb → §7/H3:
   * bygg inte in staden i självsvält). En åtgärd/tick. KRÄVS för att sviten ska vara grön i
   * colony-läge — utan produktion tjänar boten inga pengar (§10). Ingen RNG.
   */
  private colonyStep(state: GameState, ctx: BotContext): BotDecision | null {
    const me = state.traders.find((t) => t.id === ctx.myId);
    const col = ctx.colony;
    const map = ctx.map;
    if (!me || !col || !map) return null;
    const myCities = state.cities.filter((c) => c.owner === ctx.myId && c.pos);

    // 1. Placera extraktor/förädling i städer med arbetskraftsslack.
    for (const city of myCities) {
      if ((city.employment?.gap ?? -1) >= 0) continue; // ingen slack → strypt, bygg inte mer här
      const here = state.colonyBuildings.filter((b) => b.cityId === city.id);
      if (here.length >= 5) continue; // håll det smalt (§15)
      const R = col.buildableRadiusByTier[city.tier ?? "village"];
      const Rext = Math.floor(col.extractionRadius * (col.radiusFactorByLevel[0] ?? 1));
      const spot = this.bestExtractorSpot(state, ctx, city, R, Rext);
      if (spot && me.cash >= col.extractorCosts[0]) {
        return {
          actions: [{ type: "buildColonyBuilding", cityId: city.id, ownerId: ctx.myId, kind: spot.kind, x: spot.x, y: spot.y }],
          rationale: `colony extraktor ${spot.kind} @(${spot.x},${spot.y})`,
        };
      }
      const refiner = this.neededRefiner(state, city);
      if (refiner && me.cash >= col.refinerCosts[0]) {
        return {
          actions: [{ type: "buildColonyBuilding", cityId: city.id, ownerId: ctx.myId, kind: refiner, x: city.pos!.x, y: city.pos!.y }],
          rationale: `colony förädling ${refiner} i ${city.id}`,
        };
      }
    }

    // 2. Uppgradera en färdig byggnad i en stad med slack (medan det lönar sig).
    for (const city of myCities) {
      if ((city.employment?.gap ?? -1) >= 0) continue;
      const b = state.colonyBuildings.find(
        (bb) => bb.cityId === city.id && bb.ownerId === ctx.myId && bb.buildTicksRemaining === 0 && bb.level >= 1 && bb.level < 3,
      );
      if (!b) continue;
      const costs = b.kind in REFINER_CHAIN ? col.refinerCosts : col.extractorCosts;
      if (me.cash >= costs[b.level]) {
        return {
          actions: [{ type: "upgradeColonyBuilding", buildingId: b.id, ownerId: ctx.myId }],
          rationale: `colony uppgradera ${b.kind} i ${city.id}`,
        };
      }
    }
    return null;
  }

  /**
   * Bästa extraktor-placering inom stadens byggbara radie: för varje land-hex och varje
   * extraktortyp summeras den täckta ådran (RESOURCE_YIELD × richness inom extraktionsradien),
   * värderad till baspris. Hoppar över redan ockuperade (typ, hex). Deterministisk tie-break
   * via skanningsordning (strikt > bevarar första bästa). null om ingen ådra nås.
   */
  private bestExtractorSpot(
    state: GameState,
    ctx: BotContext,
    city: CityState,
    R: number,
    Rext: number,
  ): { kind: BuildingKind; x: number; y: number } | null {
    const map = ctx.map!;
    const base = ctx.priceModel.basePrices;
    const cx = city.pos!.x;
    const cy = city.pos!.y;
    const kinds = Object.keys(EXTRACTOR_RESOURCE) as BuildingKind[];
    let best: { kind: BuildingKind; x: number; y: number } | null = null;
    let bestScore = 0;
    const minY = Math.max(0, cy - R);
    const maxY = Math.min(map.height - 1, cy + R);
    const minX = Math.max(0, cx - R);
    const maxX = Math.min(map.width - 1, cx + R);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (hexDistance(cx, cy, x, y) > R) continue;
        if (map.tiles[y * map.width + x].terrain === "water") continue;
        for (const kind of kinds) {
          const res = EXTRACTOR_RESOURCE[kind]!;
          if (state.colonyBuildings.some((b) => b.kind === kind && b.pos.x === x && b.pos.y === y)) continue;
          const yieldPer = RESOURCE_YIELD[res][res] ?? 0;
          if (yieldPer <= 0) continue;
          let S = 0;
          const ey0 = Math.max(0, y - Rext);
          const ey1 = Math.min(map.height - 1, y + Rext);
          const ex0 = Math.max(0, x - Rext);
          const ex1 = Math.min(map.width - 1, x + Rext);
          for (let ty = ey0; ty <= ey1; ty++) {
            for (let tx = ex0; tx <= ex1; tx++) {
              if (hexDistance(x, y, tx, ty) > Rext) continue;
              const tile = map.tiles[ty * map.width + tx];
              if (tile.resource === res) S += yieldPer * tile.richness;
            }
          }
          if (S <= 0) continue;
          const score = S * base[res];
          if (score > bestScore) {
            bestScore = score;
            best = { kind, x, y };
          }
        }
      }
    }
    return best;
  }

  /** Matchande förädling som saknas givet stadens extraktorer (grain→brewery osv.). */
  private neededRefiner(state: GameState, city: CityState): BuildingKind | null {
    const have = new Set(state.colonyBuildings.filter((b) => b.cityId === city.id).map((b) => b.kind));
    if (have.has("farm") && !have.has("brewery")) return "brewery";
    if (have.has("ironMiner") && !have.has("smelter")) return "smelter";
    if (have.has("smelter") && !have.has("workshop")) return "workshop";
    return null;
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
    const cpc = ctx.priceModel.consumptionPerCapita;
    // Vattenbonus (0.6, H4): kust-/flodlägen ger billiga leder ut → värda mer. Samma
    // riktning som scoreSites i map.ts — boten föredrar robust kust/mynning (H4 som
    // botbeteende: test:coast-locations-win). Höjd i 0.11: den rikare inlands­ekonomin
    // (malm→stål→verktyg-kedjor) värderas nu högre, så bonusen måste väga upp för att
    // vatten fortsatt ska vinna majoriteten av lägena.
    const WATER_BONUS = 0.35;

    // Effektivt varuvärde (0.11): en varas värde i scoringen = baspris × faktisk
    // efterfrågan. En RÅVARA som förädlas ärver sin SLUTVARAS värde (malm→verktyg,
    // ull→kläde, spannmål→öl) så malm-/ull-lägen värderas efter vad staden faktiskt
    // säljer — inte råvarans magra direktpris. Nischvaror (salt) med låg efterfrågan
    // nedviktas automatiskt så boten inte jagar dem.
    const REFINES_TO: Partial<Record<Good, Good>> = { grain: "beer", ironOre: "tools", wool: "cloth" };
    const valueOf = (g: Good): number => {
      const directVal = base[g] * Math.max(cpc[g], 0.01);
      const refined = REFINES_TO[g];
      const refinedVal = refined ? base[refined] * Math.max(cpc[refined], 0.01) : 0;
      return Math.max(directVal, refinedVal);
    };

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
          const weight = 1 / (1 + already * 0.35);
          score += amt * valueOf(g) * weight;
        }
        // H4: vattenlägen värderas upp (billiga vattenleder ut).
        if (hasWaterAccess(map, x, y)) score *= 1 + WATER_BONUS;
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
