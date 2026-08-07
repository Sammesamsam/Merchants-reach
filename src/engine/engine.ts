import { GOODS } from "./types";
import type {
  Action,
  BuildingState,
  BuildingKind,
  CityConfig,
  CityState,
  CityTier,
  ColonyBuilding,
  GameState,
  Good,
  GoodMap,
  MarketState,
  RouteState,
  PortState,
  SimConfig,
  SubmarketFlow,
  TraderConfig,
  TraderState,
} from "./types";
import { EXTRACTOR_RESOURCE, REFINER_CHAIN } from "./types";
import { Rng } from "./rng";
import { resolveMap, profileFromHinterland, hexDistance, hasWaterAccess, findPath, RESOURCE_YIELD } from "./map";
import type { GameMap, PathResult } from "./map";

/** Intern plan för en autonom leverans (aldrig del av publikt tillstånd). */
interface DeliveryPlan {
  good: Good;
  src: string;
  dest: string;
  quantity: number;
  buyCost: number;
  freight: number;
  /** Restid för denna leverans (vattenrabatt kan sänka den). */
  travelTime: number;
  expectedNet: number;
}

/** Skapar en full GoodMap med 0 för varje vara. */
function emptyGoods(): GoodMap {
  return { grain: 0, timber: 0, beer: 0, tools: 0, fish: 0, stone: 0, ironOre: 0, wool: 0, salt: 0, cloth: 0, steel: 0 };
}

/** Fyller ut en partiell varukarta till en full GoodMap. */
function fillGoods(partial: Partial<GoodMap> | undefined): GoodMap {
  const base = emptyGoods();
  if (!partial) return base;
  for (const g of GOODS) {
    if (partial[g] !== undefined) base[g] = partial[g] as number;
  }
  return base;
}

/** Effektivt marknads-id för en stad: eget marketId, annars stadens id (1:1). */
function marketIdOf(cfg: CityConfig): string {
  return cfg.marketId ?? cfg.id;
}

/** Skapar en marknad med startlager och baspriser. */
function initMarket(id: string, startInventory: Partial<GoodMap> | undefined, basePrices: GoodMap): MarketState {
  return {
    id,
    inventory: fillGoods(startInventory),
    prices: { ...basePrices },
    shortage: emptyGoods(),
  };
}

/**
 * En stad refererar sin marknad. En HUB backas 1:1 av sin pool (lager/priser/brist
 * är samma objekt — §8 v0.2). En SUB (0.8) håller i stället en EGEN lokal buffert och
 * egen (lokal) brist, men läser hubbens priser (read-only spegel — updatePrices rör
 * bara marknader, aldrig submarknaders bufferter). marketId pekar på hubbens marknad.
 */
function initCityState(cfg: CityConfig, market: MarketState): CityState {
  const isSub = cfg.role === "sub";
  return {
    id: cfg.id,
    name: cfg.name,
    population: cfg.population,
    marketId: market.id,
    role: isSub ? "sub" : "hub",
    // Sub: egen buffert (produktion landar här, lokal konsumtion tas härifrån).
    // Hub: aliasar poolen (oförändrat 1:1-beteende).
    inventory: isSub ? fillGoods(cfg.startInventory) : market.inventory,
    // Sub: egen lokal brist (buffertbrist → tillväxt). Hub: poolens brist.
    shortage: isSub ? emptyGoods() : market.shortage,
    // Båda läser hubbens priser; för en sub är det en read-only spegel.
    prices: market.prices,
    pos: cfg.pos ? { x: cfg.pos.x, y: cfg.pos.y } : undefined,
  };
}

function initTraderState(cfg: TraderConfig): TraderState {
  return {
    id: cfg.id,
    cash: cfg.startCash,
    location: cfg.startCity,
    cargo: emptyGoods(),
    transitRemaining: 0,
    destination: null,
  };
}

/**
 * Simuleringskärnan.
 *
 * Ren, deterministisk, tick-baserad, noll DOM-beroenden.
 * Publikt API (håll rent inför AI/multiplayer, §9):
 *   - tick()
 *   - getState()
 *   - applyAction(action)
 */
export class Engine {
  private readonly config: SimConfig;
  private readonly rng: Rng;
  private state: GameState;
  /** Precomputad önskad lagernivå per MARKNADS-id och vara (aggregerad över medlemsstäder). */
  private readonly desiredStock: Map<string, GoodMap>;
  /** Produktionsskala per stad-id och vara (1 = normal). Chock-primitiv för scenarier. */
  private readonly productionScale: Map<string, GoodMap>;
  /** Native-varor per stad-id: produceras (bas > 0) eller förädlas i staden. */
  private readonly nativeGoods: Map<string, Set<Good>>;
  /** Utdelningar utbetalda detta tick (transient telemetri för UI:ts "+$"-floats). */
  private dividendsThisTick: { cityId: string; ownerId: string; good: Good; amount: number }[] = [];
  /** Genererad karta (0.4). null i kartlöst "classic mode". */
  private readonly map: GameMap | null;
  /** Billigaste-väg-cache per (från,till)-par (0.12 "Sundet"). Statisk karta → cachas. */
  private readonly pathCache: Map<string, PathResult | null> = new Map();
  /**
   * Hamn-hex-cache (0.13): mängden hex-index som bär en färdig hamn (level≥1). Path-
   * grinden läser den; invalideras (satt till null) när en hamn blir klar/uppgraderas.
   */
  private portHexCache: ReadonlySet<number> | null = null;
  /** Vem som grundat varje stad (0.4). city-id → ägar-id. Klassiska städer saknas här. */
  private readonly foundedBy: Map<string, string> = new Map();
  /** Varje ägares FÖRSTA grundade stad (0.5). ägar-id → city-id. Bär startskyddszonen. */
  private readonly firstCityByOwner: Map<string, string> = new Map();

  // ── 0.7 "Tempot & Tiers" — endast aktivt när `dynamics` är sant ──────────────
  /** 0.7-dynamiken på? (growth + tiers satta OCH inte testMode.) */
  private readonly dynamics: boolean;
  /** 0.8-submarknader på? (dynamics OCH submarket-config satt.) Annars rena 1:1-hubbar. */
  private readonly submarkets: boolean;
  /** 0.9-arbetskraftsmodell på? (dynamics OCH labor-config satt.) Annars pop-oberoende produktion. */
  private readonly labor: boolean;
  /** 0.16-colony-läge på? (dynamics OCH colony-config satt.) Annars auto-omlandsmodellen (0.4–0.15). */
  private readonly colony: boolean;
  /** Arbetskraftsfaktor per stad-id och vara (0..1) för INNEVARANDE tick. 1 = full bemanning. */
  private laborFactors: Map<string, GoodMap> = new Map();
  /** Courtage-genomströmning per hub-id denna tick (units omfördelade FRÅN pool TILL subs). */
  private brokerageThroughput: Map<string, GoodMap> = new Map();
  /** Submarknadsinkomster utbetalda senaste tick (transient telemetri för UI). */
  private submarketIncomeThisTick: { ownerId: string; cityId: string; channel: "export" | "brokerage"; amount: number }[] = [];
  /** Aktuell tier per stad-id (village/town/city). */
  private readonly tierByCity: Map<string, CityTier> = new Map();
  /** Rullande fönster av överskotts-bitar (0/1) per stad-id. */
  private readonly tradeWindow: Map<string, number[]> = new Map();
  /** Löpande summa av tradeWindow (antal överskotts-tickar i fönstret). */
  private readonly tradeWindowSum: Map<string, number> = new Map();
  /** Ackumulerat nettohandelssaldo för INNEVARANDE tick per stad-id. */
  private netTradeThisTick: Map<string, number> = new Map();
  /** EMA-utjämnat handelssaldo (migrationsriktning) per stad-id. */
  private readonly smoothedBalance: Map<string, number> = new Map();
  /**
   * Arbetskraftsstatistik (0.10) per stad-id: utbud L, behov (lönsamma sektorer) och
   * gap = need − L. Uppdateras i computeLaborFactors. gap > 0 = obesatta jobb (attraktiv).
   */
  private readonly laborStats: Map<string, { L: number; need: number; gap: number }> = new Map();
  /** EMA-utjämnat arbetskraftsgap (0.10 migrationsriktning) per stad-id. */
  private readonly smoothedGap: Map<string, number> = new Map();
  /** Tier-lyft under senaste tick() (transient telemetri för UI-toast). */
  private tierUpsThisTick: { cityId: string; name: string; tier: CityTier }[] = [];

  constructor(config: SimConfig, mapOverride?: GameMap | null) {
    this.config = config;
    this.rng = new Rng(config.seed);
    // mapOverride låter tester injicera en handgjord karta (resurser på kända hexar) i st.f.
    // den procedurgenererade — kärnlogiken oförändrad (undefined → resolveMap som vanligt).
    this.map = mapOverride !== undefined ? mapOverride : resolveMap(config);

    // Marknader (§8 v0.2): en per HUB-stad, seedad från hubbens startlager. Submarknader
    // (0.8, role='sub') får INGEN egen marknad — de pekar på hubbens marknad via marketId
    // och håller en lokal buffert. I classic/0.7 saknar alla städer role → rena 1:1-hubbar.
    const markets = new Map<string, MarketState>();
    for (const c of config.cities) {
      if (c.role === "sub") continue;
      const mid = marketIdOf(c);
      if (!markets.has(mid)) markets.set(mid, initMarket(mid, c.startInventory, config.basePrices));
    }
    this.state = {
      tick: 0,
      markets: [...markets.values()],
      cities: config.cities.map((c) => initCityState(c, markets.get(marketIdOf(c))!)),
      traders: config.traders.map(initTraderState),
      routes: [],
      buildings: [],
      ports: [],
      colonyBuildings: [],
      submarketFlows: [],
    };
    this.nativeGoods = new Map(
      config.cities.map((c) => {
        const set = new Set<Good>();
        for (const g of GOODS) {
          if ((c.production[g] ?? 0) > 0) set.add(g);
        }
        for (const r of c.refineries) set.add(r.output);
        return [c.id, set];
      }),
    );
    // Önskad lagernivå aggregeras per MARKNAD (summan av medlemsstädernas behov).
    // I 1:1-läget är det identiskt med den gamla per-stad-beräkningen.
    this.desiredStock = new Map();
    for (const c of config.cities) {
      const mid = marketIdOf(c);
      let d = this.desiredStock.get(mid);
      if (!d) {
        d = emptyGoods();
        this.desiredStock.set(mid, d);
      }
      for (const g of GOODS) d[g] += c.population * config.consumptionPerCapita[g] * config.bufferFactor;
    }
    this.productionScale = new Map(
      config.cities.map((c) => {
        const s = emptyGoods();
        for (const g of GOODS) s[g] = 1;
        return [c.id, s];
      }),
    );
    // 0.7-dynamiken körs bara när growth+tiers är satta OCH simuleringen inte är i
    // testMode. Annars är befolkning statisk och tiers/migration/skalkostnad vilande
    // (0.6-beteende exakt → determinism/gamla siffror orörda).
    this.dynamics = !!config.growth && !!config.tiers && !config.testMode;
    // 0.8-submarknader: aktiva bara tillsammans med dynamiken OCH när submarket-config
    // finns. Utan detta är allt rena 1:1-hubbar (classic/0.7 oförändrat, 78691 orörd).
    this.submarkets = this.dynamics && !!config.submarket;
    // 0.9-arbetskraft: aktiv bara med dynamiken OCH när labor-config finns. Produktionen
    // tak-styrs av befolkningen (jobb-allokering). Utan detta är produktionen pop-oberoende
    // (classic/0.7/0.8 orört, 78691 orörd).
    this.labor = this.dynamics && !!config.labor;
    // 0.16-colony: byggnadsdriven stad. Aktiv bara med dynamiken OCH när colony-config finns.
    // Utan detta är foundCity auto-omlandsmodellen (0.4–0.15 orört, GreedyBot 78691 kartlös/orörd).
    this.colony = this.dynamics && !!config.colony;
    for (const c of config.cities) this.initCityDynamics(c.id, c.tier ?? "village");
  }

  /** Initierar tier-/handelsfönster-tillstånd för en stad (0.7). No-op utan dynamics. */
  private initCityDynamics(cityId: string, tier: CityTier): void {
    this.tierByCity.set(cityId, tier);
    this.tradeWindow.set(cityId, []);
    this.tradeWindowSum.set(cityId, 0);
    this.smoothedBalance.set(cityId, 0);
    this.smoothedGap.set(cityId, 0);
  }

