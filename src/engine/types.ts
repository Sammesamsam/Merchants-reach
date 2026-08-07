/**
 * Kärntyper för simuleringskärnan.
 * Ren data — inga DOM-beroenden, inga metoder som muterar globalt tillstånd.
 */
import type { MapGenParams, MapSizing, Resource, Terrain } from "./map";
import type { SeaShapeConstraints } from "./map";

/**
 * Varorna i prototypen (0.11 "Resurserna"): 4 grund + 7 nya. Råvaror och förädlat.
 * De fyra första behåller sin ordning (determinism: classic/GreedyBot-vakten). Nya
 * varor är INERTA i classic-läget (0 konsumtion/produktion) — de aktiveras bara i
 * kartläget (createMapConfig).
 *   Råvaror:   grain, timber, fish, stone, ironOre, wool, salt
 *   Förädlat:   beer (grain), cloth (wool), steel (ironOre+timber), tools (steel)
 */
export const GOODS = ["grain", "timber", "beer", "tools", "fish", "stone", "ironOre", "wool", "salt", "cloth", "steel"] as const;
export type Good = (typeof GOODS)[number];

/**
 * Roll i marknadshierarkin (0.8 "Submarknader").
 *   - `hub`: huvudmarknad — äger en `MarketState` (pool, priser, brist). Enda prisnoderna.
 *   - `sub`: submarknad — pekar på sin hub via marketId. Ingen prisnod, ingen plånbok;
 *     har i stället en LOKAL buffert och skickar över-/underskott till/från hubbens pool.
 * Utelämnad = hub (bakåtkompat: classic/0.7 är rena 1:1-hubbar).
 */
export const CITY_ROLES = ["hub", "sub"] as const;
export type CityRole = (typeof CITY_ROLES)[number];

/** En mängd per vara. Alla varor är alltid representerade (0 om tom). */
export type GoodMap = Record<Good, number>;

/**
 * Stadstier (0.7 "Tempot & Tiers"). Progression Village → Town → City driver
 * tvåmotorsmodellen: högre tier låser upp fler pop-krav (öl/verktyg), större
 * befolkningstak och en mild produktionsbonus. Megalopolis ligger utanför scope.
 */
export const CITY_TIERS = ["village", "town", "city"] as const;
export type CityTier = (typeof CITY_TIERS)[number];

/**
 * Byggnadstyper i colony-läge (0.16 "Kolonierna"). En stad föds tom; spelaren placerar
 * TYPADE byggnader. Byggnadstyp ⇒ fast mål-resurs/-förädling (ej valbar parameter):
 * fem EXTRAKTORER (råvara ur noder i omlandet) + tre FÖRÄDLINGar (input→output). Bara
 * aktiva bakom colony-gaten (createMapConfig(seed, { colony:true })).
 */
export const BUILDING_KINDS = [
  "woodCutter", // → timber
  "ironMiner", //  → ironOre
  "quarry", //     → stone
  "farm", //       → grain
  "fishery", //    → fish
  "brewery", //    grain   → beer
  "smelter", //    ironOre → steel
  "workshop", //   steel   → tools
] as const;
export type BuildingKind = (typeof BUILDING_KINDS)[number];

/** Extraktor-kind → råvaran den utvinner ur matchande noder. Icke-extraktorer saknas. */
export const EXTRACTOR_RESOURCE: Partial<Record<BuildingKind, Resource>> = {
  woodCutter: "timber",
  ironMiner: "ironOre",
  quarry: "stone",
  farm: "grain",
  fishery: "fish",
};

/** Förädlings-kind → {input, output}. Icke-förädlingar saknas. */
export const REFINER_CHAIN: Partial<Record<BuildingKind, { input: Good; output: Good }>> = {
  brewery: { input: "grain", output: "beer" },
  smelter: { input: "ironOre", output: "steel" },
  workshop: { input: "steel", output: "tools" },
};

/** Förädlingssteg: omvandlar input→output i en stad med kapacitet. */
export interface RefineryConfig {
  input: Good;
  output: Good;
  /** Antal input-enheter som krävs per output-enhet. */
  inputPerOutput: number;
  /** Max antal output-enheter som kan produceras per tick. */
  capacityPerTick: number;
}

/** Statisk konfiguration för en stad. */
export interface CityConfig {
  id: string;
  name: string;
  population: number;
  /** Basproduktion per tick, per vara. */
  production: Partial<GoodMap>;
  /** Förädlingskedjor som staden kör autonomt. */
  refineries: RefineryConfig[];
  /** Startlager. */
  startInventory: Partial<GoodMap>;
  /** Position på kartan (0.4). Utelämnad i kartlöst "classic mode". */
  pos?: { x: number; y: number };
  /**
   * Marknad staden prissätter mot (§8 v0.2: separera marknad från stad).
   * Utelämnad = staden är en egen huvudmarknad (marketId = stadens id, 1:1).
   * Flera städer med samma marketId delar en marknad (submarknad = logistik).
   */
  marketId?: string;
  /**
   * Vikt när staden bidrar till en delad marknad (submarknad = 0.5, huvudmarknad = 1).
   * Reserverad för framtida submarknader; i 1:1-läget (default 1) är den vilande.
   */
  submarketWeight?: number;
  /**
   * Roll i marknadshierarkin (0.8). Utelämnad = hub (egen marknad, 1:1). role='sub'
   * kräver ett marketId som pekar på en hub-stad; staden får då en lokal buffert i
   * stället för en egen prisnod.
   */
  role?: CityRole;
  /**
   * Starttier (0.7). Utelämnad = village. Låter scenarier/tester seeda en stad på
   * en högre tier (och är förberett för framtida förplacerade städer med progression).
   */
  tier?: CityTier;
}

