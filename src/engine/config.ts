import type { GoodMap, SimConfig } from "./types";
import type { Terrain } from "./map";

/**
 * Standardkonfiguration för prototypen — 3 städer, 4 varor, 2 förädlingskedjor.
 * All speldata bor här (inte i UI eller engine-logik) enligt §9 i handoff.
 * Siffror är startvärden; tuning dokumenteras i TUNING.md.
 *
 * Prismodellen (§4):
 *   targetPrice = basePrice * clamp(desiredStock / currentStock, floor, ceil)
 *   price += (targetPrice - price) * convergenceRate
 *   desiredStock = population * consumptionPerCapita * bufferFactor
 *
 * decayRate är sänkan (spoilage/förslitning) som håller lagren begränsade i en
 * handelslös simulering — utan den skulle producentstäder svämma över (test:stability).
 *
 * INTERDEPENDENS (0.3, M7): städerna är MEDVETET beroende av varandra. Varje stad
 * exporterar sin specialitet och har rejält UNDERSKOTT på minst 2 varor (inkl. en
 * förädlad). Utan handel pegar bristvarorna i taket — det ÄR knapphetssignalen som
 * håller rutterna lönsamma permanent (test:trade-persists) och gör byggnader i
 * bristvaror lönsamma. Konsekvens: prisjämvikten mäts numera i det ÖPPNA systemet
 * (med rutter). test:stability sanity-testar bara att det slutna systemet är
 * begränsat/finit/lågoscillerande — inte att varje pris "andas" (scarcity är by design).
 *
 *   Efterfrågan/tick (pop×konsumtion):   A: grain10 timber10 beer5 tools3
 *                                        B: grain8  timber8  beer4 tools2.4
 *                                        C: grain6  timber6  beer3 tools1.8
 *   Riktbild:  A = spannmålsexportör, brist timmer+verktyg
 *              B = bryggeristad (import grain→brygg→export öl), brist spannmål+timmer
 *              C = skog/smedja (timmer+verktyg-exportör), brist spannmål+öl
 *   Handelsgraf: grain A→B,A→C · timmer C→A,C→B · verktyg C→A · öl B→C
 */

/** Konsumtion per invånare per tick. Timmer/verktyg konsumeras "långsamt överallt".
 * Nya 0.11-varor är 0 här (classic-läget: inerta) — kartläget sätter egna värden. */
const CONSUMPTION_PER_CAPITA: GoodMap = {
  grain: 0.1,
  beer: 0.05,
  tools: 0.03,
  timber: 0.1,
  fish: 0,
  stone: 0,
  ironOre: 0,
  wool: 0,
  salt: 0,
  cloth: 0,
  steel: 0,
};

/** Baspriser enligt §4. Nya 0.11-varor har baspris (annars NaN i prisloopen) men är
 * inerta i classic (0 konsumtion/produktion). Kartläget aktiverar dem. */
const BASE_PRICES: GoodMap = {
  grain: 10,
  timber: 15,
  beer: 30,
  tools: 50,
  fish: 12,
  stone: 8,
  ironOre: 18,
  wool: 20,
  salt: 40,
  cloth: 45,
  steel: 60,
};