  /** Returnerar en djup kopia av tillståndet (skyddar kärnans interna data). */
  getState(): GameState {
    return {
      tick: this.state.tick,
      markets: this.state.markets.map((m) => ({
        id: m.id,
        inventory: { ...m.inventory },
        prices: { ...m.prices },
        shortage: { ...m.shortage },
      })),
      cities: this.state.cities.map((c) => ({
        id: c.id,
        name: c.name,
        population: c.population,
        marketId: c.marketId,
        role: c.role,
        inventory: { ...c.inventory },
        shortage: { ...c.shortage },
        prices: { ...c.prices },
        pos: c.pos ? { x: c.pos.x, y: c.pos.y } : undefined,
        owner: c.owner,
        isCapital: c.isCapital,
        tier: this.dynamics ? (this.tierByCity.get(c.id) ?? "village") : undefined,
        tierProgress: this.dynamics ? this.tierProgressFor(c) : undefined,
        employment: this.labor ? this.employmentFor(c) : undefined,
      })),
      traders: this.state.traders.map((t) => ({
        id: t.id,
        cash: t.cash,
        location: t.location,
        cargo: { ...t.cargo },
        transitRemaining: t.transitRemaining,
        destination: t.destination,
      })),
      routes: this.state.routes.map((r) => ({
        id: r.id,
        from: r.from,
        to: r.to,
        good: r.good,
        ownerId: r.ownerId,
        active: r.active,
        priority: r.priority,
        delivery: r.delivery ? { ...r.delivery } : null,
        forcedUnits: r.forcedUnits,
      })),
      buildings: this.state.buildings.map((b) => ({
        cityId: b.cityId,
        good: b.good,
        ownerId: b.ownerId,
        level: b.level,
        pendingLevel: b.pendingLevel,
        buildTicksRemaining: b.buildTicksRemaining,
      })),
      ports: this.state.ports.map((p) => ({
        cityId: p.cityId,
        ownerId: p.ownerId,
        level: p.level,
        pendingLevel: p.pendingLevel,
        buildTicksRemaining: p.buildTicksRemaining,
      })),
      colonyBuildings: this.state.colonyBuildings.map((b) => ({
        id: b.id,
        cityId: b.cityId,
        ownerId: b.ownerId,
        kind: b.kind,
        pos: { x: b.pos.x, y: b.pos.y },
        level: b.level,
        pendingLevel: b.pendingLevel,
        buildTicksRemaining: b.buildTicksRemaining,
      })),
      submarketFlows: this.state.submarketFlows.map((f) => ({ ...f })),
    };
  }

  /** Applicerar en spelar-/bot-åtgärd (buy/sell/travel/noop). */
  applyAction(action: Action): void {
    switch (action.type) {
      case "noop":
        return;
      case "buy":
        this.buy(action.traderId, action.cityId, action.good, action.quantity);
        return;
      case "sell":
        this.sell(action.traderId, action.cityId, action.good, action.quantity);
        return;
      case "travel":
        this.travel(action.traderId, action.toCityId);
        return;
      case "activateRoute":
        this.activateRoute(action.routeId, action.ownerId, action.from, action.to, action.good);
        return;
      case "pauseRoute": {
        const r = this.route(action.routeId);
        if (r) r.active = false;
        return;
      }
      case "resumeRoute": {
        const r = this.route(action.routeId);
        if (r) r.active = true;
        return;
      }
      case "prioritizeRoute": {
        const r = this.route(action.routeId);
        if (r) r.priority = action.priority;
        return;
      }
      case "forceDelivery": {
        const r = this.route(action.routeId);
        if (r && action.quantity > 0) r.forcedUnits = action.quantity;
        return;
      }
      case "investBuild":
        this.investBuild(action.cityId, action.good, action.ownerId);
        return;
      case "investUpgrade":
        this.investUpgrade(action.cityId, action.good, action.ownerId);
        return;
      case "buildPort":
        this.buildPort(action.cityId, action.ownerId);
        return;
      case "upgradePort":
        this.upgradePort(action.cityId, action.ownerId);
        return;
      case "buildColonyBuilding":
        this.buildColonyBuilding(action.cityId, action.ownerId, action.kind, action.x, action.y);
        return;
      case "upgradeColonyBuilding":
        this.upgradeColonyBuilding(action.buildingId, action.ownerId);
        return;
      case "foundCity":
        this.foundCity(action.ownerId, action.x, action.y);
        return;
      case "charterMarket":
        this.charterMarket(action.ownerId, action.cityId, action.memberCityIds);
        return;
    }
  }

  /** Genererad karta (0.4), eller null i kartlöst "classic mode". */
  getMap(): GameMap | null {
    return this.map;
  }

  /** Ägaren till en grundad stad (0.5), eller undefined för klassiska/okända städer. */
  ownerOfCity(cityId: string): string | undefined {
    return this.foundedBy.get(cityId);
  }

  /**
   * Fraktmultiplikator för en led mellan två städer (0.6, H4). Om BÅDA städerna har
   * vattentillgång (kust/flod) och en waterFactor är satt → rabatt (~½ landkostnad)
   * på både per-enhets-f-frakt och restid. Annars 1 (ren landled). Rena landleder,
   * kartlöst classic-läge och saknad position påverkas ej (bakåtkompat).
   *
   * 0.12: I distansläge är vattnets billighet emergent ur path-kostnaden → returnera 1
   * här (ingen dubbelräkning); waterFactorn används bara i det gamla platta läget.
   */
  private waterFactorFor(fromId: string, toId: string): number {
    if (this.distanceMode) return 1;
    const wf = this.config.freight.waterFactor;
    if (!wf || wf >= 1 || !this.map) return 1;
    const a = this.city(fromId);
    const b = this.city(toId);
    if (!a?.pos || !b?.pos) return 1;
    const aWater = hasWaterAccess(this.map, a.pos.x, a.pos.y);
    const bWater = hasWaterAccess(this.map, b.pos.x, b.pos.y);
    return aWater && bWater ? wf : 1;
  }

  /** Är leden mellan from/to en vattenled (billig transport)? 0.12: path går över vatten. */
  isWaterRoute(fromId: string, toId: string): boolean {
    if (this.distanceMode) {
      const p = this.pathFor(fromId, toId);
      return !!p && p.waterSteps > 0;
    }
    return this.waterFactorFor(fromId, toId) < 1;
  }

  /**
   * 0.12 "Sundet": är distansfrakten aktiv? Kräver freight.distanceMode + en karta med
   * terräng-stegkostnader. Classic-läget (ingen karta) faller alltid tillbaka på platt.
   */
  private get distanceMode(): boolean {
    return (
      !!this.config.freight.distanceMode &&
      !!this.map &&
      !!this.config.freight.terrainStepCost &&
      !!this.config.freight.terrainStepTime
    );
  }

  /**
   * 0.13 "Hamnar": grindas sjötraverseringen bakom hamnar? Kräver freight.portsRequired,
   * config.ports OCH distansläget (utan path finns inget att grinda). Av → 0.12:s abstrakta
   * sjö (och classic/0.4–0.11) orörda.
   */
  private get portsRequired(): boolean {
    return !!this.config.freight.portsRequired && !!this.config.ports && this.distanceMode;
  }

  /** Hamnen i en stad (0.13), eller undefined. Publik för UI/telemetri. */
  portOf(cityId: string): PortState | undefined {
    return this.state.ports.find((p) => p.cityId === cityId);
  }

  /** Effektiv hamnstorlek i en stad (0 = ingen färdig hamn). */
  private portLevelOf(cityId: string): number {
    return this.portOf(cityId)?.level ?? 0;
  }

  /**
   * Sjö-laststorlek per leverans som en stads FÄRDIGA hamn tillåter (0 = ingen hamn). Publik
   * för UI ("kapacitet: N/leverans") och telemetri. En leds sjö-tak = min över ändpunkterna.
   */
  portCapacityOf(cityId: string): number {
    const pc = this.config.ports;
    const level = this.portLevelOf(cityId);
    if (!pc || level < 1) return 0;
    return pc.capacityByLevel[level - 1];
  }

  /**
   * Mängden hex-index som bär en FÄRDIG hamn (level≥1). Grindar sjö↔land-övergångar i
   * pathfindern (0.13). Cachas tills en hamn blir klar/uppgraderas (deterministiskt).
   */
  private portHexSet(): ReadonlySet<number> {
    if (this.portHexCache) return this.portHexCache;
    const set = new Set<number>();
    if (this.map) {
      for (const p of this.state.ports) {
        if (p.level < 1) continue;
        const c = this.city(p.cityId);
        if (c?.pos) set.add(c.pos.y * this.map.width + c.pos.x);
      }
    }
    this.portHexCache = set;
    return set;
  }

  /**
   * Sjö-kapacitet (laststorlek/leverans) för en led (0.13, §3): kapacitetstaket för den
   * MINDRE hamnen över de två ändpunkterna (en storhamn hjälper inte om andra änden är en
   * kaj). Saknar båda ändar hamn (relä-kant: last läggs ut/går i land vid mellanhamn) →
   * fall tillbaka på landvolymen (ingen sjö-bonus). Land-leder använder aldrig denna.
   */
  private seaCapacity(srcId: string, dstId: string): number {
    const pc = this.config.ports;
    const landCap = this.config.routing.deliveryVolume;
    if (!pc) return landCap;
    const levels = [this.portLevelOf(srcId), this.portLevelOf(dstId)].filter((l) => l >= 1);
    if (levels.length === 0) return landCap;
    return pc.capacityByLevel[Math.min(...levels) - 1];
  }

  /**
   * Billigaste-väg-cache per (från,till)-par (0.12 §1). Kartan är statisk inom en match
   * → path beräknas EN gång per par (vid första behov) och cachas. Deterministisk, ingen
   * RNG. Riktningskänslig (startrutan betalas ej) → nyckel är ordnad. null = onåbart.
   *
   * 0.13: i portsRequired-läge grindas sjösteg av hamnar (portHexSet) → cachen invalideras
   * när en hamn blir klar/uppgraderas (advancePorts).
   */
  private pathFor(fromId: string, toId: string): PathResult | null {
    if (!this.map) return null;
    const key = fromId + "\u0000" + toId;
    const cached = this.pathCache.get(key);
    if (cached !== undefined) return cached;
    const a = this.city(fromId);
    const b = this.city(toId);
    const fr = this.config.freight;
    let res: PathResult | null = null;
    if (a?.pos && b?.pos && fr.terrainStepCost && fr.terrainStepTime) {
      const portHexes = this.portsRequired ? this.portHexSet() : undefined;
      res = findPath(this.map, a.pos.x, a.pos.y, b.pos.x, b.pos.y, fr.terrainStepCost, fr.terrainStepTime, portHexes);
    }
    this.pathCache.set(key, res);
    return res;
  }

  /**
   * Publik fraktoffert för en led (0.12): billigaste-vägens per-enhets-kostnad, restid och
   * hex-väg (för UI-rendering längs faktisk väg). null i platt läge eller om onåbart.
   */
  routePath(fromId: string, toId: string): PathResult | null {
    if (!this.distanceMode) return null;
    return this.pathFor(fromId, toId);
  }

  private route(id: string): RouteState | undefined {
    return this.state.routes.find((r) => r.id === id);
  }

  private building(cityId: string, good: Good): BuildingState | undefined {
    return this.state.buildings.find((b) => b.cityId === cityId && b.good === good);
  }