/** Global simuleringskonfiguration. */
export interface SimConfig {
  seed: number;
  cities: CityConfig[];
  /** Konsumtion per invånare per tick, per vara. */
  consumptionPerCapita: GoodMap;
  /**
   * Amplitud för seedad brus på produktion (0 = av).
   * Produktion multipliceras med (1 + (rng-0.5) * 2 * amplitude).
   */
  productionNoise: number;
  /** Baspris per vara (referenspunkt för targetPrice). */
  basePrices: GoodMap;
  /**
   * Trögrörlighet: price += (targetPrice - price) * convergenceRate per tick.
   * Huvudbalansknappen (§4). Startvärde 0.05.
   */
  convergenceRate: number;
  /** desiredStock = population × consumptionPerCapita × bufferFactor. */
  bufferFactor: number;
  /**
   * Andel av lagret som försvinner per tick (spoilage/förslitning).
   * Sänkan som håller lagren begränsade i en handelslös simulering (§6: "läckage/sänkor").
   */
  decayRate: number;
  /** Prisgolv som andel av baspris (§4: 0.25). */
  priceFloorFactor: number;
  /** Pristak som andel av baspris (§4: 4). */
  priceCeilFactor: number;
  /** Fraktvillkor för transport mellan städer. */
  freight: FreightConfig;
  /**
   * Marknadspåverkan vid handel (§5): stora order trycker priset mot en.
   * Köp av andel a av lagret betalar pris × (1 + coeff × a); sälj får (1 - coeff × a).
   */
  marketImpactCoeff: number;
  /** Säsongscykel på produktion (valfri; amplitude 0 = av). */
  seasonality?: SeasonalityConfig;
  /** Marknadsparametrar för autonoma handelsrutter (M4.5). */
  routing: RoutingConfig;
  /** Parametrar för produktionsinvesteringar (0.3). */
  investment: InvestmentConfig;
  /** Handlare (spelare/botar). Tom i städsimuleringar (M2/M3). */
  traders: TraderConfig[];
  /** Kartgenerering (0.4). Utelämnad = kartlöst "classic mode" (bakåtkompat). */
  map?: MapGenParams;
  /**
   * Kartupplösning (0.15 "Landskapet"): hur många gånger hexens kantlängd delas. `k=1`
   * (utelämnad) = "exakt som idag" (bit-identiska kartor). `k>1` ger ~k² fler celler per
   * ytenhet → ett landskap i st.f. ett bräde. Ekonomin är OFÖRÄNDRAD: radier/ytor/per-
   * steg-kostnader skalas (× k / × k² / ÷ k) så samma verkliga sträcka och samma omlands-
   * värde faller ut. Sätts bara av den spelbara kartan + invariant-testerna (heltal ≥ 1).
   */
  mapResolution?: number;
  /** Storleksformel + garanterade startlägen (0.6). Utelämnad = fast kartstorlek. */
  mapSizing?: MapSizing;
  /**
   * Grafmått-villkor för SE-Asien-arketypen (0.12 "Sundet"). Krävs när map.archetype
   * = "seAsia" (annars ignorerad): generatorn regenererar tills sund/kust/massor klaras.
   */
  seaShape?: SeaShapeConstraints;
  /** Regler för stadsgrundande (0.4). Krävs för foundCity-action. */
  founding?: FoundingConfig;
  /**
   * Testläge (0.7): TRUE fryser 0.7-dynamiken (stadstiers, befolkningstillväxt,
   * migration, skalande stadskostnad) så gamla botsviter/regressioner behåller
   * exakt sina siffror utan att skrivas om. FALSE/utelämnad + growth/tiers satta =
   * 0.7-dynamiken aktiv. Kartlöst classic-läge saknar growth/tiers helt (orört).
   */
  testMode?: boolean;
  /** Befolkningstillväxt — tvåmotorsmodellen (0.7 §10). Utelämnad = statisk pop. */
  growth?: GrowthConfig;
  /** Stadstiers (0.7). Utelämnad = ingen tier-progression. */
  tiers?: TierConfig;
  /**
   * Marknadshierarki (0.8 "Submarknader"). Aktiv endast tillsammans med 0.7-dynamiken
   * (growth+tiers OCH inte testMode). Utelämnad = rena 1:1-hubbar (classic/0.7
   * oförändrat). Styr buffertstorlek, de två inkomstkanalerna och charter-kostnaden.
   */
  submarket?: SubmarketConfig;