export function createDefaultConfig(seed = 1): SimConfig {
  return {
    seed,
    consumptionPerCapita: CONSUMPTION_PER_CAPITA,
    productionNoise: 0.1,
    basePrices: BASE_PRICES,
    convergenceRate: 0.05,
    bufferFactor: 10,
    decayRate: 0.05,
    priceFloorFactor: 0.25,
    priceCeilFactor: 4,
    // Frakt: fast avgift + per enhet + 5 tickars restid (kapitalbindning).
    // Restiden gör att boten måste förutse priset vid framkomst, inte avfärd.
    freight: { fixedFee: 30, perUnitFee: 0.3, travelTime: 5 },
    // Stora order trycker priset mot handlaren (§5).
    marketImpactCoeff: 0.5,
    // Säsong av som default (amplitude 0) — bakas på i tuning/arbitrage för att
    // skapa det andra skill-trappsteget (spreadar som öppnas/stängs cykliskt).
    // Faser spridda per vara så olika marknader toppar vid olika tidpunkter.
    seasonality: {
      amplitude: 0,
      period: 120,
      phase: { grain: 0, timber: Math.PI / 2, beer: Math.PI, tools: (3 * Math.PI) / 2, fish: 0, stone: 0, ironOre: 0, wool: 0, salt: 0, cloth: 0, steel: 0 },
    },
    // Autonoma handelsrutter (M4.5). Inga rutter finns förrän de aktiveras via
    // applyAction; parametrarna nedan styr de autonoma handlarnas beteende.
    // marginThreshold + frakt lämnar en kvarvarande spread (test:convergence).
    routing: {
      activationFee: 100,
      deliveryVolume: 40,
      sourceStockFraction: 0.4,
      marginThreshold: 10,
      // Kapacitet = antal öppningsbara leder (3). Peg-fix (0.3 §0 återställd, M7):
      // med 3 djupa underskott men bara 2 samtidiga leveranser underbetjänades
      // importörerna och pegade i taket permanent — en död prissignal. Återställt
      // till 3 (som §0 uttryckligen förutsåg) så alla tre leder kan flöda och
      // marknaden andas av taket. Agensen kommer ändå från produktionsinvesteringar
      // (§1), inte logistikslottar.
      globalMaxConcurrent: 3,
    },
    // Produktionsinvesteringar (0.3 "Investeraren"). Kostnadskurvan är brant —
    // kapital är spelarens riktiga knapphet. Effekt = produktionsbonus per tick;
    // ägaren får utdelning på det ABSORBERADE värdet (min(efterfrågan, lager)/lager) —
    // mättade marknader ger nästan ingen utdelning (ingen penningmaskin), knappa
    // marknader ger full utdelning. Dubbel effekt: utdelning + billigare egna inköp.
    investment: {
      costs: {
        grain: [800, 2000, 5000],
        timber: [800, 2000, 5000],
        beer: [1200, 3000, 7500],
        tools: [1500, 4000, 10000],
        fish: [800, 2000, 5000],
        stone: [800, 2000, 5000],
        ironOre: [1000, 2500, 6000],
        wool: [1000, 2500, 6000],
        salt: [1500, 4000, 10000],
        cloth: [1200, 3000, 7500],
        steel: [1500, 4000, 10000],
      },
      buildTime: 20,
      // Bonus/tick per nivå ≈ halva stadens basvärde för varan (native).
      effectPerLevel: { grain: 12, timber: 12, beer: 3, tools: 2, fish: 12, stone: 12, ironOre: 10, wool: 8, salt: 4, cloth: 3, steel: 2 },
      // Städer utan native produktion bygger med halv effekt (komparativa fördelar).
      foreignFactor: 0.5,
      // 50 % av absorberat värde betalas löpande som utdelning till ägaren.
      dividendShare: 0.5,
    },
    // Inga handlare i städsimuleringar (M2/M3); arbitrage-testet lägger till dem.
    traders: [],
    cities: [
      {
        id: "A",
        name: "Stad A (spannmålsbygd)",
        population: 100,
        // Spannmålsexportör (~2× egen efterfrågan). Underskott på timmer och verktyg
        // (förädlat) → importerar båda permanent. Öl nätt självförsörjt. Måttliga
        // gradienter: exportören flödar inte till golvet, bristvaran pegar inte i taket
        // när rutten är aktiv → rutten förblir lönsam utan att bli pengafontän.
        production: { grain: 20, beer: 8, tools: 2, timber: 8 },
        refineries: [],
        startInventory: { grain: 90, beer: 60, tools: 12, timber: 30 },
      },
      {
        id: "B",
        name: "Stad B (bryggeristad)",
        population: 80,
        // Bryggeristad: underskott på spannmål (import från A → bryggeri) och timmer.
        // Bryggeriet förädlar importerat spannmål → öl som exporteras (särskilt till C).
        production: { grain: 8, beer: 5, tools: 4, timber: 6 },
        refineries: [
          // Spannmål → öl (körs bara när marginalen är positiv). Låg cap håller
          // spannmålsdraget under ruttkapaciteten så importören inte pegar i taket.
          { input: "grain", output: "beer", inputPerOutput: 2, capacityPerTick: 2 },
        ],
        startInventory: { grain: 40, beer: 44, tools: 40, timber: 24 },
      },
      {
        id: "C",
        name: "Stad C (skog & smedja)",
        population: 60,
        // Skog & smedja: timmerexportör (~4×) + smedjan förädlar timmer → verktyg
        // (export till A). Underskott på spannmål och öl (förädlat) → import.
        production: { grain: 4, beer: 2, tools: 1, timber: 24 },
        refineries: [
          // Timmer → verktyg (körs bara när marginalen är positiv)
          { input: "timber", output: "tools", inputPerOutput: 3, capacityPerTick: 3 },
        ],
        startInventory: { grain: 24, beer: 20, tools: 20, timber: 130 },
      },
    ],
  };
}