  /**
   * Grundar en ny stad på (x, y) (0.4 "Grundaren"). Validerar deterministiskt:
   *   - karta + founding-regler måste finnas (annars no-op),
   *   - ägaren finns och har råd med kostnaden,
   *   - rutan ligger på kartan och är INTE vatten (barriär),
   *   - ensamrätt: inte närmare någon existerande stad än exclusionRadius,
   *   - räckvidd: inom rangeRadius från en EGEN stad (första staden fri placering).
   * Vid giltig placering dras kostnaden, produktionsprofilen läses ur omlandet
   * (skörderadie), och staden registreras i alla interna strukturer. Ogiltiga
   * placeringar är rena no-ops (inga sidoeffekter) — test:founding-rules.
   */
  private foundCity(ownerId: string, x: number, y: number): void {
    const map = this.map;
    const founding = this.config.founding;
    if (!map || !founding) return;
    const owner = this.trader(ownerId);
    if (!owner) return;
    // Skalande stadskostnad (0.7 "Tempo"): den n:te egna staden kostar mer. Delad
    // beräkning (foundingCostFor) så UI/preview/botar ser SAMMA kostnad → spelaren
    // avvisas aldrig tyst (grundnings-buggen). Platt i testMode (0.4/0.5-tester).
    const cost = this.foundingCostFor(ownerId);
    if (cost > owner.cash) return;
    // Rutan måste ligga på kartan och inte vara vatten.
    if (x < 0 || y < 0 || x >= map.width || y >= map.height) return;
    if (!Number.isInteger(x) || !Number.isInteger(y)) return;
    if (map.tiles[y * map.width + x].terrain === "water") return;

    // Ensamrätt mot ALLA städer med position; räckvidd mot EGNA städer.
    // Startskydd (0.5): en ANNAN spelares FÖRSTA stad radierar en större zon
    // (startExclusionRadius) → sabotage-nära start intill en rivals huvudstad är
    // omöjlig, men aggressiv grannstart intill en senare stad (exclusionRadius) är
    // laglig. Mot EGNA städer gäller alltid vanlig exclusionRadius (0.4-beteende
    // oförändrat i enspelarläge — startskyddet är enbart ett mellanspelar-skydd).
    const startExcl = founding.startExclusionRadius ?? founding.exclusionRadius;
    let ownCityCount = 0;
    for (const c of this.state.cities) {
      if (!c.pos) continue;
      const cityOwner = this.foundedBy.get(c.id);
      const sameOwner = cityOwner === ownerId;
      const isRivalCapital = !sameOwner && cityOwner !== undefined && this.firstCityByOwner.get(cityOwner) === c.id;
      const effExcl = isRivalCapital ? startExcl : founding.exclusionRadius;
      const d = hexDistance(x, y, c.pos.x, c.pos.y);
      if (d < effExcl) return; // för nära en existerande stad (startskydd/ensamrätt)
      if (sameOwner) ownCityCount++;
    }
    if (ownCityCount > 0) {
      const inReach = this.state.cities.some(
        (c) => c.pos && this.foundedBy.get(c.id) === ownerId && hexDistance(x, y, c.pos.x, c.pos.y) <= founding.rangeRadius,
      );
      if (!inReach) return; // utom räckvidd från alla egna städer
    }

    owner.cash -= cost;
    const id = `founded-${this.state.cities.length}-${x}-${y}`;
    // 0.16-colony: staden föds TOM. Ingen auto-omlandsproduktion, inga auto-refinerier —
    // produktionen härleds varje tick ur placerade byggnader (§9). En liten GRATIS basmat
    // (§8) håller kolonin från direkt svält innan spelaren hunnit bygga; resten importeras.
    if (this.colony) {
      const col = this.config.colony!;
      const cfg: CityConfig = {
        id,
        name: id,
        population: founding.startPopulation,
        production: { [col.baseFoodGood]: col.baseFood },
        refineries: [],
        startInventory: founding.startInventory,
        pos: { x, y },
      };
      this.registerCity(cfg, ownerId);
      return;
    }
    const profile = profileFromHinterland(map, x, y, founding.harvestRadius);
    // Förädlingskedjor efter omlandet (0.11): spannmål→öl, ull→kläde, malm→stål→verktyg.
    // Varje steg är marginalgrindat i refine() → kedjan självbegränsas. Geografin (vilka
    // råvaror omlandet ger) avgör vilka förädlade varor staden kan producera.
    const cap = founding.refineryCapacity;
    const refineries: CityConfig["refineries"] = [];
    if ((profile.grain ?? 0) > 0) refineries.push({ input: "grain", output: "beer", inputPerOutput: 2, capacityPerTick: cap });
    if ((profile.wool ?? 0) > 0) refineries.push({ input: "wool", output: "cloth", inputPerOutput: 2, capacityPerTick: cap });
    if ((profile.ironOre ?? 0) > 0) {
      refineries.push({ input: "ironOre", output: "steel", inputPerOutput: 2, capacityPerTick: cap });
      refineries.push({ input: "steel", output: "tools", inputPerOutput: 2, capacityPerTick: cap });
    }
    const cfg: CityConfig = {
      id,
      name: id,
      population: founding.startPopulation,
      production: profile,
      refineries,
      startInventory: founding.startInventory,
      pos: { x, y },
    };
    this.registerCity(cfg, ownerId);
  }

  /**
   * Skalad grundningskostnad för ägarens NÄSTA stad. Delas av UI/preview/botar (samma
   * siffra överallt) så en klick/beslut aldrig avvisas TYST på fel kostnad. Platt i
   * testMode (costScaleFactor vilande → 0.4/0.5-platsvalstester oförändrade).
   */
  foundingCostFor(ownerId: string): number {
    const founding = this.config.founding;
    if (!founding) return Infinity;
    const ownCityCount = this.state.cities.reduce(
      (n, c) => n + (c.pos && this.foundedBy.get(c.id) === ownerId ? 1 : 0),
      0,
    );
    const scaleFactor = this.dynamics ? (founding.costScaleFactor ?? 1) : 1;
    return founding.cost * Math.pow(scaleFactor, ownCityCount);
  }


  /** Lägger till en stad i tillstånd + config och registrerar interna cachear (0.4). */
  private registerCity(cfg: CityConfig, ownerId: string): void {
    const isFirst = !this.firstCityByOwner.has(ownerId);
    // 0.8: en icke-huvudstad auto-kopplas till närmsta EGNA hub som submarknad (§2).
    // Huvudstaden (isFirst) förblir alltid en hub. Utan submarkets = ren 1:1-hub (0.7).
    if (this.submarkets && !isFirst && cfg.pos) {
      const hub = this.nearestOwnHub(ownerId, cfg.pos.x, cfg.pos.y);
      if (hub) {
        cfg.role = "sub";
        cfg.marketId = hub.id;
      }
    }
    this.config.cities.push(cfg);
    // Hub → egen marknad (skapas). Sub → hubbens marknad (redan skapad) via marketId.
    const mid = marketIdOf(cfg);
    let market = this.market(mid);
    if (!market) {
      market = initMarket(mid, cfg.startInventory, this.config.basePrices);
      this.state.markets.push(market);
    }
    const cityState = initCityState(cfg, market);
    cityState.owner = ownerId;
    cityState.isCapital = isFirst;
    this.state.cities.push(cityState);
    this.foundedBy.set(cfg.id, ownerId);
    if (isFirst) this.firstCityByOwner.set(ownerId, cfg.id);
    this.initCityDynamics(cfg.id, cfg.tier ?? "village");
    const nat = new Set<Good>();
    for (const g of GOODS) if ((cfg.production[g] ?? 0) > 0) nat.add(g);
    for (const r of cfg.refineries) nat.add(r.output);
    this.nativeGoods.set(cfg.id, nat);
    let desired = this.desiredStock.get(mid);
    if (!desired) {
      desired = emptyGoods();
      this.desiredStock.set(mid, desired);
    }
    for (const g of GOODS) desired[g] += cfg.population * this.config.consumptionPerCapita[g] * this.config.bufferFactor;
    const scale = emptyGoods();
    for (const g of GOODS) scale[g] = 1;
    this.productionScale.set(cfg.id, scale);
  }

  /**
   * Chartrar en ny huvudmarknad (0.8 §2). Promotar en egen Town+ submarknad till hub
   * och flyttar valda egna submarknader till den. Validerar deterministiskt:
   *   - submarknader aktiva, ägaren + staden finns, staden är EGEN,
   *   - staden är en submarknad (ej redan hub) och minst Town,
   *   - ägaren har råd med charter-kostnaden.
   * Effekt: kostnaden dras; en ny pool skapas seedad från stadens buffert (pool-frö,
   * priser från baspris); staden aliasar nu sin egen pool; valda egna submarknader
   * pekas om till den nya hubben. Ogiltig charter = ren no-op. (test:charter-rules)
   */
  private charterMarket(ownerId: string, cityId: string, memberCityIds: string[]): void {
    if (!this.submarkets) return;
    const owner = this.trader(ownerId);
    const city = this.city(cityId);
    if (!owner || !city) return;
    if (this.foundedBy.get(cityId) !== ownerId) return; // måste vara egen stad
    if (city.role !== "sub") return; // ej redan hub
    if ((this.tierByCity.get(cityId) ?? "village") === "village") return; // Town+ krav
    const cost = this.config.submarket!.charterCost;
    if (owner.cash < cost) return;

    owner.cash -= cost;
    // Ny huvudmarknad seedad från stadens buffert (pool-frö); priser från baspris.
    const market = initMarket(cityId, city.inventory, this.config.basePrices);
    this.state.markets.push(market);
    this.desiredStock.set(cityId, emptyGoods()); // nästa recompute fyller aggregatet
    // Promota staden till hub: den aliasar nu sin egen pool (lager/brist/priser).
    city.role = "hub";
    city.marketId = cityId;
    city.inventory = market.inventory;
    city.shortage = market.shortage;
    city.prices = market.prices;
    // Flytta valda EGNA submarknader till den nya marknaden (ingen auto-omkoppling).
    for (const mid of memberCityIds) {
      if (mid === cityId) continue;
      const member = this.city(mid);
      if (!member || this.foundedBy.get(mid) !== ownerId || member.role !== "sub") continue;
      member.marketId = cityId;
      member.prices = market.prices; // läser nu den nya hubbens priser
    }
    // Avbryt buffertflöden knutna till omkopplade städer (gammal hub-referens ogiltig).
    this.state.submarketFlows = this.state.submarketFlows.filter(
      (f) => f.subId !== cityId && !memberCityIds.includes(f.subId),
    );
  }

  /**
   * Finansierar en ny byggnad (0.3): nivå 1-kostnad dras direkt från ägaren.
   * Ingen kredit; dubbelbyggnad i samma stad+vara ignoreras. Effekt efter byggtid.
   */
  private investBuild(cityId: string, good: Good, ownerId: string): void {
    if (this.building(cityId, good)) return;
    const owner = this.trader(ownerId);
    if (!owner || !this.city(cityId)) return;
    const cost = this.config.investment.costs[good][0];
    if (cost > owner.cash) return;
    owner.cash -= cost;
    this.state.buildings.push({
      cityId,
      good,
      ownerId,
      level: 0,
      pendingLevel: 1,
      buildTicksRemaining: this.config.investment.buildTime,
    });
  }

  /**
   * Uppgraderar en färdig byggnad ett steg (max nivå 3). Kostnaden för målnivån
   * dras direkt; endast ägaren kan uppgradera och bara när inget bygge pågår.
   */
  private investUpgrade(cityId: string, good: Good, ownerId: string): void {
    const b = this.building(cityId, good);
    if (!b || b.ownerId !== ownerId) return;
    if (b.buildTicksRemaining > 0 || b.level >= 3) return;
    const owner = this.trader(ownerId);
    if (!owner) return;
    const cost = this.config.investment.costs[good][b.level]; // nästa nivå = index level
    if (cost > owner.cash) return;
    owner.cash -= cost;
    b.pendingLevel = b.level + 1;
    b.buildTicksRemaining = this.config.investment.buildTime;
  }

  /**
   * Bygger en wharf (0.13): nivå 1-kostnaden dras direkt från ägaren. Krav: hamnar aktiva
   * (portsRequired), staden finns och är EGEN, har vattenaccess (kust/flod), ingen hamn
   * redan. Effekt (sjötraversering) efter byggtiden. Ogiltigt = ren no-op.
   */
  private buildPort(cityId: string, ownerId: string): void {
    if (!this.portsRequired || !this.map) return;
    const pc = this.config.ports!;
    const city = this.city(cityId);
    const owner = this.trader(ownerId);
    if (!city || !owner) return;
    if (this.foundedBy.get(cityId) !== ownerId) return; // bara egen stad
    if (this.portOf(cityId)) return; // redan en hamn
    if (!city.pos || !hasWaterAccess(this.map, city.pos.x, city.pos.y)) return; // kräver vattenaccess
    const cost = pc.costs[0];
    if (cost > owner.cash) return;
    owner.cash -= cost;
    this.state.ports.push({ cityId, ownerId, level: 0, pendingLevel: 1, buildTicksRemaining: pc.buildTime });
  }