  /**
   * Arbetskraftsmodell (0.9). Aktiv endast med 0.7-dynamiken (samma gate). Utelämnad
   * = befolkningsoberoende produktion (classic/0.7/0.8 oförändrat).
   */
  labor?: LaborConfig;

  /**
   * Hamnar (0.13). Krävs när freight.portsRequired är på (annars ignorerad): byggkostnad,
   * byggtid, kapacitetstak och tier-gate per hamnstorlek. Utelämnad = inga hamnar.
   */
  ports?: PortConfig;

  /**
   * Kolonier (0.16 "Kolonierna"). Aktiv endast tillsammans med 0.7-dynamiken (samma gate
   * som tiers/labor). Slår om `foundCity` till en BYGGNADSDRIVEN modell: staden föds tom
   * (bara basmat), produktionen härleds varje tick ur placerade, typade byggnader (§6/§9).
   * Utelämnad = auto-omlandsmodellen (0.4–0.15 oförändrat, gate-inert).
   */
  colony?: ColonyConfig;
}

/**
 * Kolonimodell (0.16 "Kolonierna"). Städer blir BYGGDA strukturer: extraktorer skördar
 * råvara ur noder i omlandet, förädling omvandlar den, mjuk arbetskraftsgrind (0.9) håller
 * output ändligt, matimport (0.8-marknad) binder ihop kolonierna. Grov balans, runda tal —
 * kalibrerade vid `k=1` (deterministiskt), spelade vid `k=3`. Radier är distansmått (× k);
 * extraktionen är area-normaliserad (÷ skiv-cellkvot) så en åder ger samma total över `k`.
 */
export interface ColonyConfig {
  /** Gratis basmat (units/tick) en grundad koloni får (grace §8) så den inte svälter direkt. */
  baseFood: number;
  /** Varan basmaten ges i (grain). */
  baseFoodGood: Good;
  /** Stadens byggbara radie (hexringar) per tier — × k. Byggnader placeras inom denna. */
  buildableRadiusByTier: Record<CityTier, number>;
  /** Bas-extraktionsradie ρ0 (hexringar) — × k. Radien växer med nivå via radiusFactorByLevel. */
  extractionRadius: number;
  /** Radie-multiplikator per nivå (sekundär uppgraderingsspak). Index = nivå − 1. */
  radiusFactorByLevel: readonly number[];
  /** Rate-multiplikator per nivå (primär uppgraderingsspak: mer per täckt nod-hex). Index = nivå − 1. */
  rateFactorByLevel: readonly number[];
  /** Byggkostnad för en EXTRAKTOR per storlek (bygg + uppgradering). Index = nivå − 1. */
  extractorCosts: readonly [number, number, number];
  /** Byggkostnad för en FÖRÄDLING per storlek. Index = nivå − 1. */
  refinerCosts: readonly [number, number, number];
  /** Byggtid (tickar) innan en ny/uppgraderad nivå träder i kraft (åtagande, ej reflex). */
  buildTime: number;
  /** Förädling: antal input-enheter per output-enhet. */
  refinerInputPerOutput: number;
  /** Förädling: output-kapacitet/tick per nivå. Index = nivå − 1. */
  refinerCapacityByLevel: readonly [number, number, number];
  /** Andel av absorberad extraktion som betalas ägaren (återbrukar 0.3:s utdelningsmodell). */
  dividendShare: number;
}

/**
 * Arbetskraftsmodell (0.9 "Sysselsättningen"). Aktiv endast tillsammans med
 * 0.7-dynamiken (samma gate som tiers/submarket). Produktionen tak-styrs av
 * befolkningen: arbetskraft = befolkning × participation, produktionskapacitet =
 * arbetskraft × productivity units/tick, fördelad på sektorer efter marknadspris.
 * Utelämnad = befolkningsoberoende produktion (classic/0.7/0.8 oförändrat).
 */
export interface LaborConfig {
  /** Enheter per arbetare och tick en sektor kan producera vid full bemanning. */
  productivity: number;
  /** Andel av befolkningen som ingår i arbetskraften (resten barn/gamla/tjänster). */
  participation: number;
  /**
   * Lönsamhetsgrind: en sektor bemannas bara medan dess marknadspris är minst
   * glutFloor × baspris. När en vara överproduceras och priset kollapsar (glut)
   * lämnar arbetarna sektorn → lagret slutar växa. Bör ligga över priskatalogens
   * priceFloorFactor så grinden slår till före prisgolvet.
   */
  glutFloor: number;
}

/**
 * Marknadshierarki (0.8 §8). Submarknader håller en lokal buffert (N ticks konsumtion);
 * överskott/underskott flödar till/från hubbens pool med restidsfördröjning. Två
 * inkomstkanaler: exportutdelning (per stad, på utjämnat handelssaldo) + courtage (per
 * hub, på omfördelat poolvärde). Grov balans, runda tal — ingen tuning-jakt.
 */