/**
 * Kartläge (0.4 "Grundaren"). Delar alla globala parametrar med classic-läget men
 * startar UTAN förplacerade städer — spelaren/boten grundar dem fritt på en
 * procedurgenererad karta. Geografin (klustrade resursnoder) skapar specialisering
 * och interdependens automatiskt, så vi slipper handkodade produktionsprofiler.
 * Grov balans: siffrorna testar STRUKTUR ("var?" avgör), inte finjustering.
 */
export function createMapConfig(
  seed = 1,
  opts: { sizing?: boolean; dynamics?: boolean; distance?: boolean; ports?: boolean; colony?: boolean; resolution?: number } = {},
): SimConfig {
  const config = createDefaultConfig(seed);
  config.cities = []; // tom karta — allt grundas via foundCity
  // Hex-karta (0.6): parametrar i hex-termer. waterFraction större än 0.4 så
  // kustlinjer/flodmynningar blir vanliga (H4 kräver att vattenlägen faktiskt finns).
  config.map = {
    width: 60,
    height: 46,
    waterFraction: 0.28,
    forestFraction: 0.2,
    hillsFraction: 0.1,
    mountainFraction: 0.14,
    resourceDensity: 0.5,
  };
  // Kartlägets efterfrågan (0.11): de nya varorna aktiveras här (classic håller dem
  // inerta). Fisk = mat (alla tiers, som spannmål); kläde/salt = Town, stål = City
  // (tier-låst i perCapita). Sten = byggmaterial → konsumeras långsamt överallt (som
  // timmer) så den inte blir död vikt. ironOre/wool konsumeras av förädling → 0.
  config.consumptionPerCapita = {
    ...config.consumptionPerCapita,
    fish: 0.05,
    stone: 0.04,
    cloth: 0.04,
    salt: 0.02,
    steel: 0.02,
  };
  // Storleksformel + garanterade startlägen (0.6, §12 punkt 4). Kartytan ≈
  // baseArea + perPlayerArea × spelarantal; generatorn regenererar på nästa seed
  // tills sanity-golvet (N dugliga lägen/spelare, rimlig topp/median-spridning) nås.
  // baseArea = det beprövade engrundar-området (~60×46): en ensam grundare ska ha
  // gott om plats för en huvudstad + en eller två submarknader som fångar in mer
  // resurser; fler spelare växer kartan därifrån.
  // opts.sizing === false → hoppa över formeln och använd den FASTA kartan (config.map)
  // direkt. De platsvals-tester som ärvts från 0.4/0.5 (geography, contested) vill ha
  // EN fast karta oberoende av spelarantal — storleksformeln (0.6) har egna tester.
  if (opts.sizing !== false) {
    config.mapSizing = {
      baseArea: 2400,
      perPlayerArea: 480,
      guaranteedStartsPerPlayer: 2,
      minStartScore: 120,
      maxScoreRatio: 8,
      maxRegenAttempts: 12,
    };
  }
  // Vattenrabatt (H4): leder mellan två vattenlägen fraktas till ~halva landkostnaden.
  config.freight = { ...config.freight, waterFactor: 0.5 };
  // 0.12 "Sundet": distansberoende frakt + SE-Asien-arketyp. Gatad bakom opts.distance
  // (ORTOGONAL mot dynamics): submarket/pacing-testerna kör dynamics UTAN distance och
  // behåller sin gamla karta + platta frakt. distance slår på path-frakt (kostnad/restid
  // per steg), byter kartgeneratorn till seAsia (få stora massor, sund, ökedjor) och
  // sätter grafmått-villkoren. Vatten billigast per steg → "vatten är billigt" faller ut
  // ur geografin, inte ur en flagga (waterFactor blir vilande i distansläge).
  if (opts.distance) {
    config.freight = {
      ...config.freight,
      distanceMode: true,
      // Rund tabell (tuna ej i detta pass): vatten billigast, slätt mellan, skog/kulle
      // dyrare, berg dyrast → paths följer vatten och undviker berg (sund blir värda något).
      terrainStepCost: { water: 1, plain: 2, forest: 3, hills: 3, mountain: 6 },
      terrainStepTime: { water: 1, plain: 1, forest: 2, hills: 2, mountain: 3 },
    };
    // Sjö-karta (arkipelag): mycket hav (öar med sund emellan), organisk fBm-kust.
    // Storleken höjd rejält (§2 "väsentligt större") → MÅNGA stora öar att bygga på.
    config.map = {
      ...config.map,
      waterFraction: 0.66,
      forestFraction: 0.18,
      hillsFraction: 0.1,
      mountainFraction: 0.12,
      archetype: "seAsia",
    };
    if (config.mapSizing) config.mapSizing = { ...config.mapSizing, baseArea: 9000 };
    // Grafmått som regenereringsvillkor (§4). Arkipelag: MÅNGA stora öar med NATURLIGA
    // (icke-cirkulära) former + ≥1 kontrollerbart sund. Trösklar kalibrerade mot körning.
    config.seaShape = {
      minDetourRatio: 1.2,
      coastFractionMin: 0.2,
      coastFractionMax: 0.55,
      minLargeLandmasses: 3,
      largeLandmassMinCells: 150,
      minLargeIslandRoughness: 8,
    };
  }
  // 0.13 "Hamnar": grinda sjötraverseringen bakom hamnar. Gatad bakom opts.ports OCH
  // distansläget (portsRequired är vilande utan distanceMode — det finns ingen path att
  // grinda). Sjö↔land-övergång får bara ske i en hamn (Samuels beslut) → all havshandel
  // lägger ut/går i land i en hamn; en inlandshub måste ha en kust-submarknad med hamn.
  // Runda tal (tuna EJ i förväg; fylls i TUNING.md efter första körningen). Sjö-kapacitet
  // väsentligt större än land (routing.deliveryVolume = 40) → "sjö bär mer per resa".
  if (opts.ports) {
    config.freight = { ...config.freight, portsRequired: true };
    config.ports = {
      // wharf → dock → port: brant kurva (en storhamn är ett rejält kapitalåtagande).
      costs: [3000, 8000, 20000],
      // Byggtid som produktionsbyggnader (0.3) — ett åtagande, ingen reflex.
      buildTime: 20,
      // Laststorlek/leverans: kaj 80 (2× land) → hamn 160 (4×) → storhamn 320 (8×).
      capacityByLevel: [80, 160, 320],
      // Tier-gate (§1): kaj i vilken kust-/östad som helst; dock/port kräver Town+.
      minTierByLevel: ["village", "town", "town"],
    };
  }
  config.founding = {
    cost: 5000,
    // Skalande stadskostnad (0.7 "Tempo"): 5k → 8k → 12.8k … Den n:te staden kostar
    // mer så expansion blir en RESA med beslut, inte ett blitz dag 1. Aktiv endast
    // när !testMode (0.7-dynamiken på) — gamla platsvals-tester behåller platt 5k.
    costScaleFactor: 1.6,
    // Radier i hexringar (0.6). Räckvidd styr NÄR spelare möts (pacing-lag §12).
    rangeRadius: 12,
    exclusionRadius: 5,
    // Startskydd (0.5): huvudstäder radierar en större zon än vanliga städer →
    // aggressiv grannstart möjlig, sabotage-nära start intill en rival omöjlig.
    startExclusionRadius: 8,
    harvestRadius: 3,
    startPopulation: 80,
    startInventory: { grain: 40, timber: 30, beer: 30, tools: 20 },
    refineryCapacity: 3,
  };

  // 0.7-dynamiken (tempot, tiers, tvåmotorstillväxt). ALLTID dokumenterad i configen,
  // men körs bara när simuleringen inte är i testMode. dynamics === true → testMode
  // false (dynamiken på); default (dynamics falskt) → testMode true = 0.6-beteende
  // exakt, så de ärvda platsvals-testerna (founding/geography/contested/rival/kartan/
  // coastLocations) förblir gröna UTAN att skrivas om. Spelet + 0.7-testerna opterar
  // in via createMapConfig(seed, { dynamics: true }).
  config.testMode = !opts.dynamics;
  // Migration/tillväxt: långsam (procent/tick) och trög (EMA) så folk RÖR sig utan
  // insta-död (§13). minPopulation-golv → grannbyar tappar folk men kollapsar inte.
  config.growth = {
    naturalRate: 0.0006,
    migrationRate: 0.0025,
    migrationSmoothing: 0.02,
    surplusThreshold: 0,
    shortageTolerance: 0.15,
    minPopulation: 25,
    naturalGrowthFloor: 50,
  };
  // Tiers: trösklar modesta (bevisa DYNAMIK, inte siffror). surplusRequired/Window =
  // "ihållande handelsöverskott" (200 av 300 tickar). tierGoodMinStock → tier-varan
  // (öl→Town, verktyg→City) måste finnas att köpa: fattig storby utan öl = fet Village.
  config.tiers = {
    townPopThreshold: 140,
    cityPopThreshold: 280,
    surplusWindow: 300,
    surplusRequired: 200,
    tierGoodMinStock: 1,
    maxPopByTier: { village: 200, town: 400, city: 800 },
    productionBonusByTier: { village: 1, town: 1.08, city: 1.16 },
  };
  // Marknadshierarki (0.8 "Submarknader"). Aktiv bara med dynamiken på (samma gate
  // som tiers/tillväxt). Grov balans, runda tal: buffert = 20 ticks lokal konsumtion;
  // exportutdelning 0.3 av positivt utjämnat handelssaldo; courtage 0.05 av omfördelat
  // poolvärde; charter kostar 10 000 (kronan finns inte än — kostnaden ÄR chartern).
  config.submarket = {
    bufferTicks: 20,
    exportDividendShare: 0.3,
    brokerageShare: 0.05,
    charterCost: 10000,
  };
  // Arbetskraftsmodell (0.9 "Sysselsättningen"). Samma gate som tiers/submarket.
  // Arbetskraft = befolkning × participation; produktionskapacitet = arbetskraft ×
  // productivity units/tick, fördelad på sektorer efter marknadspris. Startvärden:
  // en by är arbetskraftsbegränsad (producerar en delmängd, importerar resten), växer
  // in i att fullt bemanna sitt omland, blir sen nettoimportör när fler munnar tillkommer.
  config.labor = {
    productivity: 0.5,
    participation: 0.7,
    glutFloor: 0.5,
  };
  // 0.16 "Kolonierna": gate {colony} (ortogonal, som distance/ports). Slår om foundCity till
  // en byggnadsdriven modell (staden föds tom, produktion härleds ur placerade byggnader).
  // Kräver dynamics (labor/tiers/growth). Runda tal, GROV balans — kalibrerade vid k=1.
  // Radier (byggbar/extraktion) är distansmått → × k i applyResolution; extraktionen är
  // area-normaliserad så en åder ger samma total över k.
  if (opts.colony) {
    config.colony = {
      // Basmat (grain 4/tick) < en bys matbehov (pop 80 × 0.1 = 8) → en koloni MÅSTE
      // importera mat (§8: matlogistiken blir ett spelbeslut). Grace mot direkt svält.
      baseFood: 4,
      baseFoodGood: "grain",
      // Byggbar radie växer milt med tier (§14 default: ja, mild). × k i applyResolution.
      buildableRadiusByTier: { village: 3, town: 4, city: 5 },
      // Bas-extraktionsradie ρ0. Radien växer sekundärt med nivå (radiusFactorByLevel).
      extractionRadius: 2,
      // Uppgradering: primärt mer per hex (rate), sekundärt lite större radie. radiusFactor
      // vald så heltalsradien FAKTISKT växer (ρ0=2 → R = 2/3/4 per nivå vid k=1).
      radiusFactorByLevel: [1, 1.5, 2],
      rateFactorByLevel: [1, 1.7, 2.6],
      // Byggkostnad per storlek (bygg + uppgradering). Förädling dyrare än extraktor.
      extractorCosts: [1200, 3000, 7000],
      refinerCosts: [1600, 4000, 9000],
      buildTime: 20,
      refinerInputPerOutput: 2,
      refinerCapacityByLevel: [8, 16, 26],
      // Utdelning på absorberad extraktion (återbrukar 0.3:s no-money-printer-modell).
      dividendShare: 0.5,
    };
  }
  applyResolution(config, opts.resolution);
  return config;
}