  /**
   * Uppgraderar en hamn ett steg (wharf→dock→port, max level 3). Krav: hamnen finns, är
   * ägarens, inget bygge pågår, och stadens tier når tier-gaten för målstorleken (dock/
   * port kräver Town+). Målnivåns kostnad dras direkt; effekt efter byggtiden.
   */
  private upgradePort(cityId: string, ownerId: string): void {
    if (!this.portsRequired) return;
    const pc = this.config.ports!;
    const p = this.portOf(cityId);
    if (!p || p.ownerId !== ownerId) return;
    if (p.buildTicksRemaining > 0 || p.level >= 3) return;
    // Tier-gate för målstorleken (index level = nästa storlek).
    const needTier = pc.minTierByLevel[p.level];
    const cityTier = this.tierByCity.get(cityId) ?? "village";
    if (!this.tierAtLeast(cityTier, needTier)) return;
    const owner = this.trader(ownerId);
    if (!owner) return;
    const cost = pc.costs[p.level]; // nästa storlek = index level
    if (cost > owner.cash) return;
    owner.cash -= cost;
    p.pendingLevel = p.level + 1;
    p.buildTicksRemaining = pc.buildTime;
  }

  /** Är tier `a` minst `b` (village < town < city)? Rund tier-jämförelse (0.13 gate). */
  private tierAtLeast(a: CityTier, b: CityTier): boolean {
    const order: Record<CityTier, number> = { village: 0, town: 1, city: 2 };
    return order[a] >= order[b];
  }

  // ── 0.16 "Kolonierna" — placerade, typade byggnader (gate `colony`) ───────────

  private colonyBuilding(id: string): ColonyBuilding | undefined {
    return this.state.colonyBuildings.find((b) => b.id === id);
  }

  /** Kostnad för en colony-byggnad av given typ på given nivå (1-indexerad). Delad (0.11-läxan). */
  private colonyCostForKind(kind: BuildingKind, level: number): number {
    const col = this.config.colony!;
    const costs = kind in REFINER_CHAIN ? col.refinerCosts : col.extractorCosts;
    return costs[Math.min(costs.length - 1, Math.max(0, level - 1))];
  }

  /** Stadens byggbara radie (hexringar), tier-beroende (§4/§14 default: växer milt). */
  private buildableRadiusFor(cityId: string): number {
    const col = this.config.colony!;
    const tier = this.tierByCity.get(cityId) ?? "village";
    return col.buildableRadiusByTier[tier];
  }

  /**
   * Placerar en typad colony-byggnad (0.16 §3): nivå 1-kostnaden dras direkt. Validerar
   * deterministiskt: colony-läge på, staden finns och är EGEN, hexen ligger på kartan (ej
   * vatten) OCH inom stadens byggbara radie, ägaren har råd. Effekt (extraktion/förädling)
   * efter byggtiden. Ogiltig placering = ren no-op (aldrig tyst avvisad via fel kostnad —
   * delad kostnadsfunktion). Flera av samma typ tillåtna (id-nycklad).
   */
  private buildColonyBuilding(cityId: string, ownerId: string, kind: BuildingKind, x: number, y: number): void {
    if (!this.colony || !this.map) return;
    const city = this.city(cityId);
    const owner = this.trader(ownerId);
    if (!city || !owner || !city.pos) return;
    if (this.foundedBy.get(cityId) !== ownerId) return; // bara egen stad
    if (!Number.isInteger(x) || !Number.isInteger(y)) return;
    if (x < 0 || y < 0 || x >= this.map.width || y >= this.map.height) return;
    if (this.map.tiles[y * this.map.width + x].terrain === "water") return; // ej på hav
    if (hexDistance(x, y, city.pos.x, city.pos.y) > this.buildableRadiusFor(cityId)) return; // utom byggbar radie
    const cost = this.colonyCostForKind(kind, 1);
    if (cost > owner.cash) return;
    owner.cash -= cost;
    const id = `colony-${this.state.colonyBuildings.length}-${kind}-${x}-${y}`;
    this.state.colonyBuildings.push({
      id,
      cityId,
      ownerId,
      kind,
      pos: { x, y },
      level: 0,
      pendingLevel: 1,
      buildTicksRemaining: this.config.colony!.buildTime,
    });
  }

  /**
   * Uppgraderar en colony-byggnad ett steg (max nivå 3). Målnivåns kostnad dras direkt; bara
   * ägaren, och bara när inget bygge pågår. Effekt efter byggtiden. Ogiltig = ren no-op.
   */
  private upgradeColonyBuilding(buildingId: string, ownerId: string): void {
    if (!this.colony) return;
    const b = this.colonyBuilding(buildingId);
    if (!b || b.ownerId !== ownerId) return;
    if (b.buildTicksRemaining > 0 || b.level >= 3) return;
    const owner = this.trader(ownerId);
    if (!owner) return;
    const cost = this.colonyCostForKind(b.kind, b.level + 1);
    if (cost > owner.cash) return;
    owner.cash -= cost;
    b.pendingLevel = b.level + 1;
    b.buildTicksRemaining = this.config.colony!.buildTime;
  }

  /** Publik kostnad för nästa nivå av en colony-byggnad (UI). level=0 → bygga (nivå 1). */
  colonyBuildCost(kind: BuildingKind, level: number): number {
    if (!this.config.colony) return Infinity;
    return this.colonyCostForKind(kind, level + 1);
  }

  /** Publik byggbar radie för en stad (UI). 0 utan colony-läge. */
  buildableRadius(cityId: string): number {
    if (!this.colony) return 0;
    return this.buildableRadiusFor(cityId);
  }

  /** Rå extraktion/tick FÖRE arbetskraftsgrind för en byggnad (test/UI). 0 om ej extraktor/klar. */
  colonyOutputOf(buildingId: string): number {
    if (!this.colony) return 0;
    const b = this.colonyBuilding(buildingId);
    return b ? this.colonyExtractorOutput(b) : 0;
  }

  /** Effektiv extraktionsradie (hexringar) för en byggnad (test/UI). 0 om okänd. */
  extractionRadiusOf(buildingId: string): number {
    if (!this.colony) return 0;
    const b = this.colonyBuilding(buildingId);
    return b ? this.extractionRadiusFor(b) : 0;
  }

  /** Arbetskraftsfaktor (0..1) för en vara i en stad detta tick (test/UI). 1 utan labor. */
  laborFactorOf(cityId: string, good: Good): number {
    return this.laborFactorFor(cityId, good);
  }

  /**
   * Effektiv extraktionsradie (hexringar) för en byggnad (0.16 §6): ρ(ℓ) =
   * config.extractionRadius (= ρ0 × k) × radiusFactor(ℓ). Golvad till heltal för
   * cellräkningen. Uppgradering ger sekundärt lite större radie (primärt mer per hex).
   */
  private extractionRadiusFor(b: ColonyBuilding): number {
    const col = this.config.colony!;
    const lvl = Math.max(1, b.level);
    const rf = col.radiusFactorByLevel[Math.min(col.radiusFactorByLevel.length - 1, lvl - 1)];
    return Math.floor(col.extractionRadius * rf);
  }

  /**
   * Vinnaren av en nod-hex bland samma-typ-byggnader (0.16 §14, claim): den NÄRMASTE
   * byggnaden av samma kind vars radie täcker hexen; tie-break på byggnads-id (deterministiskt).
   * Bara FÄRDIGA byggnader (level≥1) tävlar. Gör "placera en till för att täcka mer" meningsfullt.
   */
  private claimWinner(hx: number, hy: number, kind: BuildingKind): ColonyBuilding | undefined {
    let best: ColonyBuilding | undefined;
    let bestD = Infinity;
    for (const b of this.state.colonyBuildings) {
      if (b.kind !== kind || b.level < 1) continue;
      const d = hexDistance(hx, hy, b.pos.x, b.pos.y);
      if (d > this.extractionRadiusFor(b)) continue;
      if (d < bestD || (d === bestD && best && b.id < best.id)) {
        bestD = d;
        best = b;
      }
    }
    return best;
  }

  /**
   * Rå extraktionssumma S för en extraktor (0.16 §6): Σ över täckta, CLAIMade nod-hexar av
   * RESOURCE_YIELD[res] × richness. Läser kartan. 0 för förädling / utan matchande nod i radien.
   */
  private extractionRawSum(b: ColonyBuilding): number {
    const res = EXTRACTOR_RESOURCE[b.kind];
    if (!res || !this.map || b.level < 1) return 0;
    const R = this.extractionRadiusFor(b);
    const yieldPer = RESOURCE_YIELD[res][res] ?? 0;
    const { width, height } = this.map;
    const minY = Math.max(0, b.pos.y - R);
    const maxY = Math.min(height - 1, b.pos.y + R);
    const minX = Math.max(0, b.pos.x - R);
    const maxX = Math.min(width - 1, b.pos.x + R);
    let S = 0;
    for (let ty = minY; ty <= maxY; ty++) {
      for (let tx = minX; tx <= maxX; tx++) {
        if (hexDistance(b.pos.x, b.pos.y, tx, ty) > R) continue;
        const tile = this.map.tiles[ty * width + tx];
        if (tile.resource !== res) continue;
        // Claim: hexen räknas bara om DENNA byggnad är dess vinnare (närmast, tie-break id).
        const winner = this.claimWinner(tx, ty, b.kind);
        if (winner && winner.id !== b.id) continue;
        S += yieldPer * tile.richness;
      }
    }
    return S;
  }

  /** Antal celler i en hex-skiva med cell-radie n: A(n) = 3n² + 3n + 1. */
  private static hexDiscCells(n: number): number {
    return 3 * n * n + 3 * n + 1;
  }

  /**
   * Extraktion/tick FÖRE arbetskraftsgrind (0.16 §6): out0 = rateFactor(ℓ) · (1/k²-normalisering)
   * · S. Normaliseringen är den EXAKTA skiv-cellkvoten A(R₀)/A(R), R₀ = R/k (samma försonings-
   * kontrakt som 0.15:s profileFromHinterland) → en åder ger SAMMA total vid k=1 och k=3 (H2).
   * Förankrat: k=1 → R₀=R → faktor 1 → referens-talen exakt (test:extraction-k-anchored).
   */
  private colonyExtractorOutput(b: ColonyBuilding): number {
    const col = this.config.colony!;
    if (!(b.kind in EXTRACTOR_RESOURCE) || b.level < 1) return 0;
    const S = this.extractionRawSum(b);
    if (S <= 0) return 0;
    const rate = col.rateFactorByLevel[Math.min(col.rateFactorByLevel.length - 1, b.level - 1)];
    const R = this.extractionRadiusFor(b);
    const k = Math.max(1, Math.floor(this.map?.resolution ?? 1));
    const norm = k === 1 ? 1 : Engine.hexDiscCells(R / k) / Engine.hexDiscCells(R);
    return rate * norm * S;
  }

  /** Förädlings-kapacitet/tick för en förädlingsbyggnad (0.16): capacityByLevel(ℓ). 0 annars. */
  private colonyRefinerCapacity(b: ColonyBuilding): number {
    const col = this.config.colony!;
    if (!(b.kind in REFINER_CHAIN) || b.level < 1) return 0;
    return col.refinerCapacityByLevel[Math.min(col.refinerCapacityByLevel.length - 1, b.level - 1)];
  }

  /**
   * Aktiverar en autonom rutt (M4.5): engångsavgift dras från ägarens kassa.
   * Ingen kredit — saknar ägaren råd blir ingen rutt. Dubbelaktivering ignoreras.
   */
  private activateRoute(
    routeId: string,
    ownerId: string,
    from: string,
    to: string,
    good?: Good,
  ): void {
    if (this.route(routeId)) return;
    const owner = this.trader(ownerId);
    if (!owner || from === to || !this.city(from) || !this.city(to)) return;
    // 0.8: rutter går bara hub↔hub — submarknader har ingen prisnod och kan aldrig
    // vara rutt-ändpunkt (§1). No-op utan submarkets (rena hubbar → oförändrat).
    if (this.submarkets && (this.city(from)!.role === "sub" || this.city(to)!.role === "sub")) return;
    const fee = this.config.routing.activationFee;
    if (fee > owner.cash) return;
    owner.cash -= fee;
    this.state.routes.push({
      id: routeId,
      from,
      to,
      good: good ?? null,
      ownerId,
      active: true,
      priority: 0,
      delivery: null,
      forcedUnits: 0,
    });
  }