export interface SubmarketConfig {
  /** Buffertstorlek per submarknad = N ticks lokal konsumtion (målnivå). */
  bufferTicks: number;
  /** Kanal 1: andel av positivt utjämnat handelssaldo som betalas ägaren per tick. */
  exportDividendShare: number;
  /** Kanal 2: andel av omfördelat poolvärde som hubbens ägare får som courtage per tick. */
  brokerageShare: number;
  /** Kostnad för att chartra en ny huvudmarknad (fast). */
  charterCost: number;
}

/**
 * Tvåmotorsmodell för befolkning (0.7 §10 & §13).
 *   Motor 1 (naturlig): försörjningskrav mötta → långsam procentuell tillväxt.
 *   Motor 2 (migration): handelsöverskott → extra tillväxt OCH motsvarande utflytt
 *   från städer utan överskott. Migration FLYTTAR folk (bevarande), skapar dem inte.
 */
export interface GrowthConfig {
  /** Naturlig tillväxt/tick när försörjningen är mött (t.ex. 0.0008). */
  naturalRate: number;
  /** Andel av befolkningen som migrerar per tick från icke-överskottsstäder (trögt). */
  migrationRate: number;
  /** EMA-vikt för utjämnat handelssaldo (migrationsriktning ska inte flimra). */
  migrationSmoothing: number;
  /** Nettohandel > detta räknas som överskott (t.ex. 0). */
  surplusThreshold: number;
  /** Andel av efterfrågan som får vara otäckt och ändå räknas som "försörjd". */
  shortageTolerance: number;
  /** Befolkningsgolv: migration tömmer aldrig en stad under detta (ingen kollaps, §13). */
  minPopulation: number;
  /**
   * 0.10 Motor 1-broms: över detta pop-golv växer en stad naturligt bara medan den har
   * obesatta jobb (utjämnat arbetskraftsgap ≥ 0). Under golvet växer den ändå (bootstrap).
   * Ignoreras utan labor-modell (0.7-beteende). Skiljt från minPopulation (migrationsgolvet).
   */
  naturalGrowthFloor: number;
}

/**
 * Stadstiers (0.7). Tier-lyft kräver BÅDE befolkningströskel OCH ihållande
 * handelsöverskott (rullande fönster) OCH att tier-varan finns tillgänglig på
 * marknaden. "Fattig storby = fet Village" — kärnregeln. Högre tier låser upp
 * pop-krav (öl på Town, verktyg på City), större pop-tak och en mild prodbonus.
 */
export interface TierConfig {
  /** Befolkningströskel för Town resp. City. */
  townPopThreshold: number;
  cityPopThreshold: number;
  /** Rullande fönster (tickar) för handelsöverskottsvillkoret. */
  surplusWindow: number;
  /** Antal överskotts-tickar inom fönstret som krävs (t.ex. 200 av 300). */
  surplusRequired: number;
  /** Tier-varan (öl för Town, verktyg för City) måste finnas i lager > detta. */
  tierGoodMinStock: number;
  /** Befolkningstak per tier (tillväxt bromsar vid taket). */
  maxPopByTier: Record<CityTier, number>;
  /** Mild produktionsbonus (multiplikator) per tier. */
  productionBonusByTier: Record<CityTier, number>;
}

/** Regler för fri stadsplacering på kartan (0.4 "Grundaren"). */
export interface FoundingConfig {
  /** Fast kostnad för att grunda en stad (dras från grundarens kassa). */
  cost: number;
  /**
   * Skalfaktor på kostnaden per redan ägd stad (0.7 "Tempo"): den n:te staden
   * kostar cost × factor^(antal egna städer). Utelämnad/1 = platt kostnad (0.4/0.5).
   * Aktiv endast när simuleringen inte är i testMode (0.7-dynamiken på).
   */
  costScaleFactor?: number;
  /** Max avstånd (tiles) från en EGEN existerande stad. Första staden fri. */
  rangeRadius: number;
  /** Ensamrätts-radie (tiles): ingen ny stad närmare NÅGON existerande stad. */
  exclusionRadius: number;
  /**
   * Startskydd (0.5 "Rivalen"): ensamrätts-radie kring varje spelares FÖRSTA stad.
   * Ska vara > exclusionRadius → en aggressiv grannstart är möjlig men en sabotage-
   * nära start intill någons huvudstad är omöjlig (designdoc §12). Utelämnad =
   * faller tillbaka på exclusionRadius (enspelarläge/bakåtkompat, 0.4).
   */
  startExclusionRadius?: number;
  /** Skörderadie (tiles): resursnoder inom denna radie bildar produktionsprofilen. */
  harvestRadius: number;
  /** Fast startbefolkning för grundade städer (ingen tillväxt i 0.4). */
  startPopulation: number;
  /** Startlager för grundade städer. */
  startInventory: Partial<GoodMap>;
  /** Kapacitet per tick för den automatiska grain→beer-förädlingen i varje stad. */
  refineryCapacity: number;
}