/**
 * Upplösningsratt (0.15 "Landskapet"): skalar hela katalogen (spec §3-4) så en finkornigare
 * karta beter sig ekonomiskt IDENTISKT. Förankrat: `k = 1` (default) → ingen operation alls
 * (bit-identiskt). Tre kategorier:
 *   - Avstånd/radier  → × k   (samma verkliga sträcka = fler, mindre rutor)
 *   - Per-steg-kostnad → ÷ k   (samma resa går över k× fler rutor)
 *   - Ytbaserade      → × k²  (en yta har k² fler rutor)
 * resourceDensity (per-cell-sannolikhet), fixedFee/activationFee/marginThreshold (per-resa-
 * pengar) och tidskonstanter (surplusWindow/buildTime) skalar medvetet INTE. profileFromHinterland
 * (× 1/k²) och detourRatio (80 × k²) självjusterar via kartans `resolution`-märkning (map.ts).
 */
function applyResolution(config: SimConfig, resolution?: number): void {
  const k = Math.max(1, Math.floor(resolution ?? 1));
  config.mapResolution = k;
  if (k === 1) return; // förankring: k=1 = exakt som förut
  const k2 = k * k;
  // Avstånd/radier → × k (mätta i hexsteg; hexDistance/neighbors/BFS auto-skalar med cellantalet).
  if (config.founding) {
    config.founding.rangeRadius *= k;
    config.founding.exclusionRadius *= k;
    if (config.founding.startExclusionRadius !== undefined) config.founding.startExclusionRadius *= k;
    config.founding.harvestRadius *= k;
  }
  // Colony-radier (0.16) är också distansmått → × k. Byggbar radie per tier + extraktionsradie.
  // Extraktionen är area-normaliserad i motorn (÷ skiv-cellkvot) så en åder ger samma total.
  if (config.colony) {
    config.colony = {
      ...config.colony,
      extractionRadius: config.colony.extractionRadius * k,
      buildableRadiusByTier: {
        village: config.colony.buildableRadiusByTier.village * k,
        town: config.colony.buildableRadiusByTier.town * k,
        city: config.colony.buildableRadiusByTier.city * k,
      },
    };
  }
  // Per-steg-kostnader → ÷ k (enda äkta per-steg-storheterna; bara i distansläget via findPath).
  if (config.freight.terrainStepCost) config.freight.terrainStepCost = scaleTerrain(config.freight.terrainStepCost, 1 / k);
  if (config.freight.terrainStepTime) config.freight.terrainStepTime = scaleTerrain(config.freight.terrainStepTime, 1 / k);
  // Ytbaserade → × k² (räknar celler i ett område).
  if (config.mapSizing) {
    config.mapSizing = {
      ...config.mapSizing,
      baseArea: config.mapSizing.baseArea * k2,
      perPlayerArea: config.mapSizing.perPlayerArea * k2,
    };
  }
  if (config.seaShape) {
    config.seaShape = {
      ...config.seaShape,
      // largeLandmassMinCells = yta → × k². coastFraction = 1D/2D-kvot → ÷ k (kustlinje ∝ k,
      // land ∝ k² ⇒ andelen ~1/k). roughness (perim/√area) är skalinvariant → minLargeIslandRoughness orörd.
      largeLandmassMinCells: config.seaShape.largeLandmassMinCells * k2,
      coastFractionMin: config.seaShape.coastFractionMin / k,
      coastFractionMax: config.seaShape.coastFractionMax / k,
    };
  }
}

/** Skalar en per-terräng-tabell med en faktor (bevarar alla nycklar). */
function scaleTerrain(m: Record<Terrain, number>, factor: number): Record<Terrain, number> {
  const out = {} as Record<Terrain, number>;
  for (const key of Object.keys(m) as Terrain[]) out[key] = m[key] * factor;
  return out;
}