  private trader(id: string): TraderState | undefined {
    return this.state.traders.find((t) => t.id === id);
  }

  private city(id: string): CityState | undefined {
    return this.state.cities.find((c) => c.id === id);
  }

  private market(id: string): MarketState | undefined {
    return this.state.markets.find((m) => m.id === id);
  }

  /**
   * Köp: handlaren måste vara i staden och inte i transit.
   * Marknadspåverkan (§5): execution-pris = pris × (1 + coeff × andel av lagret).
   * Kvantiteten klampas till tillgängligt lager och råd (cash).
   */
  private buy(traderId: string, cityId: string, good: Good, quantity: number): void {
    const t = this.trader(traderId);
    const c = this.city(cityId);
    if (!t || !c || t.transitRemaining > 0 || t.location !== cityId) return;
    const stock = c.inventory[good];
    let q = Math.min(quantity, Math.floor(stock));
    if (q <= 0) return;
    const coeff = this.config.marketImpactCoeff;
    // Klampa till det handlaren har råd med (inklusive påverkan).
    while (q > 0) {
      const impact = 1 + coeff * (q / stock);
      const cost = q * c.prices[good] * impact;
      if (cost <= t.cash) {
        t.cash -= cost;
        c.inventory[good] -= q;
        t.cargo[good] += q;
        return;
      }
      q--;
    }
  }

  /**
   * Sälj: handlaren måste vara i staden och bära varan.
   * Marknadspåverkan: execution-pris = pris × (1 - coeff × andel av lagret efter sälj).
   */
  private sell(traderId: string, cityId: string, good: Good, quantity: number): void {
    const t = this.trader(traderId);
    const c = this.city(cityId);
    if (!t || !c || t.transitRemaining > 0 || t.location !== cityId) return;
    const q = Math.min(quantity, Math.floor(t.cargo[good]));
    if (q <= 0) return;
    const coeff = this.config.marketImpactCoeff;
    const impact = 1 - coeff * (q / (c.inventory[good] + q));
    const revenue = q * c.prices[good] * Math.max(0, impact);
    t.cash += revenue;
    t.cargo[good] -= q;
    c.inventory[good] += q;
  }

  /**
   * Res: skickar handlaren mot en stad. Tar freight.travelTime tickar.
   * Frakt = fast avgift + per lastenhet, dras direkt (kapitalet är bundet under resan).
   */
  private travel(traderId: string, toCityId: string): void {
    const t = this.trader(traderId);
    const dest = this.city(toCityId);
    if (!t || !dest || t.transitRemaining > 0 || t.location === toCityId) return;
    const cargoUnits = GOODS.reduce((sum, g) => sum + t.cargo[g], 0);
    const { fixedFee, perUnitFee, travelTime } = this.config.freight;
    // 0.12: i distansläge kostar resan billigaste vägens sträckkostnad (per steg) och
    // tar path-restid; annars platt avgift + restid (classic/bakåtkompat oförändrat).
    let unitFee = perUnitFee;
    let ticks = travelTime;
    if (this.distanceMode) {
      const p = this.pathFor(t.location, toCityId);
      if (p) {
        unitFee = p.cost;
        ticks = Math.max(1, Math.round(p.time));
      }
    }
    const fee = fixedFee + unitFee * cargoUnits;
    // Ingen kredit: kan handlaren inte betala frakten blir det ingen resa.
    if (fee > t.cash) return;
    t.cash -= fee;
    t.transitRemaining = ticks;
    t.destination = toCityId;
  }

  /** Framflyttar pågående resor; en handlare anländer när transitRemaining når 0. */
  private advanceTransit(): void {
    for (const t of this.state.traders) {
      if (t.transitRemaining <= 0) continue;
      t.transitRemaining -= 1;
      if (t.transitRemaining === 0 && t.destination) {
        t.location = t.destination;
        t.destination = null;
      }
    }
  }