/** Fraktvillkor: fast avgift + per enhet + restid (kapitalbindning). */
export interface FreightConfig {
  /** Fast avgift per resa, oavsett last. */
  fixedFee: number;
  /** Avgift per lastenhet per resa. */
  perUnitFee: number;
  /** Antal tickar en resa tar (last är bunden under tiden). */
  travelTime: number;
  /**
   * Vattenrabatt (0.6 "Kartan", H4): multiplikator på perUnitFee OCH travelTime för
   * leder där BÅDA ändstäderna har vattentillgång (kust/flod). ~0.5 = halva
   * landkostnaden → kustlägen och flodmynningar blir mätbart bättre lägen. Utelämnad
   * (eller 1) = ingen rabatt (kartlöst classic-läge/bakåtkompat).
   */
  waterFactor?: number;
  /**
   * 0.12 "Sundet": distansberoende frakt. När TRUE beräknas kostnad och restid PER
   * STEG längs den billigaste vägen över hexar (pathfinding), i st.f. den platta
   * avgiften + waterFactor-booleanen. Kostnad = fixedFee + (Σ terrainStepCost) × q;
   * restid = round(Σ terrainStepTime). "Vatten är billigt" faller då ut ur att
   * vattensteg har lägre stegkostnad — inte ur en flagga. Gatad: bara
   * createMapConfig(seed, { distance:true }) sätter den (kräver terrainStepCost/-Time
   * OCH en karta med positioner). Utelämnad = gammal platt frakt + waterFactor.
   */
  distanceMode?: boolean;
  /** Per-steg-kostnad (per lastenhet) för att TRÄDA IN i en hex av given terräng. Vatten billigast. */
  terrainStepCost?: Record<Terrain, number>;
  /** Per-steg-restid (tickar) för att TRÄDA IN i en hex av given terräng. Vatten snabbast. */
  terrainStepTime?: Record<Terrain, number>;
  /**
   * 0.13 "Hamnar": grinda sjötraverseringen bakom hamnar. När TRUE får pathfindern göra
   * en övergång mellan VATTEN och LAND endast på en hex som bär en hamn (level≥1) — all
   * havshandel måste alltså lägga ut / gå i land i en hamn (Samuels beslut). Vatten↔vatten
   * (segla) och land↔land (gå) är fria. Utan hamn i båda ändar av en sjöled tvingas
   * landväg (dyrare, aldrig blockerad); en ö utan hamn saknar giltig väg → isolerad.
   * Gatad: bara createMapConfig(seed, { ports:true }) sätter den (kräver distanceMode +
   * config.ports). Utelämnad = 0.12:s abstrakta sjötraversering (0.12-tester orörda).
   */
  portsRequired?: boolean;
}

/**
 * Marknadsparametrar för autonoma handelsrutter (M4.5, prototyp 0.2).
 * Rutter aktiveras av spelaren/boten och körs sedan av autonoma handlare som
 * återanvänder befintlig frakt/marknadspåverkan — ingen ny transportkod.
 */
export interface RoutingConfig {
  /** Engångsavgift för att aktivera en rutt (infrastruktur/etablering). */
  activationFee: number;
  /** Max antal enheter per autonom leverans. */
  deliveryVolume: number;
  /** Max andel av källstadens lager som en enskild leverans får ta. */
  sourceStockFraction: number;
  /**
   * Minsta förväntade netto (efter frakt + egen påverkan) för att en autonom
   * leverans ska skickas. Tröskeln + frakten lämnar en KVARVARANDE spread som
   * inte pressas till noll — självregleringen i mätbar form (test:convergence).
   */
  marginThreshold: number;
  /**
   * Global kapacitetsgräns: max antal samtidiga leveranser i transit över ALLA
   * rutter. Knapp kapacitet gör prioritering meningsfull (spelaringripande, M4.5b).
   */
  globalMaxConcurrent: number;
}

/**
 * Parametrar för produktionsinvesteringar (prototyp 0.3 "Investeraren").
 * Spelaren finansierar byggnader som ökar en stads produktion av en vara och får
 * löpande utdelning på det producerade värdet. Knappheten ligger i KAPITAL:
 * kostnadskurvan är brant och kassan räcker inte till allt på en gång.
 */
export interface InvestmentConfig {
  /** Kostnad per vara och nivå (1 → 2 → 3). Brant kurva = kapital är själva valet. */
  costs: Record<Good, readonly [number, number, number]>;
  /** Byggtid i tickar innan en ny/uppgraderad nivå träder i kraft (åtagande, ej reflex). */
  buildTime: number;
  /** Produktionsbonus per nivå och vara (units/tick) i en stad med native bas. */
  effectPerLevel: GoodMap;
  /** Multiplikator för städer utan native produktion av varan (geografi betyder något). */
  foreignFactor: number;
  /** Andel av byggnadens producerade värde som betalas som utdelning till ägaren. */
  dividendShare: number;
}

/**
 * Hamnar (0.13 "Hamnar"). En hamn är ägd infrastruktur i tre storlekar — wharf (kaj) →
 * dock (hamn) → port (storhamn), level 1→2→3 — som låser upp sjötraversering (återanvänder
 * bygg-/ägarmönstret från 0.3, ingen ny ägarprimitiv). Storleken kapar sjö-throughput
 * (laststorlek/leverans, min över ändpunkterna) — en liten kaj stryper även ett perfekt
 * sund. Grov balans, runda tal (fylls i TUNING efter första körningen).
 */
export interface PortConfig {
  /** Byggkostnad per storlek (index 0=wharf, 1=dock, 2=port). Uppgradering betalar målnivåns pris. */
  costs: readonly [number, number, number];
  /** Byggtid (tickar) innan en ny/uppgraderad hamnstorlek träder i kraft. */
  buildTime: number;
  /** Sjö-laststorlek per leverans som varje storlek tillåter (kapacitetstak). Land = routing.deliveryVolume. */
  capacityByLevel: readonly [number, number, number];
  /** Lägsta stadstier som krävs per storlek: wharf fri (village), dock/port kräver Town+. */
  minTierByLevel: readonly [CityTier, CityTier, CityTier];
}

/**
 * Säsongscykel för produktion (§ prototyp: skapar det andra skill-trappsteget).
 * Produktion multipliceras med (1 + amplitude × sin(2π·tick/period + phase[vara])).
 * Olika varor har olika fas → spreadar öppnas och stängs cykliskt över tid.
 * Med restid > 0 straffas naiv nu-pris-handel nära vändpunkter; en handlare som
 * räknar på priset VID FRAMKOMST (känner säsongen — publik) vinner. amplitude 0 = av.
 */
export interface SeasonalityConfig {
  amplitude: number;
  period: number;
  phase: GoodMap;
}

/** Statisk konfiguration för en handlare. */
export interface TraderConfig {
  id: string;
  startCash: number;
  startCity: string;
}

/**
 * Marknad: bär prissättnings-tillståndet (lager, priser, brist) som tidigare låg
 * direkt på staden (§8 v0.2 — separera marknad från stad). En stad pekar på sin
 * marknad via marketId. I 1:1-läget backar varje marknad exakt en stad; framtida
 * submarknader kan dela en huvudmarknads marknad (logistik utan egen prisnod).
 */
export interface MarketState {
  id: string;
  /** Lagret som prissättningen ser (delas av alla städer på marknaden). */
  inventory: GoodMap;
  /** Aktuellt pris per vara (rör sig trögt mot targetPrice). */
  prices: GoodMap;
  /**
   * Otäckt efterfrågan under senaste tick (per vara).
   * 0 = allt behov mötts; > 0 = brist (lagret tog slut).
   */
  shortage: GoodMap;
}

/** Muterbart tillstånd för en stad under simuleringen. */
export interface CityState {
  id: string;
  name: string;
  population: number;
  /** Marknaden staden prissätter mot (§8 v0.2). Hub: eget id. Sub (0.8): hubbens id. */
  marketId: string;
  /**
   * Roll i marknadshierarkin (0.8). Hub = egen prisnod (pool). Sub = lokal buffert som
   * flödar mot hubbens pool. Utelämnad i classic/statiskt läge (allt är hubbar).
   */
  role?: CityRole;
  /**
   * Lager som staden ser. Backat av stadens marknad (samma data i 1:1-läget) och
   * exponerat här för bakåtkompatibilitet — konsumenter läser fortfarande city.inventory.
   */
  inventory: GoodMap;
  /**
   * Otäckt efterfrågan under senaste tick (per vara).
   * 0 = allt behov mötts; > 0 = brist (lagret tog slut).
   * Telemetri för M2 — brist ska driva priset uppåt.
   */
  shortage: GoodMap;
  /** Aktuellt pris per vara (rör sig trögt mot targetPrice). Backat av marknaden. */
  prices: GoodMap;
  /** Position på kartan (0.4). Utelämnad i kartlöst "classic mode". */
  pos?: { x: number; y: number };
  /** Ägare som grundat staden (0.5). Utelämnad för klassiska (förplacerade) städer. */
  owner?: string;
  /** Sant om staden är ägarens FÖRSTA (huvudstaden) — bär startskyddszonen (0.5). */
  isCapital?: boolean;
  /** Stadstier (0.7). Utelämnad i statiskt/classic-läge (ingen progression). */
  tier?: CityTier;
  /**
   * Framsteg mot nästa tier (0.7, dynamics-läge). Utelämnad = ingen progression.
   * För UI: vag för spelaren, exakt i dev-läget. null nextTier = redan högsta tier.
   */
  tierProgress?: {
    nextTier: CityTier | null;
    population: number;
    populationNeeded: number;
    surplusTicks: number;
    surplusNeeded: number;
    tierGoodAvailable: boolean;
  };
  /**
   * Sysselsättning (0.10, dynamics+labor). Arbetskraft (labor = pop × participation),
   * arbetskraftsbehov (need, Σ över lönsamma sektorer) och det utjämnade gapet (need − L).
   * gap > 0 = staden söker folk (drar migranter), ≈ 0 = full sysselsättning, < 0 =
   * överbefolkad (donerar folk). Utelämnad utan labor-modell.
   */
  employment?: {
    labor: number;
    need: number;
    gap: number;
  };
}