  /**
   * Autonoma rutter skickar leveranser (M4.5). Körs i början av varje tick.
   *
   * Determinism: ordningen är prioritet fallande, sedan rutt-id stigande —
   * OBEROENDE av spelarval som inte rör just den rutten. Ingen RNG konsumeras,
   * så rutt-utvärdering påverkar inte prisbrusets sekvens (samma mönster som
   * setProductionScale). Knapp global kapacitet gör prioritering meningsfull.
   */
  private processRouteDispatches(): void {
    const routes = this.state.routes;
    if (routes.length === 0) return;
    const { globalMaxConcurrent } = this.config.routing;
    let inFlight = routes.reduce((n, r) => n + (r.delivery ? 1 : 0), 0);
    if (inFlight >= globalMaxConcurrent) return;

    const idle = routes
      .filter((r) => r.active && r.delivery === null)
      .sort(
        (a, b) =>
          // Tvingade leveranser först, sedan prioritet fallande, sedan id stigande
          // (deterministiskt och oberoende av spelarval som inte rör rutten).
          (b.forcedUnits > 0 ? 1 : 0) - (a.forcedUnits > 0 ? 1 : 0) ||
          b.priority - a.priority ||
          (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );

    for (const route of idle) {
      if (inFlight >= globalMaxConcurrent) break;
      const plan = this.planDelivery(route);
      if (!plan) {
        route.forcedUnits = 0; // tvingad leverans utan möjlig riktning — förbrukad
        continue;
      }
      const owner = this.trader(route.ownerId)!;
      const src = this.city(plan.src)!;
      // Inköp vid källan + frakt dras direkt (kapitalbindning, som manuell travel).
      owner.cash -= plan.buyCost + plan.freight;
      src.inventory[plan.good] -= plan.quantity;
      // Handelssaldo (0.7): källan EXPORTERAR → krediteras varans värde (driver
      // migration/tier-överskott mot producent-hubbar).
      this.addTrade(plan.src, plan.buyCost);
      route.delivery = {
        good: plan.good,
        quantity: plan.quantity,
        dest: plan.dest,
        arrivalIn: plan.travelTime,
        totalTime: plan.travelTime,
        paid: plan.buyCost + plan.freight,
      };
      route.forcedUnits = 0;
      inFlight++;
    }
  }

  /**
   * Väljer bästa lönsamma leverans för en rutt: bästa (vara, riktning, kvantitet).
   * Skickar från den billigare till den dyrare änden när förväntat netto (efter
   * frakt + egen marknadspåverkan) överstiger tröskeln. Returnerar null annars.
   */
  private planDelivery(route: RouteState): DeliveryPlan | null {
    const owner = this.trader(route.ownerId);
    if (!owner) return null;
    const goods = route.good ? [route.good] : GOODS;
    const coeff = this.config.marketImpactCoeff;
    const { fixedFee, perUnitFee, travelTime } = this.config.freight;
    const distance = this.distanceMode;
    // Frakt per riktning. 0.12 (distansläge): per-enhets-kostnad + restid = billigaste
    // vägens sträckkostnad (path-cache; startrutan betalas ej). Gammalt läge (0.6): platt
    // avgift + vattenrabatt (waterFactor) om båda ändar har vattentillgång.
    const wf = this.waterFactorFor(route.from, route.to);
    const waterUnitFee = perUnitFee * wf;
    const waterTravel = Math.max(1, Math.round(travelTime * wf));
    const { deliveryVolume, sourceStockFraction, marginThreshold } = this.config.routing;
    // Tvingad leverans (spelaringripande): kringgå marginaltröskeln och använd den
    // tvingade volymen som tak. Riktning/vara väljs fortfarande efter bästa netto.
    const forced = route.forcedUnits > 0;
    const directions: ReadonlyArray<readonly [string, string]> = [
      [route.from, route.to],
      [route.to, route.from],
    ];

    let best: DeliveryPlan | null = null;
    for (const g of goods) {
      for (const [srcId, dstId] of directions) {
        // Per-enhets-fraktkostnad + restid för DENNA riktning.
        let unitFee: number;
        let travel: number;
        // Volymtak: land = deliveryVolume; sjöled (0.13) = hamnkapacitet (min över ändar) →
        // sjö bär större last per resa. Tvingad leverans sätter sitt eget tak. Per riktning.
        let volumeCap = deliveryVolume;
        if (distance) {
          const path = this.pathFor(srcId, dstId);
          if (!path) continue; // onåbart (t.ex. ö utan sjöförbindelse) → hoppa riktningen
          unitFee = path.cost;
          travel = Math.max(1, Math.round(path.time));
          if (this.portsRequired && path.waterSteps > 0) volumeCap = this.seaCapacity(srcId, dstId);
        } else {
          unitFee = waterUnitFee;
          travel = waterTravel;
        }
        if (forced) volumeCap = route.forcedUnits;
        const source = this.city(srcId)!;
        const dest = this.city(dstId)!;
        const srcStock = source.inventory[g];
        if (srcStock < 1) continue;
        const srcPrice = source.prices[g];
        const dstPrice = dest.prices[g];
        if (dstPrice <= srcPrice) continue; // ingen spread i denna riktning

        // Kvantitet: begränsad av (tvingad) volym, andel av källlager och ägarens råd.
        let q = Math.min(volumeCap, Math.floor(srcStock * sourceStockFraction));
        while (q >= 1) {
          const cost = q * srcPrice * (1 + coeff * (q / srcStock));
          const freight = fixedFee + unitFee * q;
          if (cost + freight <= owner.cash) break;
          q--;
        }
        if (q < 1) continue;

        const buyCost = q * srcPrice * (1 + coeff * (q / srcStock));
        const freight = fixedFee + unitFee * q;
        const destStock = dest.inventory[g];
        const sellImpact = 1 - coeff * (q / (destStock + q));
        const sellRev = q * dstPrice * Math.max(0, sellImpact);
        const expectedNet = sellRev - buyCost - freight;
        // Marginaltröskeln grindar bara icke-tvingade leveranser.
        if (!forced && expectedNet <= marginThreshold) continue;
        if (!best || expectedNet > best.expectedNet) {
          best = { good: g, src: srcId, dest: dstId, quantity: q, buyCost, freight, travelTime: travel, expectedNet };
        }
      }
    }
    return best;
  }

  /**
   * Framflyttar pågående leveranser. Vid framkomst säljs lasten på destinationen
   * (marknadspåverkan) och intäkten bokförs mot ägaren. Körs i slutet av tick.
   */
  private advanceRouteDeliveries(): void {
    for (const route of this.state.routes) {
      const d = route.delivery;
      if (!d) continue;
      d.arrivalIn -= 1;
      if (d.arrivalIn > 0) continue;
      const dest = this.city(d.dest);
      const owner = this.trader(route.ownerId);
      if (dest && owner) {
        const coeff = this.config.marketImpactCoeff;
        const destStock = dest.inventory[d.good];
        const impact = 1 - coeff * (d.quantity / (destStock + d.quantity));
        const revenue = d.quantity * dest.prices[d.good] * Math.max(0, impact);
        owner.cash += revenue;
        dest.inventory[d.good] += d.quantity;
        // Handelssaldo (0.7): destinationen IMPORTERAR → debiteras varans värde.
        this.addTrade(d.dest, -revenue);
      }
      route.delivery = null;
    }
  }

  /**
   * Buffertflöden submarknad→/←hub (0.8). Körs efter konsumtion: en submarknads
   * buffert jämförs mot sitt mål (N ticks lokal konsumtion). Överskott skickas till
   * hubbens pool, underskott beställs från poolen — båda med restidsfördröjning
   * (by↔hub, vattenrabatt återanvänd). En strypventil: högst ETT flöde i transit per
   * (submarknad, vara) → ingen översändning. Deterministiskt (fast ordning, ingen RNG).
   */
  private dispatchSubmarketFlows(): void {
    const bufferTicks = this.config.submarket!.bufferTicks;
    for (const sub of this.state.cities) {
      if (sub.role !== "sub") continue;
      const hubId = sub.marketId;
      const pool = this.market(hubId);
      if (!pool) continue;
      // 0.13: i portsRequired-läge kräver by↔hub-flödet en giltig väg. En ö-submarknad utan
      // hamn (eller vars hub saknar hamn i land) saknar path → isolerad (inget flöde, lokal
      // brist, ingen tier-lyft) tills hamnar byggs. Realiserar den hårda ö-grinden (§11).
      if (this.portsRequired && !this.pathFor(sub.id, hubId)) continue;
      const t = this.submarketFlowTime(sub, hubId);
      for (const g of GOODS) {
        // Redan ett flöde i transit för (submarknad, vara)? Hoppa (strypventil).
        if (this.state.submarketFlows.some((f) => f.subId === sub.id && f.good === g)) continue;
        const target = sub.population * this.perCapita(sub.id, g) * bufferTicks;
        const delta = sub.inventory[g] - target;
        if (delta >= 1) {
          // Överskott: skicka mängden över målet till hubbens pool.
          const q = Math.floor(delta);
          sub.inventory[g] -= q;
          this.state.submarketFlows.push({ subId: sub.id, hubId, good: g, quantity: q, direction: "toPool", arrivalIn: t, totalTime: t });
        } else if (delta <= -1) {
          // Underskott: beställ upp till målet, begränsat av vad poolen faktiskt har.
          const need = Math.floor(-delta);
          const take = Math.min(need, Math.floor(pool.inventory[g]));
          if (take >= 1) {
            pool.inventory[g] -= take;
            // Courtage-genomströmning: hubben omfördelar poolvärde till submarknaden.
            this.addBrokerageThroughput(hubId, g, take);
            this.state.submarketFlows.push({ subId: sub.id, hubId, good: g, quantity: take, direction: "toBuffer", arrivalIn: t, totalTime: t });
          }
        }
      }
    }
  }

  private addBrokerageThroughput(hubId: string, g: Good, q: number): void {
    let m = this.brokerageThroughput.get(hubId);
    if (!m) {
      m = emptyGoods();
      this.brokerageThroughput.set(hubId, m);
    }
    m[g] += q;
  }

  /**
   * Restid för ett buffertflöde submarknad↔hub (0.8). Skalar med hex-avståndet (1
   * tick/tile) och halveras på en vattenled (waterFactor) — så NÄRA placering + kust
   * ger snabbare flöden = mindre kapitalbindning = bättre struktur (H5). Utan
   * positioner (icke-kartläge) faller den tillbaka på freight.travelTime.
   */
  private submarketFlowTime(sub: CityState, hubId: string): number {
    // 0.12: i distansläge ärver flödet path-restiden (§8:s "billigaste väg" blir äkta).
    if (this.distanceMode) {
      const p = this.pathFor(sub.id, hubId);
      if (p) return Math.max(1, Math.round(p.time));
    }
    const wf = this.waterFactorFor(sub.id, hubId);
    const hub = this.city(hubId);
    if (sub.pos && hub?.pos) {
      return Math.max(1, Math.round(hexDistance(sub.pos.x, sub.pos.y, hub.pos.x, hub.pos.y) * wf));
    }
    return Math.max(1, Math.round(this.config.freight.travelTime * wf));
  }

  /** Närmsta EGNA hub (hex-avstånd) till en position (0.8, auto-koppling/charter). */
  private nearestOwnHub(ownerId: string, x: number, y: number): CityState | undefined {
    let best: CityState | undefined;
    let bestD = Infinity;
    for (const c of this.state.cities) {
      if (c.role !== "hub" || !c.pos || this.foundedBy.get(c.id) !== ownerId) continue;
      const d = hexDistance(x, y, c.pos.x, c.pos.y);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  /**
   * Framflyttar pågående buffertflöden (0.8). Vid ankomst landar lasten i poolen
   * (export) eller bufferten (import) och handelssaldot bokförs på submarknaden till
   * HUBBENS pris (§8: nettoflöde värderat till hubpris vid leverans → matar samma
   * EMA som 0.7 → tier-lyft/migration fungerar oförändrat för submarknader).
   */
  private advanceSubmarketFlows(): void {
    const remaining: SubmarketFlow[] = [];
    for (const f of this.state.submarketFlows) {
      f.arrivalIn -= 1;
      if (f.arrivalIn > 0) {
        remaining.push(f);
        continue;
      }
      const pool = this.market(f.hubId);
      const price = pool ? pool.prices[f.good] : 0;
      if (f.direction === "toPool") {
        if (pool) pool.inventory[f.good] += f.quantity;
        this.addTrade(f.subId, f.quantity * price); // export → kredit
      } else {
        const sub = this.city(f.subId);
        if (sub) sub.inventory[f.good] += f.quantity;
        this.addTrade(f.subId, -f.quantity * price); // import → debet
      }
    }
    this.state.submarketFlows = remaining;
  }

  /**
   * Tvåkanalsinkomst (0.8 §8). Körs sist, efter att tickens handel + EMA bokförts:
   *   Kanal 1 (exportutdelning): varje stad betalar sin ägare andel × max(0, utjämnat
   *     handelssaldo). Importtunga/självförsörjande städer ger ~0 (no-idle-empire).
   *   Kanal 2 (courtage): hubbens ägare får andel × omfördelat poolvärde (till hubpris)
   *     — samma "absorptions"-idé som byggnadsutdelningen: bara varor som faktiskt rör
   *     sig genom poolen betalar. En mättad/oanvänd pool ger noll (no-money-printer).
   */
  private applySubmarketIncome(): void {
    const { exportDividendShare, brokerageShare } = this.config.submarket!;
    // Kanal 1: exportutdelning per stad.
    for (const c of this.state.cities) {
      const ownerId = this.foundedBy.get(c.id);
      if (!ownerId) continue;
      const owner = this.trader(ownerId);
      if (!owner) continue;
      const bal = this.smoothedBalance.get(c.id) ?? 0;
      const div = exportDividendShare * Math.max(0, bal);
      if (div > 1e-9) {
        owner.cash += div;
        this.submarketIncomeThisTick.push({ ownerId, cityId: c.id, channel: "export", amount: div });
      }
    }
    // Kanal 2: courtage per hub.
    for (const [hubId, thru] of this.brokerageThroughput) {
      const ownerId = this.foundedBy.get(hubId);
      if (!ownerId) continue;
      const owner = this.trader(ownerId);
      const pool = this.market(hubId);
      if (!owner || !pool) continue;
      let value = 0;
      for (const g of GOODS) value += thru[g] * pool.prices[g];
      const fee = brokerageShare * value;
      if (fee > 1e-9) {
        owner.cash += fee;
        this.submarketIncomeThisTick.push({ ownerId, cityId: hubId, channel: "brokerage", amount: fee });
      }
    }
  }

  /** Submarknadsinkomster utbetalda under senaste tick() (för UI-panel; ej del av GameState). */
  getLastSubmarketIncome(): readonly { ownerId: string; cityId: string; channel: "export" | "brokerage"; amount: number }[] {
    return this.submarketIncomeThisTick;
  }

  /**
   * Sätter produktionsskala för en vara i en stad (1 = normal, 0.5 = halverad).
   * Chock-primitiv för scenarier/test:shock. Påverkar inte RNG-sekvensen.
   */
  setProductionScale(cityId: string, good: Good, scale: number): void {
    const s = this.productionScale.get(cityId);
    if (s) s[good] = scale;
  }

  /**
   * Kör ett simuleringssteg:
   * produktion → förädling → konsumtion → svänka (decay) → prisuppdatering.
   */
  tick(): void {
    const cfgById = new Map(this.config.cities.map((c) => [c.id, c]));
    this.dividendsThisTick = [];
    this.tierUpsThisTick = [];
    // 0.7: nollställ tickens handelssaldo och räkna om önskad lagernivå utifrån
    // aktuell befolkning + tier (efterfrågan är dynamisk — decay/desiredStock följer
    // med). No-op utan dynamics (statisk pop → precomputad desiredStock oförändrad).
    if (this.dynamics) {
      this.netTradeThisTick = new Map();
      this.recomputeDesiredStock();
    }
    // 0.8: nollställ tickens courtage-genomströmning + inkomsttelemetri. No-op utan submarkets.
    if (this.submarkets) {
      this.brokerageThroughput = new Map();
      this.submarketIncomeThisTick = [];
    }

    // Autonoma rutter köper vid källan före städernas uppdatering — dräneringen
    // syns i källans pris redan denna tick (no-op när inga rutter finns).
    this.processRouteDispatches();

    for (const city of this.state.cities) {
      const cfg = cfgById.get(city.id);
      if (!cfg) continue;
      // 0.9: fastställ tickens arbetskraftsfördelning FÖRE produktionen. No-op utan labor.
      if (this.labor) this.computeLaborFactors(city, cfg);
      this.produce(city, cfg);
      this.applyBuildings(city);
      // 0.16-colony: extraktorer producerar råvara (out × labor) + utdelning; förädling
      // omvandlar den. Körs efter basmat/0.3-byggnader, före konsumtion. No-op utan colony.
      if (this.colony) {
        this.applyColonyExtractors(city);
        this.refineColony(city);
      }
      this.refine(city, cfg);
      this.consume(city);
    }

    // 0.8: submarknadernas bufferter jämförs mot målet → överskott/underskott sätts i
    // transit mot/från hubbens pool. Körs FÖRE prissättning så en importdränering syns
    // i poolens pris redan denna tick. No-op utan submarkets.
    if (this.submarkets) this.dispatchSubmarketFlows();

    // Svänka (decay) + prissättning är MARKNADS-egenskaper (§8 v0.2). I 1:1-läget
    // backar varje marknad exakt en stad → identisk ordning som den gamla per-stad-
    // loopen (produce→…→consume→decay→updatePrices på samma lager).
    for (const market of this.state.markets) {
      this.decay(market);
      this.updatePrices(market);
    }

    this.advanceTransit();
    this.advanceRouteDeliveries();
    // 0.8: framflytta buffertflöden; vid ankomst bokförs handelssaldot (till hubpris).
    if (this.submarkets) this.advanceSubmarketFlows();
    this.advanceBuildings();
    this.advancePorts();
    // 0.16-colony: framflytta pågående byggen (extraktor/förädling). No-op utan colony.
    if (this.colony) this.advanceColonyBuildings();
    // 0.7: tvåmotorstillväxt + tier-lyft körs SIST, efter att tickens handel (dispatch
    // + framkomst) bokförts i handelssaldot. No-op utan dynamics.
    if (this.dynamics) this.updateGrowthAndTiers();
    // 0.8: tvåkanalsinkomst betalas ut efter att EMA-saldot uppdaterats. No-op utan submarkets.
    if (this.submarkets) this.applySubmarketIncome();
    this.state.tick += 1;
  }

  private produce(city: CityState, cfg: CityConfig): void {
    const noise = this.config.productionNoise;
    const scale = this.productionScale.get(city.id);
    const seas = this.config.seasonality;
    // Mild produktionsbonus per tier (0.7): högre tier producerar något mer. 1 utan
    // dynamics (bonus vilande) → klassiskt läge oförändrat.
    const tierBonus = this.dynamics
      ? this.config.tiers!.productionBonusByTier[this.tierByCity.get(city.id) ?? "village"]
      : 1;
    for (const g of GOODS) {
      const base = cfg.production[g];
      if (base === undefined || base === 0) continue;
      // Bruset dras alltid (deterministisk RNG-sekvens oavsett skala/chock).
      const factor = 1 + (this.rng.next() - 0.5) * 2 * noise;
      const s = scale ? scale[g] : 1;
      // Säsong: cyklisk modulering per vara (skapar spreadar som öppnas/stängs).
      const seasonal =
        seas && seas.amplitude > 0
          ? 1 + seas.amplitude * Math.sin((2 * Math.PI * this.state.tick) / seas.period + seas.phase[g])
          : 1;
      city.inventory[g] += base * factor * s * seasonal * tierBonus * this.laborFactorFor(city.id, g);
    }
  }

  /**
   * Arbetskraftsfaktor (0.9) för en vara i en stad: andelen av sektorns fulla
   * bemanning som befolkningen räcker till (0..1). 1 utan labor-modell.
   */
  private laborFactorFor(cityId: string, g: Good): number {
    if (!this.labor) return 1;
    return this.laborFactors.get(cityId)?.[g] ?? 1;
  }

  /**
   * Jobb-allokering (0.9 "Sysselsättningen"). Produktionen tak-styrs av befolkningen:
   * arbetskraft L = befolkning × participation, sektorskapacitet i units/tick vid full
   * bemanning ger ett arbetskraftsBEHOV (kapacitet / productivity). Räcker inte L till
   * allt fördelas den knappa arbetskraften på sektorerna efter LÖNSAMHET (marknadspris,
   * högst först) — en timmerrik by bemannar timmer och importerar resten; när den växer
   * bemannas fler sektorer och till slut binder markens kapacitet istället (fler munnar
   * = nettoimportör). Deterministisk, konsumerar ingen RNG.
   */
  private computeLaborFactors(city: CityState, cfg: CityConfig): void {
    const P = this.config.labor!;
    const L = Math.max(0, city.population * P.participation);
    const tierBonus = this.config.tiers!.productionBonusByTier[this.tierByCity.get(city.id) ?? "village"];
    const seas = this.config.seasonality;
    const scale = this.productionScale.get(city.id);
    const potential = emptyGoods();
    // Omland (samma uttryck som produce(), utan bruset → ingen RNG-konsumtion).
    for (const g of GOODS) {
      const base = cfg.production[g];
      if (base === undefined || base === 0) continue;
      const s = scale ? scale[g] : 1;
      const seasonal =
        seas && seas.amplitude > 0
          ? 1 + seas.amplitude * Math.sin((2 * Math.PI * this.state.tick) / seas.period + seas.phase[g])
          : 1;
      potential[g] += base * s * seasonal * tierBonus;
    }
    // Byggnader (spelarinvesteringar bemannas som egna sektorer).
    const native = this.nativeGoods.get(city.id);
    const { effectPerLevel, foreignFactor } = this.config.investment;
    for (const b of this.state.buildings) {
      if (b.cityId !== city.id || b.level <= 0) continue;
      const isNative = native ? native.has(b.good) : false;
      potential[b.good] += effectPerLevel[b.good] * b.level * (isNative ? 1 : foreignFactor);
    }
    // Förädling (t.ex. bryggeri): bemanningen av bruket = kapaciteten.
    for (const r of cfg.refineries) potential[r.output] += r.capacityPerTick;

    // 0.16-colony: placerade byggnader är egna sektorer (§7). Extraktor → area-normaliserad
    // rå-output (out0); förädling → kapaciteten. Fold in i potential så den MJUKA arbetskrafts-
    // grinden gäller dem: en överbyggd stad svälter på arbetskraft av sig själv (H3).
    if (this.colony) {
      for (const b of this.state.colonyBuildings) {
        if (b.cityId !== city.id || b.level <= 0) continue;
        const res = EXTRACTOR_RESOURCE[b.kind];
        if (res) potential[res] += this.colonyExtractorOutput(b);
        const chain = REFINER_CHAIN[b.kind];
        if (chain) potential[chain.output] += this.colonyRefinerCapacity(b);
      }
    }

    // Arbetskraftsbehov vid full bemanning + totalbehov — men bara för LÖNSAMMA sektorer.
    // En glutad sektor (pris < baspris × glutFloor) bemannas inte: arbetarna lämnar och
    // lagret slutar växa (jobb-allokering efter lönsamhet, inte bara prioritet).
    // Lönsamheten mäts mot MARKNADEN staden säljer in i (poolen för submarknader):
    // en submarknads lokala buffert hålls nära mål (överskott exporteras) så dess lokala
    // pris ser friskt ut även när poolen svämmar över — poolpriset är den sanna signalen.
    const mkt = this.market(city.marketId ?? city.id);
    const priceOf = (g: Good): number => (mkt ? mkt.prices[g] : city.prices[g]);
    const base = this.config.basePrices;
    const glut = P.glutFloor;
    const need = emptyGoods();
    const wanted: Good[] = [];
    let total = 0;
    for (const g of GOODS) {
      need[g] = potential[g] / P.productivity;
      if (potential[g] <= 0) continue;
      if (priceOf(g) < base[g] * glut) continue; // glutad → bemanna inte
      wanted.push(g);
      total += need[g];
    }
    const factor = emptyGoods();
    for (const g of GOODS) factor[g] = 1;
    // Glutade sektorer (har kapacitet men är olönsamma) stängs av.
    for (const g of GOODS) if (potential[g] > 0 && !wanted.includes(g)) factor[g] = 0;
    if (total > L) {
      // Knapp arbetskraft: fördela på de lönsamma sektorerna efter pris (högst först).
      const order = [...wanted].sort((a, b) => priceOf(b) - priceOf(a));
      let rem = L;
      for (const g of order) {
        if (need[g] <= 0) continue;
        const give = Math.min(need[g], rem);
        factor[g] = give / need[g];
        rem -= give;
      }
    }
    this.laborFactors.set(city.id, factor);
    // 0.10: arbetskraftsgap = behov (Σ need över lönsamma sektorer) − utbud L. Driver
    // migrationen (positivt gap = obesatta jobb = staden drar folk). Ingen RNG.
    this.laborStats.set(city.id, { L, need: total, gap: total - L });
  }

  /**
   * Produktionsbonus från spelarägda byggnader (0.3). Varje färdig byggnad
   * tillför bonus units/tick av sin vara till stadens lager och betalar ägaren
   * utdelning på den andel av produktionen som faktiskt MÖTER efterfrågan
   * (stadens "försäljningsintäkter"): dividend = share × pris × absorberade units.
   *
   * Absorberad andel = min(efterfrågan, lager) / lager. I en mättad marknad
   * (stort lager relativt efterfrågan) decayar överskottet osålt → utdelningen
   * går mot noll → felinvestering. I en knapp marknad (litet lager, högt pris)
   * absorberas allt → full utdelning. Så no-money-printer faller ut emergent.
   *
   * Ingen RNG konsumeras → determinismen är oberoende av spelarens byggval.
   */
  private applyBuildings(city: CityState): void {
    const { effectPerLevel, foreignFactor, dividendShare } = this.config.investment;
    const native = this.nativeGoods.get(city.id);
    for (const b of this.state.buildings) {
      if (b.cityId !== city.id || b.level <= 0) continue;
      const isNative = native ? native.has(b.good) : false;
      const units = effectPerLevel[b.good] * b.level * (isNative ? 1 : foreignFactor) * this.laborFactorFor(city.id, b.good);
      if (units <= 0) continue;
      city.inventory[b.good] += units;
      const owner = this.trader(b.ownerId);
      if (!owner) continue;
      const demand = city.population * this.perCapita(city.id, b.good);
      const stock = city.inventory[b.good];
      const absorbed = stock > 1e-6 ? (Math.min(demand, stock) / stock) * units : 0;
      const dividend = dividendShare * city.prices[b.good] * absorbed;
      owner.cash += dividend;
      if (dividend > 1e-9) {
        this.dividendsThisTick.push({ cityId: city.id, ownerId: b.ownerId, good: b.good, amount: dividend });
      }
    }
  }

  /** Utdelningar utbetalda under senaste tick() (för UI-feedback; ej del av GameState). */
  getLastDividends(): readonly { cityId: string; ownerId: string; good: Good; amount: number }[] {
    return this.dividendsThisTick;
  }

  /** Framflyttar pågående byggen; en ny nivå träder i kraft när byggtiden når 0. */
  private advanceBuildings(): void {
    for (const b of this.state.buildings) {
      if (b.buildTicksRemaining <= 0) continue;
      b.buildTicksRemaining -= 1;
      if (b.buildTicksRemaining === 0) b.level = b.pendingLevel;
    }
  }

  /**
   * Framflyttar pågående hamnbyggen (0.13). När en hamn blir klar/uppgraderas ändras vilka
   * hex som bär hamn → path-grinden ändras → invalidera path- OCH hamn-hex-cachen så nästa
   * pathFor räknar om med den nya hamnbilden. Deterministiskt (ingen RNG).
   */
  private advancePorts(): void {
    let changed = false;
    for (const p of this.state.ports) {
      if (p.buildTicksRemaining <= 0) continue;
      p.buildTicksRemaining -= 1;
      if (p.buildTicksRemaining === 0) {
        p.level = p.pendingLevel;
        changed = true;
      }
    }
    if (changed) {
      this.pathCache.clear();
      this.portHexCache = null;
    }
  }

  /**
   * Extraktorernas produktion (0.16 §6/§9). Varje färdig extraktor tillför sin
   * area-normaliserade rå-output × arbetskraftsfaktor till stadens lager och betalar
   * ägaren utdelning på den ABSORBERADE andelen (samma no-money-printer som 0.3): en
   * mättad marknad decayar överskottet osålt → utdelning mot noll. Råvaror utan lokal
   * efterfrågan (t.ex. ironOre) ger 0 utdelning — de tjänar via förädling/rutter. Ingen RNG.
   */
  private applyColonyExtractors(city: CityState): void {
    const col = this.config.colony!;
    for (const b of this.state.colonyBuildings) {
      if (b.cityId !== city.id || b.level <= 0) continue;
      const res = EXTRACTOR_RESOURCE[b.kind];
      if (!res) continue;
      const units = this.colonyExtractorOutput(b) * this.laborFactorFor(city.id, res);
      if (units <= 0) continue;
      city.inventory[res] += units;
      const owner = this.trader(b.ownerId);
      if (!owner) continue;
      const demand = city.population * this.perCapita(city.id, res);
      const stock = city.inventory[res];
      const absorbed = stock > 1e-6 ? (Math.min(demand, stock) / stock) * units : 0;
      const dividend = col.dividendShare * city.prices[res] * absorbed;
      owner.cash += dividend;
      if (dividend > 1e-9) {
        this.dividendsThisTick.push({ cityId: city.id, ownerId: b.ownerId, good: res, amount: dividend });
      }
    }
  }

  /**
   * Förädlingsbyggnadernas omvandling (0.16 §6): input→output, marginalgrindat (förädla bara
   * när output är värt mer än insatsen), input-begränsat och arbetskraftsgrindat (kapaciteten
   * × laborFactor). Samma självbegränsning som 0.3-refineriet. Ingen RNG.
   */
  private refineColony(city: CityState): void {
    const col = this.config.colony!;
    for (const b of this.state.colonyBuildings) {
      if (b.cityId !== city.id || b.level <= 0) continue;
      const chain = REFINER_CHAIN[b.kind];
      if (!chain) continue;
      const inputCost = city.prices[chain.input] * col.refinerInputPerOutput;
      if (city.prices[chain.output] <= inputCost) continue; // olönsamt → förädla inte
      const available = city.inventory[chain.input];
      const maxFromInput = Math.floor(available / col.refinerInputPerOutput);
      const cap = this.colonyRefinerCapacity(b) * this.laborFactorFor(city.id, chain.output);
      const output = Math.min(maxFromInput, cap);
      if (output <= 0) continue;
      city.inventory[chain.input] -= output * col.refinerInputPerOutput;
      city.inventory[chain.output] += output;
    }
  }

  /** Framflyttar pågående colony-byggen; en ny nivå träder i kraft när byggtiden når 0. */
  private advanceColonyBuildings(): void {
    for (const b of this.state.colonyBuildings) {
      if (b.buildTicksRemaining <= 0) continue;
      b.buildTicksRemaining -= 1;
      if (b.buildTicksRemaining === 0) b.level = b.pendingLevel;
    }
  }

  private refine(city: CityState, cfg: CityConfig): void {
    for (const r of cfg.refineries) {
      // Marginalvillkor (§4): förädla bara när output är värt mer än insatsen.
      const inputCost = city.prices[r.input] * r.inputPerOutput;
      const outputValue = city.prices[r.output];
      if (outputValue <= inputCost) continue;

      const available = city.inventory[r.input];
      const maxFromInput = Math.floor(available / r.inputPerOutput);
      const output = Math.min(maxFromInput, r.capacityPerTick * this.laborFactorFor(city.id, r.output));
      if (output <= 0) continue;
      city.inventory[r.input] -= output * r.inputPerOutput;
      city.inventory[r.output] += output;
    }
  }

  private consume(city: CityState): void {
    for (const g of GOODS) {
      // Nollställ förra tickens brist innan ny beräkning.
      city.shortage[g] = 0;
      const rate = this.perCapita(city.id, g as Good);
      if (rate === 0) continue;
      const demand = city.population * rate;
      const available = city.inventory[g];
      const consumed = Math.min(available, demand);
      city.inventory[g] = available - consumed;
      // Otäckt efterfrågan = brist (prissignal i M2).
      city.shortage[g] = demand - consumed;
    }
  }

  /**
   * Effektiv konsumtion per invånare för en vara (0.7). Utan dynamics = configens
   * platta värde (klassiskt läge). Med dynamics är efterfrågan tier-beroende:
   * Village kräver bas-pops (spannmål/timmer); Town låser upp öl; City låser upp
   * verktyg. Så tier-lyft ÖKAR efterfrågan (test:demand-scales) och en Village
   * konsumerar inte öl/verktyg (de decayar tills staden växer).
   */
  private perCapita(cityId: string, g: Good): number {
    const base = this.config.consumptionPerCapita[g];
    if (!this.dynamics) return base;
    const tier = this.tierByCity.get(cityId) ?? "village";
    // Tier-låst efterfrågan (0.11 §7): Town låser upp öl/kläde/salt, City låser upp
    // verktyg/stål. Village-stapel (spannmål/timmer/fisk + råvaror med bas 0) alltid.
    if (g === "beer" || g === "cloth" || g === "salt") return tier === "village" ? 0 : base;
    if (g === "tools" || g === "steel") return tier === "city" ? base : 0;
    return base;
  }

  /** Sänka: en andel av lagret försvinner varje tick (spoilage/förslitning). */
  private decay(city: MarketState): void {
    const rate = this.config.decayRate;
    if (rate <= 0) return;
    for (const g of GOODS) {
      city.inventory[g] *= 1 - rate;
    }
  }

  /**
   * Prisuppdatering (§4):
   *   targetPrice = basePrice * clamp(desiredStock / currentStock, floor, ceil)
   *   price += (targetPrice - price) * convergenceRate
   * Lågt lager → hög kvot → högt pris (brist driver priset uppåt).
   */
  private updatePrices(city: MarketState): void {
    const { basePrices, convergenceRate, priceFloorFactor, priceCeilFactor } = this.config;
    const desired = this.desiredStock.get(city.id)!;
    for (const g of GOODS) {
      const base = basePrices[g];
      const stock = city.inventory[g];
      // Undvik division med noll: tomt lager → maximal knapphet.
      const ratio = stock > 1e-6 ? desired[g] / stock : priceCeilFactor;
      const clamped = Math.min(priceCeilFactor, Math.max(priceFloorFactor, ratio));
      const targetPrice = base * clamped;
      city.prices[g] += (targetPrice - city.prices[g]) * convergenceRate;
    }
  }

  // ── 0.7 "Tempot & Tiers" — dynamik (endast aktiv när `dynamics` är sant) ──────

  /** Bokför handelssaldo för INNEVARANDE tick (export +, import −). No-op utan dynamics. */
  private addTrade(cityId: string, value: number): void {
    if (!this.dynamics) return;
    this.netTradeThisTick.set(cityId, (this.netTradeThisTick.get(cityId) ?? 0) + value);
  }

  /**
   * Räknar om önskad lagernivå per marknad utifrån AKTUELL befolkning + tier (0.7).
   * Efterfrågan är dynamisk: pop växer och tier-lyft låser upp öl/verktyg → desiredStock
   * (och därmed priserna) följer med. I 1:1-läget backar en marknad en stad.
   */
  private recomputeDesiredStock(): void {
    for (const d of this.desiredStock.values()) for (const g of GOODS) d[g] = 0;
    const bf = this.config.bufferFactor;
    for (const c of this.state.cities) {
      const d = this.desiredStock.get(c.marketId);
      if (!d) continue;
      for (const g of GOODS) d[g] += c.population * this.perCapita(c.id, g) * bf;
    }
  }

  /**
   * Tvåmotorsmodellen + tier-lyft (0.7 §10 & §13). Körs sist i tick():
   *   1. Bokför tickens överskotts-bit i det rullande fönstret + EMA-saldo.
   *   2. Motor 1 (naturlig): försörjning mött → långsam procentuell tillväxt (tak/tier).
   *   3. Motor 2 (migration): folk FLYTTAR från icke-överskottsstäder till hubbar med
   *      överskott (bevarande, trögt, golv → ingen kollaps).
   *   4. Tier-lyft: pop-tröskel OCH ihållande överskott OCH tier-varan tillgänglig.
   */
  private updateGrowthAndTiers(): void {
    const G = this.config.growth!;
    const T = this.config.tiers!;

    // 1. Rullande överskottsfönster + utjämnat saldo (migrationsriktning).
    //    Överskotts-BITEN läses av det UTJÄMNADE saldot, inte tickens råa värde:
    //    handel är stötvis (kredit vid avfärd, tystnad under transit), så det råa
    //    saldot är 0 de flesta tickar. EMA:t håller en aktivt exporterande stad
    //    positiv mellan leveranser → "ihållande handelsöverskott" blir mätbart.
    for (const c of this.state.cities) {
      const bal = this.netTradeThisTick.get(c.id) ?? 0;
      const prev = this.smoothedBalance.get(c.id) ?? 0;
      const smoothed = prev * (1 - G.migrationSmoothing) + bal * G.migrationSmoothing;
      this.smoothedBalance.set(c.id, smoothed);
      // 0.10: EMA av arbetskraftsgapet (need − L) — migrationsriktningen. Jobb är
      // ihållande (inte stötvisa som handel), men EMA:t ger tröghet + determinism.
      const gap = this.laborStats.get(c.id)?.gap ?? 0;
      const prevGap = this.smoothedGap.get(c.id) ?? 0;
      this.smoothedGap.set(c.id, prevGap * (1 - G.migrationSmoothing) + gap * G.migrationSmoothing);
      const win = this.tradeWindow.get(c.id)!;
      const bit = smoothed > G.surplusThreshold ? 1 : 0;
      win.push(bit);
      let sum = (this.tradeWindowSum.get(c.id) ?? 0) + bit;
      while (win.length > T.surplusWindow) sum -= win.shift()!;
      this.tradeWindowSum.set(c.id, sum);
    }

    // 0.10: migrationsriktningen följer ARBETSKRAFTSGAPET (obesatta jobb DRAR folk) när
    // labor-modellen är på; annars faller vi tillbaka på handelssaldot (0.7-läge exakt).
    // En hub med bruk/byggnader/stor pool-genomströmning har högt need → positivt gap →
    // växer; en timmerrik sub mättar sitt lilla behov och börjar donera. Detta löser
    // inversionen där navet blödde folk till sitt eget omland (0.8/0.9-speltest).
    const migSignal = (c: CityState): number =>
      this.labor ? (this.smoothedGap.get(c.id) ?? 0) : (this.smoothedBalance.get(c.id) ?? 0);

    // 2. Naturlig tillväxt: bara städer vars försörjning är mött (låg brist), upp till
    //    tier-taket. (Village har lägre tak än Town/City → progression öppnar tillväxt.)
    for (const c of this.state.cities) {
      const cap = T.maxPopByTier[this.tierByCity.get(c.id) ?? "village"];
      if (c.population >= cap) continue;
      // 0.10 Motor 1-broms: en fullt bemannad stad (negativt gap = arbetslöshet) växer
      // inte "gratis" in i arbetslöshet — bara medan det finns obesatta jobb (gap ≥ 0)
      // eller pop är under baströskeln (bootstrap). Utan labor: 0.7-beteende exakt.
      if (this.labor && c.population >= G.naturalGrowthFloor && (this.smoothedGap.get(c.id) ?? 0) < 0) continue;
      let demandSum = 0;
      let shortageSum = 0;
      for (const g of GOODS) {
        demandSum += c.population * this.perCapita(c.id, g);
        shortageSum += c.shortage[g];
      }
      const met = demandSum <= 1e-9 || shortageSum <= demandSum * G.shortageTolerance;
      if (met) c.population = Math.min(cap, c.population * (1 + G.naturalRate));
    }

    // 3. Migration (bevarande): summan av utflytt från städer med negativt gap (icke-
    //    attraktiva) fördelas på städer med positivt gap i proportion till gapet. Trögt +
    //    minPopulation-golv → grannbyar tappar folk men kollapsar aldrig (§13).
    const surplus = this.state.cities.filter((c) => migSignal(c) > G.surplusThreshold);
    const totalPull = surplus.reduce((s, c) => s + migSignal(c), 0);
    if (surplus.length > 0 && totalPull > 0) {
      const surplusIds = new Set(surplus.map((c) => c.id));
      let pool = 0;
      for (const c of this.state.cities) {
        if (surplusIds.has(c.id) || c.population <= G.minPopulation) continue;
        const out = Math.min(c.population - G.minPopulation, c.population * G.migrationRate);
        c.population -= out;
        pool += out;
      }
      for (const c of surplus) {
        const cap = T.maxPopByTier[this.tierByCity.get(c.id) ?? "village"];
        const share = migSignal(c) / totalPull;
        c.population = Math.min(cap, c.population + pool * share);
      }
    }

    // 4. Tier-lyft: BÅDE befolkning OCH ihållande överskott OCH tier-varan tillgänglig
    //    (fattig storby utan öl = fet Village — kärnregeln).
    for (const c of this.state.cities) {
      const tier = this.tierByCity.get(c.id) ?? "village";
      const next: CityTier | null = tier === "village" ? "town" : tier === "town" ? "city" : null;
      if (!next) continue;
      const popNeeded = next === "town" ? T.townPopThreshold : T.cityPopThreshold;
      const surplusTicks = this.tradeWindowSum.get(c.id) ?? 0;
      if (
        c.population >= popNeeded &&
        surplusTicks >= T.surplusRequired &&
        this.tierGoodStockForTier(c, next) > T.tierGoodMinStock
      ) {
        this.tierByCity.set(c.id, next);
        this.tierUpsThisTick.push({ cityId: c.id, name: c.name, tier: next });
      }
    }
  }

  /**
   * Sysselsättning för UI (0.10, dynamics+labor). Arbetskraft L, arbetskraftsbehov (need)
   * och det UTJÄMNADE gapet (need − L, samma signal som migrationen använder). > 0 = staden
   * söker folk, ≈ 0 = full sysselsättning, < 0 = överbefolkad (folk söker sig bort).
   */
  private employmentFor(c: CityState): CityState["employment"] {
    const s = this.laborStats.get(c.id);
    return { labor: s?.L ?? 0, need: s?.need ?? 0, gap: this.smoothedGap.get(c.id) ?? 0 };
  }

  /** Framsteg mot nästa tier för UI/dev (0.7). Returnerar undefined utan dynamics. */
  private tierProgressFor(c: CityState): CityState["tierProgress"] {    const T = this.config.tiers!;
    const tier = this.tierByCity.get(c.id) ?? "village";
    const next: CityTier | null = tier === "village" ? "town" : tier === "town" ? "city" : null;
    if (!next) {
      return { nextTier: null, population: c.population, populationNeeded: 0, surplusTicks: 0, surplusNeeded: 0, tierGoodAvailable: true };
    }
    const tierGood = next; // tier-varugrupp (Town: öl/kläde/salt, City: verktyg/stål)
    return {
      nextTier: next,
      population: c.population,
      populationNeeded: next === "town" ? T.townPopThreshold : T.cityPopThreshold,
      surplusTicks: this.tradeWindowSum.get(c.id) ?? 0,
      surplusNeeded: T.surplusRequired,
      tierGoodAvailable: this.tierGoodStockForTier(c, tierGood) > T.tierGoodMinStock,
    };
  }

  /**
   * Tier-varans tillgänglighet för tier-lyft (0.7/0.8). Tier-lyft är en MARKNADS-fråga
   * ("kan staden köpa varan?"), så en submarknad läser hubbens POOL — inte sin egen
   * buffert (en Village exporterar sin öl och skulle annars aldrig kunna bli Town).
   * En hub läser sitt eget lager (= poolen). "Fattig storby utan öl = fet Village."
   */
  private tierGoodStock(c: CityState, good: Good): number {
    if (c.role === "sub") {
      const pool = this.market(c.marketId);
      if (pool) return pool.inventory[good];
    }
    return c.inventory[good];
  }

  /** Bästa tillgängliga tier-vara för ett lyft (0.11 §7): Town = öl/kläde/salt,
   * City = verktyg/stål. Staden behöver EN av gruppens varor i lager för att lyftas. */
  private tierGoodStockForTier(c: CityState, tier: CityTier): number {
    const goods: Good[] = tier === "town" ? ["beer", "cloth", "salt"] : ["tools", "steel"];
    let best = 0;
    for (const g of goods) best = Math.max(best, this.tierGoodStock(c, g));
    return best;
  }

  /** Tier-lyft under senaste tick() (för UI-toast/logg; ej del av GameState). */
  getLastTierUps(): readonly { cityId: string; name: string; tier: CityTier }[] {
    return this.tierUpsThisTick;
  }
}

/** Bekvämlighetsfabrik. */
export function createEngine(config: SimConfig, mapOverride?: GameMap | null): Engine {
  return new Engine(config, mapOverride);
}