/** Muterbart tillstånd för en handlare under simuleringen. */
export interface TraderState {
  id: string;
  cash: number;
  /** Nuvarande stad (oförändrad under transit tills framkomst). */
  location: string;
  /** Last som bärs. */
  cargo: GoodMap;
  /** Antal tickar kvar av pågående resa (0 = i stad, kan handla). */
  transitRemaining: number;
  /** Destination under transit, annars null. */
  destination: string | null;
}

/**
 * Ett pågående buffertflöde mellan en submarknad och dess hub (0.8). Skapas när en
 * submarknads buffert har överskott (skickas till poolen) eller underskott (beställs
 * från poolen); anländer efter restid by↔hub (vattenrabatt återanvänds). Vid ankomst
 * bokförs handelssaldot (exportvärde − importvärde, till hubpris) på submarknaden.
 */
export interface SubmarketFlow {
  /** Submarknadens stad-id. */
  subId: string;
  /** Hubbens stad-id (= poolens marknad-id). */
  hubId: string;
  good: Good;
  quantity: number;
  /** 'toPool' = överskott by→hub; 'toBuffer' = underskott hub→by. */
  direction: "toPool" | "toBuffer";
  /** Tickar kvar tills ankomst. */
  arrivalIn: number;
  /** Total restid (för UI-progress). */
  totalTime: number;
}

/** En pågående leverans i transit på en autonom rutt. */
export interface RouteDelivery {
  good: Good;
  quantity: number;
  /** Stad leveransen är på väg till (där lasten säljs vid framkomst). */
  dest: string;
  /** Tickar kvar tills framkomst (då lasten säljs). */
  arrivalIn: number;
  /** Total restid för leveransen (för UI-progress; vattenrabatt kan sänka den). */
  totalTime?: number;
  /** Inköpskostnad som redan betalats (för telemetri/rationale). */
  paid: number;
}

/**
 * En aktiv autonom handelsrutt mellan två städer (M4.5).
 * Handlaren utvärderar varje tick om förväntad marginal > frakt + tröskel och
 * skickar i så fall en leverans från den billigare till den dyrare änden.
 */
export interface RouteState {
  id: string;
  from: string;
  to: string;
  /** Vara rutten handlar med; null = handlaren väljer bästa varan per leverans. */
  good: Good | null;
  /** Handlare vars kassa aktiveringsavgift, inköp och intäkter bokförs mot. */
  ownerId: string;
  /** Pausad rutt skickar inga leveranser (spelaringripande, M4.5b). */
  active: boolean;
  /** Högre prioritet får företräde till knapp kapacitet (spelaringripande, M4.5b). */
  priority: number;
  /** Pågående leverans, annars null. */
  delivery: RouteDelivery | null;
  /**
   * Enheter som ska tvingas iväg vid nästa leverans oavsett marginaltröskel
   * (spelaringripande "tvinga leverans", M4.5b). 0 = ingen tvingad leverans.
   * Tvingade leveranser får företräde till kapacitet.
   */
  forcedUnits: number;
}

/**
 * En spelarägd produktionsbyggnad i en stad för en vara (0.3).
 * Under bygge (buildTicksRemaining > 0) ger den effekt på sin nuvarande `level`;
 * när bygget är klart träder `pendingLevel` i kraft.
 */
export interface BuildingState {
  cityId: string;
  good: Good;
  /** Handlare vars kassa kostnader dras från och utdelning bokförs mot. */
  ownerId: string;
  /** Effektiv nivå just nu (0 = första bygget ännu ej klart, ingen effekt). */
  level: number;
  /** Nivå som byggs (== level när inget bygge pågår). */
  pendingLevel: number;
  /** Tickar kvar tills pendingLevel träder i kraft (0 = klar/idle). */
  buildTicksRemaining: number;
}

/**
 * En ägd hamn i en stad (0.13). En stad har högst en hamn; storleken växer via
 * uppgradering (level 1=wharf, 2=dock, 3=port), som byggnader (0.3). En hamn ger
 * effekt (låser upp sjötraversering) först när level≥1 (första bygget klart).
 */
export interface PortState {
  cityId: string;
  /** Handlare vars kassa byggkostnaden dras från (återanvänder ägandet, ingen ny primitiv). */
  ownerId: string;
  /** Effektiv storlek just nu (0 = första bygget ej klart → grindar inget ännu). */
  level: number;
  /** Storlek som byggs (== level när inget bygge pågår). */
  pendingLevel: number;
  /** Tickar kvar tills pendingLevel träder i kraft (0 = klar/idle). */
  buildTicksRemaining: number;
}

/**
 * En placerad, typad colony-byggnad (0.16 "Kolonierna"). Till skillnad från BuildingState
 * (nycklad per (stad, vara)) är denna id-nycklad → FLERA av samma typ tillåtna, var och en
 * på en egen hex inom stadens byggbara radie. Byggnadstyp ⇒ fast mål-resurs/-förädling.
 * Återanvänder bygg-/ägarmönstret från 0.3/0.13 (trader.cash + foundedBy, ingen ny primitiv).
 */
export interface ColonyBuilding {
  /** Unik instans-id (EJ per vara). */
  id: string;
  cityId: string;
  /** Handlare vars kassa byggkostnaden dras från och utdelning bokförs mot. */
  ownerId: string;
  /** Typ ⇒ mål-resurs (extraktor) eller input→output (förädling). */
  kind: BuildingKind;
  /** Placerad hex (inom stadens byggbara radie). */
  pos: { x: number; y: number };
  /** Effektiv nivå just nu (0 = första bygget ej klart → ingen effekt). */
  level: number;
  /** Nivå som byggs (== level när inget bygge pågår). */
  pendingLevel: number;
  /** Tickar kvar tills pendingLevel träder i kraft (0 = klar/idle). */
  buildTicksRemaining: number;
}

/** Hela det observerbara simuleringstillståndet. */
export interface GameState {
  tick: number;
  cities: CityState[];
  /** Marknader (§8 v0.2). I 1:1-läget en per stad; bär lager/priser/brist. */
  markets: MarketState[];
  traders: TraderState[];
  /** Aktiva autonoma handelsrutter (M4.5). Tom när inga rutter aktiverats. */
  routes: RouteState[];
  /** Spelarägda produktionsbyggnader (0.3). Tom när inga byggen finansierats. */
  buildings: BuildingState[];
  /** Spelarägda hamnar (0.13). Tom utan hamnar (eller när portsRequired är av). */
  ports: PortState[];
  /** Placerade colony-byggnader (0.16). Tom utan colony-läge. */
  colonyBuildings: ColonyBuilding[];
  /** Pågående buffertflöden submarknad↔hub (0.8). Tom utan aktiva submarknader. */
  submarketFlows: SubmarketFlow[];
}

/**
 * Åtgärd som en spelare/bot kan applicera på kärnan (§9: rent API för AI/multiplayer).
 *   - buy/sell: kräver att handlaren är i staden och inte i transit.
 *   - travel: skickar handlaren mot en stad; tar freight.travelTime tickar.
 */
export type Action =
  | { type: "noop" }
  | { type: "buy"; traderId: string; cityId: string; good: Good; quantity: number }
  | { type: "sell"; traderId: string; cityId: string; good: Good; quantity: number }
  | { type: "travel"; traderId: string; toCityId: string }
  | {
      // Aktiverar en autonom rutt (M4.5): engångsavgift dras från ägaren, sedan
      // sköts leveranserna av kärnan. good utelämnad = handlaren väljer bästa varan.
      type: "activateRoute";
      routeId: string;
      ownerId: string;
      from: string;
      to: string;
      good?: Good;
    }
  // Spelaringripanden (M4.5b) — överavkastnings-verktygen (§2 pivot).
  | { type: "pauseRoute"; routeId: string }
  | { type: "resumeRoute"; routeId: string }
  | { type: "prioritizeRoute"; routeId: string; priority: number }
  | { type: "forceDelivery"; routeId: string; quantity: number }
  // Produktionsinvesteringar (0.3): finansiera/uppgradera en byggnad. Kostnaden
  // dras direkt från ägaren; effekten träder i kraft efter byggtiden.
  | { type: "investBuild"; cityId: string; good: Good; ownerId: string }
  | { type: "investUpgrade"; cityId: string; good: Good; ownerId: string }
  // Hamnbygge (0.13): finansiera en wharf / uppgradera en hamn ett steg. Kostnaden
  // dras direkt; effekten (sjötraversering / högre kapacitet) träder i kraft efter byggtid.
  | { type: "buildPort"; cityId: string; ownerId: string }
  | { type: "upgradePort"; cityId: string; ownerId: string }
  // Colony-byggnad (0.16): placera en typad byggnad på en hex inom stadens byggbara radie /
  // uppgradera en. Kostnaden dras direkt; effekten (extraktion/förädling) efter byggtiden.
  | { type: "buildColonyBuilding"; cityId: string; ownerId: string; kind: BuildingKind; x: number; y: number }
  | { type: "upgradeColonyBuilding"; buildingId: string; ownerId: string }
  // Stadsgrundande (0.4): grunda en ny stad på kartan på (x, y). Validerar
  // kostnad/räckvidd/ensamrätt/terräng; produktionsprofil fås ur omlandet.
  | { type: "foundCity"; ownerId: string; x: number; y: number }
  // Chartra ny huvudmarknad (0.8): gör en egen Town+ till hub och flyttar valda
  // egna städer till den nya marknaden. Kostnad dras direkt; ogiltig = no-op.
  | { type: "charterMarket"; ownerId: string; cityId: string; memberCityIds: string[] };
