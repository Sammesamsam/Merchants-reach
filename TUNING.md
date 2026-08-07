# TUNING.md — The Merchant's Reach, Prototyp 0.1–0.2

Logg över balansparametrar och observationer. Uppdateras vid varje tuning-pass.

## Nuvarande parametrar (t.o.m. M4.5a)

Alla värden bor i [`src/engine/config.ts`](src/engine/config.ts).

| Parameter | Värde | Roll |
|---|---|---|
| `convergenceRate` | 0.05 | Trögrörlighet — huvudbalansknappen (§4) |
| `bufferFactor` | 10 | `desiredStock = pop × konsumtion × buffer` |
| `decayRate` | 0.05 | Sänka (spoilage) som håller lagren begränsade |
| `productionNoise` | 0.10 | Amplitud på seedat produktionsbrus (±10 %) |
| `priceFloorFactor` / `priceCeilFactor` | 0.25 / 4 | Pristak/golv som andel av baspris (§4) |
| `freight.fixedFee` | 30 | Fast fraktavgift per resa |
| `freight.perUnitFee` | 0.3 | Fraktavgift per lastenhet |
| `freight.travelTime` | 5 | Tickar per resa (kapitalbindning) |
| `marketImpactCoeff` | 0.5 | Hur hårt stora order trycker priset mot handlaren (§5) |

### Ruttparametrar (M4.5a, prototyp 0.2)

Autonoma handelsrutter. Bor i `routing` i [`src/engine/config.ts`](src/engine/config.ts).

| Parameter | Värde | Roll |
|---|---|---|
| `activationFee` | 100 | Engångsavgift för att aktivera en rutt (infrastruktur) |
| `deliveryVolume` | 40 | Max enheter per autonom leverans |
| `sourceStockFraction` | 0.4 | Max andel av källlager en leverans får ta |
| `marginThreshold` | 10 | Minsta förväntade netto för att skicka en leverans |
| `globalMaxConcurrent` | 3 | Global gräns på samtidiga leveranser (knapp kapacitet) |

### Skill-gap (M4.5b) — fyndet, i multiplar

Gapets STORLEK är själva resultatet: det säger hur mycket skill-utrymme spelet har.

| Jämförelse | Villkor | Snittgap (vinst) | Tolkning |
|---|---|---|---|
| Structure / Random | kapacitet 3, **2 rutter** av 12 | **2.21×** | strukturvalet är den STORA ratten |
| Active / Passive | **kapacitet 1**, 3 rutter, chocker | **1.10×** | ingripande är ett smalt TAK; automationen är ett starkt GOLV |

### Investeringsparametrar (0.3 "Investeraren")

Produktionsbyggnader. Bor i `investment` i [`src/engine/config.ts`](src/engine/config.ts).
`globalMaxConcurrent`: sänktes 3→2 i 0.3 §0 (bygg-vs-rutt-val) men **återställd 2→3 i M7
(peg-fixen)** — se M7-sektionen nedan.

| Parameter | Värde | Roll |
|---|---|---|
| `costs` (nivå 1/2/3) | grain/timber 800/2k/5k · beer 1.2k/3k/7.5k · tools 1.5k/4k/10k | Brant kapitalkurva; dyrare varor kostar mer |
| `buildTime` | 20 | Tickar innan byggnad ger effekt (kapital bundet innan avkastning) |
| `effectPerLevel` | grain 12 · timber 12 · beer 3 · tools 2 | Produktionsbonus/tick/nivå (≈ halva stadens basvärde) |
| `foreignFactor` | 0.5 | Halv effekt om varan ej är native (komparativa fördelar) |
| `dividendShare` | **0.5** | Andel av **absorberat** värde som utdelas löpande |

**Utdelningsmodellen (nyckelbeslutet mot penningmaskin):**
utdelning = `dividendShare × pris × (min(efterfrågan, lager) / lager) × enheter`.
Den ABSORBERADE andelen är avgörande: en mättad marknad (stort lager ≫ efterfrågan)
absorberar nästan inget → överskottet förmultnar osålt → utdelning ≈ 0. En knapp marknad
(lågt lager, högt pris) absorberar allt → full utdelning. Ingen evig ränta uppstår
automatiskt — `test:no-money-printer` faller ut ur mekaniken, inte ur en specialregel.
Byggnader bokförs som REALA tillgångar (anskaffningsvärde) i harness-netWorth; kapitalet
är bundet, inte förlorat, och avkastningen (utdelning + billigare egna inköp) är ren uppsida.

### Investerings-alfa (0.3) — fyndet, i multiplar

| Jämförelse | Villkor | Snittgap (vinst) | Tolkning |
|---|---|---|---|
| Investor / RouteOnly | 2 rutter, 3000 tick, seeds 1/2/7 | **1.55×** | investering är en STOR, robust ratt ovanpå rutt-golvet |

> ⚠️ **OMPRÖVAD I M7 (se nedan):** i den öppna interdependensekonomin är detta gap
> INVERTERAT (~0.26×) — handeln dominerar. `test:investor` testar nu det, inte alfa.

**Tuning-passet (dividendShare 0.3 → 0.5):** vid 0.3 var alfan bara 1.04× — knappa
byggnader självmättade sin lilla lokala efterfrågan och utdelningen dog innan kapitalet
hämtades hem. Vid 0.5 håller de välsizeade byggnaderna (öl/verktyg ≈ stadens efterfrågan)
en uthållig utdelning → alfa 1.55× (över idealet 1.5×+). `test:no-money-printer` tål höjningen
med marginal: mättad spannmål i A ger utdelning ~520 < byggkostnad 800 → bygget svider
(−279) men ruinerar inte. RouteOnly går fortfarande plus (~14.6k) — golvet håller.

**Ratt-fynd (Samuels varning bekräftad):** med kapacitet 3 OCH 3 rutter är marknaden
FÖR EFFEKTIV — 3 rutter suger upp nästan all extraherbar arbitrage oavsett vilka 3, och
en tursam slumpdragning kan slå heuristiken (gap 1.23×, seed-beroende). Strukturskill
uppstår när strukturinvesteringen är KNAPP relativt möjligheterna: 2 rutter av ~4–5 feta
spreadar → robust 2.21× över seeds. Diversifiering (bästa rutt PER vara, inte tre på samma)
krävs också — annars kannibaliserar de egna rutterna spreaden.

## M7 — Interdependens + peg-fix (brygga 0.3 → 0.4)

**Problemet (playtest):** priserna sjönk så lågt de kunde, handeln dog, städerna blev
självförsörjande och byggnader betalade aldrig av sig. **Grundorsak:** varje stad var
självförsörjande i ALLA varor (produktion ≥ efterfrågan) → ingen knapphet → inga
spreadar → ingen handel. Byggnader adderade rent överskott som förmultnade.

**Fix A — Interdependens:** hårt specialiserade produktionsprofiler (se tabell ovan).
Varje stad har nu ≥2 permanenta underskott (inkl. en förädlad vara). Utan handel pegar
bristvarorna i taket — det ÄR knapphetssignalen som håller rutterna lönsamma permanent.

**Peg-fixen — `globalMaxConcurrent` 2→3 (återställd):** med 3 djupa underskott men bara
2 samtidiga leveranser underbetjänades importörerna och pegade i det HÅRDA taket (4× bas)
för evigt — en död prissignal. Att höja `deliveryVolume` hjälpte INTE (`sourceStockFraction`
kapar leveransstorleken); bara samtidighets-slottar höjer flödet. 0.3 §0 förutsåg detta
uttryckligen ("Om det gör spelet till kö-babysittande: notera i TUNING.md och återställ").
Vid 3 slottar andas alla varor av det hårda taket (jämviktspeg 0 i steady state).

**Investerings-alfan INVERTERAD (accepterad "grov balans"):** i den handelsrika
knapphetsekonomin skördar rutterna en fet permanent spread (~231k/3000 tick). INGEN
produktionsinvestering kan slå det — varje byggnad ADDERAR utbud som KOMPRIMERAR just den
knapphet rutterna lever på. `Investor/RouteOnly` föll 1.55× → **~0.26×**. `InvestorBot`
disciplinerades ("gaffel 1 light"): bygger bara native-varor, aldrig i marknader den själv
importerar till, tak på 3 byggen — den självförstör alltså inte maniskt (12→3 byggen). Men
alfan återkommer först i 0.4 när befolkningstillväxt/stadsgrundande gör produktion till en
knapphet i sig. `test:investor` testar nu detta ärligt (handel dominerar), inte gammal alfa.

**Payback (enskild L1-byggnad, levande marknad):** en byggnad i en äkta BRISTVARA betalar
av sig snabbt — **A/verktyg 163 dagar, C/öl 268 dagar** (< 300-riktmärket ✓). En byggnad i
en överskottsvara gör det inte (A/spannmål 917 d) — helt korrekt: bygg där knappheten finns.

**Nya/omramade test (alla gröna, 58 st):** `test:trade-persists` (NYTT — handeln dör aldrig
över 6000 tick, kassan växer i varje block), `test:stability` (mäts nu i ÖPPNA ekonomin;
peg i jämvikt, CV<0.25), `test:shock` (chockar A/spannmål — självförsörjande, återhämtar),
`test:convergence` (spannmål komprimerar minst, snitt ≥25%), `test:investment-effect`
(utdelning via `getLastDividends`), `inventory`-förädling (bryggeriet i aktivt läge).

**Fix B — Reach-exportsänka (BYGGD, MÄTT, FÖRKASTAD):** idén var att sälja en byggnads
överskott (units den lokala marknaden inte absorberar) externt till "Reach" för ~60 % av
prisgolvet (≈ 0.15 × bas/enhet) som ett intäktsgolv för ägaren. Mätning avslöjade en
**strukturell oförenlighet: export per enhet motsäger direkt `no-money-printer`.** Att betala
per överskottsenhet ÄR ju inkomst på överproduktion — och volymen gör den fet: `InvestorBot`
gick ~58k → **384k** (varav 326k ren export) och SLOG ren handel (231k), dvs botarna började
bygga rakt mot exportsänkan. En mättad spannmålsbyggnad (som ska svida) tjänade +34,7k.
Matematiskt: för att en mättad byggnad ska gå back måste rabatten ner till ~1,3 % av golvet —
då är golvet dekorativt. **Lärdom: man kan inte ha både ett meningsfullt ägarinkomst-golv OCH
"mättad byggnad förlorar pengar" — de är samma tal med olika tecken.** All kod (config/typ/
engine/telemetri/test) revertad; ekonomin är åter i det rena M7-läget (58 gröna). Ett
överskotts-avlopp hör hemma i 0.4, där kartor/efterfrågedynamik gör "överskott" meningsfullt.

## 0.4 "Grundaren" — fri stadsplacering på genererad karta

**Designpåståendet gjort mätbart: "var du bygger avgör."** Geografin (inte tuning) är nu
skill-källan. Ingen balansambition utöver "fungerar grovt" — parametrarna är runda tal.

### Kartparametrar (`createMapConfig`)

| Parameter | Värde | Not |
|---|---|---|
| `map.width × height` | 40 × 30 | 1 200 rutor |
| `waterFraction` | 0.12 | vatten = barriär |
| `forestFraction` | 0.22 | → timmer-noder |
| `mountainFraction` | 0.18 | → malm-noder (⛏ → **verktyg**) |
| `resourceDensity` | 0.5 | sannolikhet för nod på kompatibel ruta |
| Nod-yield | grain 6 · timber 4 · ore→tools 3 | fasta (tune ej) |

### Grundningsregler (`founding`)

| Parameter | Värde | Not |
|---|---|---|
| `cost` | 5 000 | första staden gratis-placerad, kostar ändå cost |
| `rangeRadius` R | 14 | nästa stad inom R från en egen stad |
| `exclusionRadius` E | 5 | ingen stad närmare E än någon befintlig |
| `harvestRadius` H | 4 | noder inom H bildar produktionsprofilen |
| `startPopulation` | 80 | ingen tillväxt i 0.4 |
| `refineryCapacity` | 3 | grain→beer i varje grundad stad (öl blir knapphet där spannmål saknas) |
| `MAP_START_CASH` (UI) | 60 000 | räcker till ~3 städer + rutter + byggkapital |

### test:geography-matters (H1v4 — KÄRNAN, bevisad)

FounderBot (poängsätter omland + komplementaritet, 0.3-principen "räkna in egen påverkan")
mot RandomFounderBot (blint giltiga lägen). Samma budget/seed, **identisk ruttlogik efter
grundandet** — enda skillnaden är PLATSVALET. START 100k, 3 000 tick, 3 städer + 3 rutter:

| kartseed | FounderBot | RandomFounderBot | ratio |
|---|--:|--:|--:|
| 1 | 204 785 | 74 916 | 2.7× |
| 2 | 489 193 | **−15 300** | 32× |
| 3 | 894 936 | 472 873 | 1.9× |
| 7 | 632 784 | **−34 477** | 18× |
| 42 | 631 851 | 117 377 | 5.4× |

**Founder vinner 5/5.** Random går back (negativt) på seed 2 och 7 — dåligt läge KOSTAR.
test:no-island: en ensam stad (1 stad, inga rutter) går ≤0 medan nätverksgrundaren blomstrar.

### Market-separation (förberedande refaktor, §8 v0.2)

`MarketState` (lager/priser/brist) separerat från `CityState`; staden pekar via `marketId`
(1:1 tills submarknader införs, `submarketWeight` reserverad = 0.5). Prissättning + decay
körs nu per MARKNAD. **Ingen beteendeändring** — hela sviten grön (GreedyBot-regressionen
orörd). Städerna exponerar fortfarande `inventory/prices/shortage` (marknadsbackade) för
bakåtkompatibilitet; `GameState.markets` ny array.

### UI — kartvy (ny vy vid sidan av classic)

Canvas-renderad tile-grid (terräng + resursnoder), "Grunda stad"-läge med hover-förhandsvisning
av omland (H-ring), ensamrätt (E-ring per stad) och produktionsprofil ("🌾18 🪵4 🔨0") INNAN
köp. Grundade städer får dynamiska rutter (alla par) + byggpaneler; dopamin-lagret (+$-floats,
toasts, tickande nettoförmögenhet) och dev-telemetri följer med. Vy-växlare i headern.

### Ändringslogg
- **0.4a:** map.ts (deterministisk generering + `profileFromHinterland`), `foundCity`-action,
  FounderBot/RandomFounderBot, 20 nya tester (mapgen 5 + founding 7 + geography 8). Svit 58→78.
- **0.4b:** Market-separation (MarketState/marketId). Ingen beteendeändring, svit 78/78 grön.
- **0.4c:** Kartvy-UI (mapGame.ts/mapView.ts) + vy-växlare.


### Baspriser & konsumtion

| Vara | basePrice | konsum./capita |
|---|---|---|
| Spannmål | 10 | 0.10 |
| Timmer | 15 | 0.10 |
| Öl | 30 | 0.05 |
| Verktyg | 50 | 0.03 |

### Produktion per stad (per tick, före brus)

**M7 (interdependens) — nuvarande profiler.** Städerna är nu medvetet ömsesidigt
beroende: varje stad exporterar sin specialitet och har rejält underskott på ≥2 varor
(inkl. en förädlad). Se rubriken i [`src/engine/config.ts`](src/engine/config.ts).

| Stad | grain | beer | tools | timber | Förädling | Underskott (import) |
|---|---|---|---|---|---|---|
| A (spannmål) | 20 | 8 | 2 | 8 | — | timmer, verktyg |
| B (bryggeri) | 8 | 5 | 4 | 6 | grain→beer, 2:1, kap 2 | spannmål, timmer |
| C (skog/smedja) | 4 | 2 | 1 | 24 | timber→tools, 3:1, kap 3 | spannmål, öl |

Efterfrågan/tick (pop×konsumtion): A grain10 timber10 beer5 tools3 · B grain8 timber8
beer4 tools2.4 · C grain6 timber6 beer3 tools1.8. Handelsgraf: grain A→B,A→C · timmer
C→A,C→B · verktyg C→A · öl B→C.

_Historik (pre-M7, självförsörjande — dödsspiralen):_ A 27/7/4/13 · B 21/3/3/11 (kap 5)
· C 8/4/1/25. Varje stad var självförsörjande i allt → ingen knapphet → handeln dog,
priser sjönk till golvet, byggnader betalade aldrig av sig. M7 fixade grundorsaken.

## Jämviktspriser (test:stability, öppen ekonomi, 5000 tickar, seed 1)

Mäts numera i den ÖPPNA ekonomin (3 leder aktiva) — se M7. Kvarvarande spread (max−min
över städer) i routad jämvikt: spannmål ~28, timmer ~38, öl ~57, verktyg ~103. Den
djupaste bristen (spannmål) komprimerar minst; inga hårda tak-pegs i steady state.

## Öppna risker / att testa (BA-noteringar)

- **[PIVOT 0.2] Multipel-jakten och forecast-edge-spåret AVSLUTADE (ej misslyckande).**
  Designbeslut D (2026-07-02, se prototyp-0.2-pivot-rutter): människan är strukturbyggare/
  investerare, inte varufraktare. Strukturella spreadar är därför en FEATURE, inte en bug.
  Därmed: (a) jakten på att strama frakt/spread tills bot-multipeln blir 2–4× avbruten
  — bot-multiplar är stresstest, inte spelupplevelse. (b) ForecastBot/timing-skill
  nedprioriterat; `seasonality` behålls i koden (default AV) för framtida världspuls/events,
  inte som skill-mekanik. (c) `test:arbitrage` behålls som frakt-/påverkans-regressionstest
  (GreedyBot ~78 700 är nu en REGRESSIONSSIFFRA, inte ett balansmål).

- **[FLAGGA] Spread-storleken är otestad mot frakt.** Flera varor har ~5× spread
  (t.ex. verktyg C 21 → B 106). Utan fraktkostnad i modellen ännu är detta oklart:
  om GreedyBot (M4) tjänar pengar "med förbundna ögon" är det gratispengar, inte skill.
  **Åtgärd i M4/M6:** inför fraktkostnad + frakttid och verifiera att spreaden nätt och
  jämnt överstiger frakt — annars sänk spread (produktion/decay/buffer) tills marginalen
  kräver att spelaren faktiskt läser marknaden. Sänk INTE spread förrän frakt finns.

- **[DELVIS LÖST / NY FLAGGA] Frakt införd, H1 verifierad — men marginalerna är lösa.**
  M4: frakt (fast 30 + 0.3/enhet + 5 tickars restid) + marknadspåverkan (coeff 0.5) finns nu.
  test:arbitrage (2000 tickar, start 1000): **GreedyBot netWorth ~78 700, RandomBot ~8**
  (RandomBot blöder sig konkurs på ~1000 slumpresor). H1 håller över seeds 1/2/7/99 —
  det är **inte** gratispengar (ren slump förlorar), skill krävs.
  MEN GreedyBot ~78× startkapital = frakten är fortfarande liten mot spreaden.
  **Åtgärd i M6:** höj frakt och/eller strama spread så marginalen tvingar fram
  prisförutsägelse vid framkomst (skill-tak) — nu krävs knappt någon precision. Utan brus står marknaden blickstilla
  (CV ≈ 0) → inga trender att läsa → "läsa marknaden" blir meningslöst. Med `productionNoise`
  0.10 ligger CV ≈ 0.008–0.03; vid 0.15 ungefär dubbelt (0.017–0.045) och fortfarande
  stabilt (maxPeg = 0). **Kandidat för H3:** höj default till 0.15 när UI finns (M5) och
  människan kan bedöma om marknaden "andas" lagom. Verifierat av `breathe`-testet.

- **[VERIFIERAT] Brist & tak-logik fungerar.** test:shock bevisar att en hård chock
  (C spannmålsproduktion → 0) tömmer lagret, ger `shortage > 0` och driver priset upp
  mot taket (base×4), samt att marknaden återhämtar sig efteråt. En marknad som kan svälta.

## Ändringslogg

- **M2:** Införde prismodell (§4), decay-sänka 0.05, marginalgrindad förädling.
  Omtunade produktion/konsumtion från M1 så en handelslös ekonomi håller sig från tak/golv.
- **M3:** Scenario-runner + telemetri. Produktionsskala-primitiv för chocker.
  test:shock + breathe-test tillagda. Inga parameterändringar mot M2.
- **M4:** Frakt (fixedFee 30, perUnitFee 0.3, travelTime 5) + marknadspåverkan (coeff 0.5).
  Botar (RandomBot/GreedyBot) + test:arbitrage. H1 verifierad. Inga prisparameterändringar.
- **M4.5a (pivot 0.2):** Autonoma handelsrutter. Ny `Route`-abstraktion OVANPÅ befintlig
  frakt/påverkan (ingen ny transportkod): `activateRoute`-action + autonoma handlare i
  kärnan (dispatch i tickens början, försäljning vid framkomst i slutet). Determinism
  bevarad — rutter konsumerar ingen RNG, prioritetsordning är oberoende av spelarval
  (GreedyBot-regressionen oförändrad: 78 691). test:convergence tillagt.
  **Konvergensresultat (seed 1, 3 000 tickar, spread = medel max−min över städer):**
  grain 12.7→3.2 (−75%), timber 21.6→5.4 (−75%), beer 28.0→11.4 (−59%),
  tools 83.2→21.4 (−74%). Spread pressas signifikant men INTE till noll — självreglering
  bevisad, frakt + tröskel + tröghet lämnar residual. Inga prisparameterändringar.
- **M4.5b (pivot 0.2):** Ingripande-actions (`pauseRoute`/`resumeRoute`/`prioritizeRoute`/
  `forceDelivery`) + fyra rutt-ägande botar (Structure/RandomRoute/Passive/Active) +
  test:structure och test:intervention. Botarna observerar marknaden under uppvärmning
  (300 tickar), aktiverar rutter och är sedan passiva eller ingriper. **ActiveBot fuskar
  INTE med framtidskunskap:** den läser aldrig chock-schemat, bara observerbar state
  (priser/lager/brist). En chock syns som en marginalspik → prioriteringen fångar den.
  H1v2 bevisad: strukturskill 2.21× (Structure>Random), ingripande-alfa 1.10×
  (Active>Passive) med PassiveBot som stabilt golv (+55k). Determinism bevarad
  (GreedyBot-regressionen oförändrad: 78 691). Inga prisparameterändringar.
  **Tuning:** structure-testet använder 2 rutter (knappt kapital), intervention-testet
  kapacitet 1 (knapp kapacitet gör prioritering meningsfull). Se "Skill-gap" ovan.
- **M5 (prototyp 0.5 — Rivalen):** AI-motståndare (RivalBot) som konkurrerar om
  stadsplatser och handel — byggd genom att ORKESTRERA befintliga botar, ingen ny
  bot-AI. `RivalBot = FounderBot` (geografisk platsvärdering) + `InvestorBot` (rutter +
  byggnader efter grundning), via ny hook `makePostFoundingBot()` i `FounderBotBase`.
  Parametrar: `targetCities = 3`, `numRoutes = 3`, `warmup = 300`.
  **Ny geografi-regel — startskydd (`startExclusionRadius = 8`, mot `exclusionRadius = 5`):**
  en spelares FÖRSTA stad (`isCapital`) radierar en större spärrzon mot RIVALENS
  grundningar (men inte mot ens egna). Egna städer använder alltid normal ensamrätt (5),
  så 0.4:s enspelarbeteende är exakt bevarat (klassiska städer har `owner === undefined`).
  Rutt-botarna är nu ägar-medvetna: `RouteOwnerBot`/`InvestorBot` handlar bara i egna
  städer (`owner === undefined || owner === myId`) — `enumerateCandidates` tar valfritt
  id-filter. **Ny testinfra:** `runMultiBotSim()` kör flera botar på EN delad motor,
  sekventiellt inom varje tick (turordning = arrayordning; senare väljare ser tidigare
  grundade städer). **test:ai-plays-fair** — FounderBot + RivalBot 1500 tickar: båda
  kassa ≥ 0, rival ≤ 3 städer, alla stadspar ≥ ensamrätt, korsägda huvudstäder ≥
  startskydd; determinism (två identiska körningar → identisk netWorth + identiska
  positioner). **test:ai-is-alive** — RivalBot solo 3000 tickar (start 100 000): grundar
  3 städer, öppnar 3 rutter, positiv netWorth på alla tre seeds (seed1 = 304 785,
  seed2 = 589 193, seed3 = 994 936). **test:contested-locations** — bevisar att FounderBot
  och RivalBot vill ha SAMMA topplats solo; i delad motor får FÖRSTA väljaren den och
  SISTA tvingas till näst bästa (≥ spärr bort, lägre/lika siteValue); även omvänd
  turordning. Determinism bevarad (GreedyBot-regressionen oförändrad). Inga
  prisparameterändringar. Total testsvit: 94 gröna (17 filer).

## 0.6 "Kartan" — hex-grid, kust/flod, vatten-är-billigt, skalande karta

**Designprincip: grov balans, ingen tuning-jakt.** Två hårda spelregler följdes: (1) tuna
ALDRIG kartstorlek och räckvidd samtidigt; (2) håll hela den gamla sviten grön och
GreedyBot-vakten (78 691) orörd. H4 ("vatten är billig transport") är kärnhypotesen —
kust och flodmynningar ska vara MÄTBART bättre lägen.

### Hex-migrering (kvadrat → axial hex)

Kartan är nu ett pointy-top hex-rutnät i axiala koordinater (`pos.x = q`, `pos.y = r`,
lagringsindex `r*width + q`). `tileDistance` (Chebyshev) ersatt av `hexDistance`
(`(|dq| + |dq+dr| + |dr|)/2`). All geometri (räckvidd/ensamrätt/omland/grannar) går via
hex; `neighbors` ger 6 grannar. Pixelmappning: `axialToPixel`/`pixelToAxial` (cube-rounding).
Ingen beteendeförändring i klassiskt läge — vattenrabatt är inert utan karta.

### Kartgenerering (blob-baserad terräng)

| Steg | Metod | Not |
|---|---|---|
| elevation → hav | brus + `waterFraction` | sammanhängande hav (BFS ≥ 50 % av vattnet) |
| kust | landhex med havsgranne | `tile.coast` |
| floder | rinner från hög elevation till hav | `tile.river`, aldrig i hav |
| öar | småland avskilt från största landmassan | aldrig på största komponenten |
| **terräng** | **blobbar** (`mountain` frac 4-frö, `forest` frac 5-frö) | **ÄNDRAT** från "högsta elevation = berg" → sprider malm i flera kluster så komplementära triader finns i flera regioner |
| resurser | nod per kompatibel ruta × `resourceDensity` | grain/timber/ore→tools |

**Varför blobbar:** den gamla "högsta elevation = berg" la all malm i EN bergskedja →
FounderBot förlorade seeds där bergen låg i ett hörn. Blob-spridning ger flera
verktygskällor → kompletta triader (spannmål+timmer+verktyg) uppstår i flera regioner.

### Vatten är billigt (H4 — kärnhypotesen)

`freight.waterFactor = 0.5`. En rutt mellan två städer med vattenaccess (kust ELLER flod,
`hasWaterAccess`) får BÅDE halverad enhetsavgift OCH halverad restid (`round(travelTime × 0.5)`,
min 1). Frakten är distansoberoende i denna motor (`fixedFee + perUnitFee×q`, platt restid) —
vattenrabatten är alltså en ren, mätbar plats-fördel. `isWaterRoute()` exponeras för UI-färgning.
FounderBot poängsätter vattenlägen med `WATER_BONUS = 0.35` (score ×1.35 vid vattenaccess).

### Kartstorlek som formel av spelarantal + garanterade startlägen

`mapSizeForPlayers`: `area = baseArea + perPlayerArea × max(1, spelarantal)`, sedan
`width = round(√(area × 4/3))`, `height = round(area / width)`.

| `MapSizing`-parameter | Värde | Roll |
|---|---|---|
| `baseArea` | 1236 | = beprövad enskild-grundare-yta (~44×34) → 1-spelarkarta = 0.4-baslinjen |
| `perPlayerArea` | 260 | extra yta per spelare |
| `guaranteedStartsPerPlayer` | 2 | minst N×spelare livskraftiga startlägen krävs |
| `minStartScore` | 120 | tröskel för att ett läge räknas som livskraftigt |
| `maxScoreRatio` | 8 | bästa/sämsta livskraftiga läge får inte spreada mer än 8× |
| `maxRegenAttempts` | 12 | max omgenereringar innan bästa försök returneras |

`generateBalancedMap` omgenererar (seed+försök) tills livskraftiga ≥ behov OCH ratio ≤ tak;
annars returneras bästa försöket. `resolveMap` delas av motorn OCH bot-harnessen — samma
karta oavsett ingång. `createMapConfig(seed, { sizing })`: 0.4/0.5:s platsvalstester
(geography, contested) väljer BORT `mapSizing` (`sizing: false`) → fast 44×34-baslinje
inom deras designomfång; `mapSizing` är en 0.6-feature med egna `kartan`-tester.

### UI — hex-rendering

Kartvyn ritar nu hex-polygoner (pointy-top) via `axialToPixel` + marginal: terrängfyllning,
sandig kant på kust, blå ådra på flod, resursglyf. Ensamrätt/omland ritas som EXAKTA
hex-ringar (polygon genom de 6 hörncellerna), inte cirklar. Aktiva rutter ritas som linjer —
vattenleder blå/tjocka, landrutter grå/streckade. Paket rör sig via `totalTime` (speglar
vattenledens kortare restid). Klick/hover mappas via `pixelToAxial`. Canvasmått räknas ur
`axialToPixel` av bortersta hexen + marginal; "Ny karta" recomputerar storleken.

### Nya test (`kartan.test.ts` 9 + `coastLocations.test.ts` 1)

- **hex-geometri:** distanssymmetri, grannavstånd = 1, pixel-rundtur.
- **kustlinje:** sammanhängande hav > 50 % av vatten (BFS), kusthex existerar, floder på
  land över seeds, öar aldrig på största landkomponenten.
- **garanterade startlägen:** `viableStarts ≥ N×spelare` för normal karta; fientlig
  (`minStartScore = 10M`) → färre än garantin (regenskyddet ger upp korrekt).
- **H4 vatten-är-billigt:** grundar vatten- vs landpar, aktiverar verktygsrutt, tickar till
  första leverans → vattenrutt `isWaterRoute = true` med `totalTime = round(travelTime×0.5)
  < land`; landrutt `false`.
- **coastLocations:** FounderBots grundade städer har högre vattenaccess-andel än
  RandomFounderBot OCH > 0.5.

### Ändringslogg
- **0.6a:** map.ts hex-omskrivning (axial, blob-terräng, kust/flod/öar, `generateBalancedMap`,
  `resolveMap`, `mapSizeForPlayers`). config/engine/types/index/harness/founderBots uppdaterade;
  vattenrabatt (`waterFactor 0.5`); `sizing`-opt-out för legacy-tester (baseArea 1236).
- **0.6b:** UI hex-rendering (mapView.ts: hex-polygoner, kust/flod, hex-ringar, vattenledsfärg,
  `totalTime`-paket, `pixelToAxial`-input). `isWaterRoute`-delegat i MapController.
- **Determinism bevarad** (GreedyBot 78 691 orörd, klassiskt läge oförändrat). Total
  testsvit: **104 gröna (19 filer)**. Vite-bygget grönt.

## 0.7 "Tempot & Tiers" — befolkningstillväxt, stadstiers, lägre startkapital

**Designprincip: pacing + progression, ingen tuning-jakt.** Kärnregeln: **tier-lyft kräver
BÅDE befolkningströskel OCH ihållande handelsöverskott OCH att tier-varorna finns** — en
fattig storby förblir en fet Village. Allt nytt är gated bakom `dynamics`-flaggan; klassiskt
läge (`testMode`) och gamla kart-tester (default `createMapConfig(seed)` = `testMode: true`)
kör exakt 0.6-mekanik. **Determinism bevarad, GreedyBot-vakten (78 691) orörd.**

### `dynamics`-gaten (regressionsskydd)

`createMapConfig(seed, { dynamics: true })` sätter `testMode: false` och aktiverar tillväxt +
tiers. Utan flaggan är `testMode: true` → all ny mekanik inert (fast pop, ingen tier, ingen
per-capita-omfördelning, ingen kostnadsskalning). Motorn kör dynamik endast när BÅDE `growth`
OCH `tiers` finns OCH `testMode !== true` (`this.dynamics`). Alla gamla botsviter behåller sina
siffror utan omskrivning.

### Startkapital ned + stadskostnad skalar

| Parameter | Värde | Roll |
|---|---|---|
| `MAP_START_CASH` (UI) | **15 000** (var 60 000) | tvingar EN stad först — pacing från start |
| `founding.costScaleFactor` | 1.6 | varje ny EGEN stad kostar ×1.6 (5k → 8k → 12.8k …) |

Kostnadsskalning gäller bara i `dynamics`-läge (`Math.pow(scaleFactor, egnaStäderInnan)`);
klassiskt läge har platt `founding.cost`. Expansion är nu ett verkligt vägval, inte gratis.

### Tillväxt (`growth`) — migration flyttar folk, skapar dem inte

| Parameter | Värde | Roll |
|---|---|---|
| `naturalRate` | 0.0006 | naturlig tillväxt/tick när efterfrågan är TÄCKT (varor finns) |
| `migrationRate` | 0.0025 | andel av en icke-överskottsstads folk som kan flytta/tick |
| `migrationSmoothing` | 0.02 | EMA-vikt på handelsbalansen (dämpar burstig handel) |
| `surplusThreshold` | 0 | utjämnad balans > 0 ⇒ "överskotts-tick" |
| `shortageTolerance` | 0.15 | brist ≤ 15 % av efterfrågan ⇒ "försörjd" (naturlig tillväxt tillåts) |
| `minPopulation` | 25 | golv — en isolerad stad krymper men kollapsar aldrig |

**Bevarandeprincipen:** migration är ett NOLLSUMMESPEL — folk som lämnar en icke-överskotts-
stad (över `minPopulation`) fördelas till överskottsstäder proportionellt mot deras utjämnade
balans, kapat av tier-maxtaket. Bara `naturalRate` SKAPAR folk, och bara när staden är
försörjd. En stad utan handel stagnerar/krymper mot golvet; en handelsnav växer.

**Burstig-handel-fixen (viktig):** handelskrediten bokförs bara på avsändstick (export) och
debiteras på leverans (import) — mellan leveranserna är nettohandeln 0. Rå per-tick-signal
skulle därför sällan visa "överskott". Lösning: överskotts-biten baseras på en **EMA
(`smoothedBalance`)** av handelsbalansen, så en aktivt exporterande stad håller sig positiv
mellan leveranser och kan nå "ihållande överskott" (200 av 300 tick).

### Tiers (`tiers`) — Village → Town → City

| Parameter | Värde | Roll |
|---|---|---|
| `townPopThreshold` | 140 | min-pop för Town |
| `cityPopThreshold` | 280 | min-pop för City |
| `surplusWindow` | 300 | rullande fönsterlängd (tick) för överskott |
| `surplusRequired` | 200 | överskotts-tick av `surplusWindow` som krävs |
| `tierGoodMinStock` | 1 | tier-varan måste finnas i lager (> 1) vid lyft |
| `maxPopByTier` | village 200 · town 400 · city 800 | befolkningstak per tier |
| `productionBonusByTier` | village 1.0 · town 1.08 · city 1.16 | produktionsmultiplikator |

**Tre villkor för lyft (alla krävs):** pop ≥ tröskel **OCH** överskotts-tick ≥ `surplusRequired`
i fönstret **OCH** tier-varan i lager. Detta ÄR "fattig storby = fet Village": en folkrik men
handelslös stad missar överskottsvillkoret och lyfter aldrig.

### Efterfrågan skalar med tier (varumappning)

> **Notera (spec §2):** Kläder/vin finns inte i varulistan än — de nya tier-behoven mappas mot
> de befintliga 4 varorna. **Öl** = Town-varan (lyxbehov som Village saknar), **Verktyg** =
> City-varan. `perCapita(city, good)`:
> - **grain / timber:** alltid basbehov (alla tiers)
> - **beer (öl):** Village = 0, Town/City = basbehov → en Town DRICKER, en Village inte
> - **tools (verktyg):** endast City = basbehov, annars 0 → verktygsbehov är ett stadsbehov
>
> Tier-varan för lyft: **beer → Town**, **tools → City** (samma mappning). Följd: en Town drar
> öl hårdare (öl-pris upp, brist möjlig) medan en Village aldrig får öl-brist — mätt av
> `test:demand-scales`.

### Tester (dynamics-läge, alla gröna)

- **test:tiers-require-trade** — exportör med rutt når Town; folkrik men rutt-lös stad (pop 200)
  förblir Village; ren importör förblir Village. Bevisar kärnregeln.
- **test:migration-couples-cities** — en exportnav växer, en isolerad granne krymper men går
  aldrig under `minPopulation` (golvet håller, ingen kollaps).
- **test:demand-scales** — identiska städer utom tier: Town dränerar öl mer, högre öl-pris;
  Village har öl-brist === 0.
- **test:pacing** — FounderBot (15k start) grundar ≥1 men <3 städer på 500 tick (kostnadsskalning
  bromsar); RivalBot grundar ≥2 städer på 3000 tick med positiv netWorth och kassa ≥ 0.

### UI (mapView/mapGame)

Tier-badge (🏠/🏘️/🏛️) + tickande befolkningssiffra ovanför varje stad; tier-lyft ger toast
(`… → Town!`) + flytande text + händelseloggrad (kind `"tier"`). `MapController` exponerar
`lastTierUps`. Kartspelet kör nu `dynamics: true` och 15k startkapital.

### Ändringslogg
- **0.7a:** types/config/engine — `dynamics`-gate, `growth`/`tiers`-config, per-capita-efterfrågan,
  EMA-handelsbalans, migration (bevarande), tier-lyft, `costScaleFactor`. `tiers.test.ts` (3) +
  `pacing.test.ts` (4).
- **0.7b:** UI — tier-badge + pop-siffra (mapView), tier-toasts/logg, `lastTierUps`,
  `MAP_START_CASH` 60k→15k, kartspel i `dynamics`-läge.
- **Determinism bevarad** (GreedyBot 78 691 orörd, klassiskt/legacy-läge oförändrat via
  `testMode`). Total testsvit: **111 gröna (21 filer)**.

## 0.10 "Migrationen" — migration följer arbetskraftsgap, inte handelssaldo

**Diagnos (0.9-speltest):** huvudstäderna (spelarens OCH AI:ns) krympte mot `minPopulation`
medan submarknaderna svällde. Grundorsak: Motor 2 styrde flyttriktningen på `smoothedBalance`
(EMA av nettohandel). En submarknad EXPORTERAR sitt överskott till poolen → positivt saldo →
drar folk. Hubben tar emot och OMFÖRDELAR via poolen men bokför inget eget exportöverskott →
saldo ≈ 0 → klassas som icke-attraktiv → **donerar folk till sitt eget omland**. "Exportöverskott"
var fel attraktivitetssignal: en hub är attraktiv för att den erbjuder ARBETE, inte för att den
nettoexporterar.

**Fix — migrationssignalen = arbetskraftsgapet (0.10):** 0.9 räknar redan per stad och tick ett
arbetskraftsbehov (`need = Σ potential/productivity` över LÖNSAMMA sektorer) och ett utbud
(`L = pop × participation`). Gapet `gap = need − L` blir migrationens drivkraft:
- `gap > 0` → obesatta jobb → staden DRAR migranter.
- `gap < 0` → arbetslöshet/överbefolkning → staden DONERAR migranter.
- Signalen utjämnas via EMA (`smoothedGap`, samma `migrationSmoothing 0.02`) — jobb är
  ihållande, men EMA:t ger tröghet + determinism. `surplusThreshold 0` oförändrat (gap > 0 =
  attraktiv). Bevarande/trögt/golv/tier-tak oförändrat: utflytt (från negativt gap, ned till
  `minPopulation`) fördelas på positivt gap i proportion till gapet.

| Parameter | Värde | Roll |
|---|---|---|
| `naturalGrowthFloor` | 50 | Motor 1-broms: över detta pop-golv växer en stad naturligt bara medan `smoothedGap ≥ 0` (det finns jobb att växa in i). Under golvet växer den ändå (bootstrap). |

**Signal-bytet (kärnan):** Motor 2 läser `smoothedGap` när labor-modellen är på (all 0.7+-dynamik
via `createMapConfig`), annars `smoothedBalance` (0.7-fallback exakt bevarat). Gated bakom
`this.labor` → classic/testMode orört, **GreedyBot 78 691 orörd**. Ingen ny RNG (gapet räknas
från redan-deterministiska storheter: `potential` utan brus, pop, priser).

**Motor 1-bromsen (sekundär):** en fullt bemannad stad (negativt utjämnat gap) växer inte
"gratis" in i arbetslöshet — naturlig tillväxt kräver `gap ≥ 0` ELLER pop < `naturalGrowthFloor`.
Stänger kryphålet där en självförsörjande men jobbfattig by ändå kröp uppåt i pop.

**Varför inversionen försvinner:** en hub har omland + bruk (bryggeri) + byggnader + stor
pool-genomströmning → högt `need` → positivt gap → växer och drar folk. En liten timmerrik sub
har litet `need` → när dess pop passerat behovet blir gapet negativt → slutar svälla, börjar
donera. Emergent jämvikt: varje stad bär ungefär den pop dess sektorer kan sysselsätta
(`gap → 0`). Verifierat i testsvep: hub 100 → ~196 (marknadens folkrikaste), tre subbar 100 → ~72.

**Glut-lärdom (varför testerna bygger "riktiga" nav):** i ett litet slutet system självbegränsas
råproduktion av glut-grinden (0.9) — överproduktion pressar priset under `glutFloor × baspris` →
sektorn avbemannas → faller ur `need`. Ett bestående positivt gap kräver därför en SÄNKA
(export-rutt eller lokal konsumtion) som håller varan lönsam. Konsekvens: en stad som ska växa
till Town måste ha äkta arbetskraftsefterfrågan (omland + bruk med avsättning), inte bara folk.
De gamla 0.7-testerna (`tiers-require-trade`, `migration-couples-cities`) förlitade sig på
TRADE-driven tillväxt (råproducent med exportöverskott) → uppdaterade så navet har genuint behov
(spannmål 60 + öl 10) i stället för att bara nettoexportera.

### UI (mapView)
- Stadspanel: `👷 Sysselsättning` — indikator "söker folk ▲" / "full sysselsättning" /
  "överbefolkad ▼" (arbetskraft/behov/gap i dev-läget).
- Karta: en subtil ▲/▼ bredvid pop-siffran på städer som drar respektive tappar folk
  (migrationsriktning) — spelaren SER varför en stad växer.

### Tester (0.10, `migration.test.ts`)
- **test:hub-grows** (3 seeds): hub + 3 subbar, 3000 tick → hub > golvet OCH folkrikast i marknaden.
- **test:jobs-pull-migration**: subbarna EXPORTERAR (positivt saldo) men KRYMPER; hubben omfördelar
  (~0 saldo) men VÄXER → riktningen följer jobb, inte handel (exakt inversionen 0.10 fixar).
- **test:migration-conserves**: med `naturalRate = 0` är totalpop bevarad (nollsumma); golv & tier-tak hålls.
- **test:no-collapse**: jobbfattig granne planar ut på `minPopulation`, kollapsar aldrig till 0.
- **test:labor-migration-equilibrium**: efter inkörning litet gap + stabil pop (0.9+0.10 samverkar).
- **test:determinism**: samma seed → identisk pop-serie.
- Uppdaterade `tiers-require-trade` + `migration-couples-cities` (labor-driven). Full svit **128 gröna (23 filer)**.

### Kvarstående flaggade poster (sedan 0.8/0.9, ej i scope)
- **Distansskalad flödesfördröjning:** submarknadsflöden använder restid by↔hub men avgiften är
  distansoberoende — kandidat för geografisk friktion senare.
- **Dubbeldipp:** export bokförs som kredit vid avfärd + debit vid leverans; EMA döljer det men
  den råa handelsbalansen dippar två gånger per cykel.
- **Timmer-glut / efterfrågesänka:** timmer saknar en förädlings-/underhållssänka (bygg/underhåll
  som konsumerar timmer) → tenderar glut. Eget balanssteg i framtida prototyp.
- **`surplusThreshold` för gap:** behållen 0 (positivt gap = attraktiv). Justera bara om ett
  speltest visar för snabb/långsam omfördelning.

## 0.11 "Resurserna & Rikedomen" — M1: bredare ekonomi, rikedomsband, större karta

M1 breddar det ekonomiska innehållet (fler råvaror + högre-tier-varor) så ekonomin kan
provas på djupet. Determinismvakten hölls: **GreedyBot netWorth = 78691** oförändrad,
klassiskt läge byte-identiskt. Full svit **132 gröna (24 filer)**.

### Varor 4 → 11

Nya varor läggs EFTER `tools` i `GOODS` (determinism — index bevaras för gamla varor).

| Vara | Typ | Baspris | Källa |
|---|---|---|---|
| `grain` | råvara (mat) | 10 | gräsland |
| `timber` | råvara | 15 | skog |
| `fish` | råvara (mat) | 12 | kust |
| `stone` | råvara | 8 | överallt (mager i skog, rik i berg) |
| `ironOre` | råvara (ren förädlingsinput) | 18 | kullar/berg |
| `wool` | råvara (ren förädlingsinput) | 20 | gräsland/kullar |
| `salt` | råvara (nisch) | 40 | sällsynt, alltid rik |
| `beer` | förädlat (Town) | 30 | `grain →` raffinaderi |
| `cloth` | förädlat (Town) | 45 | `wool →` raffinaderi |
| `tools` | förädlat (City) | 50 | `steel →` raffinaderi |
| `steel` | förädlat (City) | 60 | `ironOre →` raffinaderi |

Förädlingskedjor (byggs ur omlandet i `foundCity`, `inputPerOutput = 2`, cap
`refineryCapacity = 3`, marginalgrindade i `refine()`): `grain→beer`, `wool→cloth`,
`ironOre→steel→tools`. **Berg-buggen fixad:** `RESOURCE_YIELD` ger `ironOre`/`stone`
(RÅVAROR), aldrig `tools` direkt — förädlade varor kommer ENBART ur raffinaderier.

### Efterfrågan (kartläge, `createMapConfig`)

`consumptionPerCapita`-override ovanpå klassisk konsumtion (bara kartläge):
`fish 0.05, stone 0.04, cloth 0.04, salt 0.02, steel 0.02`. `ironOre`/`wool` = **0**
(rena förädlingsinputs — konsumeras aldrig direkt).

> **Motorregel att minnas:** `updatePrices` sätter `target = base × clamp(desired/stock)`.
> En vara med konsumtion 0 → `desired = 0` → ALLA städer konvergerar mot samma golvpris →
> ingen spread → kan aldrig handlas (manuellt eller via rutt). Därför måste en testad
> fraktvara vara KONSUMERAD (kartan-H4 fraktar `grain`, inte `ironOre`).

Tier-låst efterfrågan generaliserad (`perCapita`): Village = mat/råvaror; Town låser upp
`beer`/`cloth`/`salt`; City låser upp `tools`/`steel`. Tier-lyft kräver tier-vara i lager
(`tierGoodStockForTier`: Town = beer/cloth/salt, City = tools/steel).

### Rikedomsband (`Tile.richness`, `map.ts`)

| Band | Multiplikator | Var |
|---|---|---|
| `mager` | 0.4 | enstaka sten i skog/gräsland |
| `normal` | 1.0 | gräsland-spannmål, kullar-malm/sten |
| `rik` | 2.0 | berg (malm/sten), salt överallt |

Viktad `TERRAIN_RESOURCES` (ersätter 1:1-mappning): berg = rik malm(4)/sten(3)/salt(0.3);
kullar = malm(3)/sten(3)/får(2) normal; skog = timmer(7)/mager sten(1); gräsland =
spannmål(6)/får(2)/mager sten(1)/rikt salt(0.3). `pickResource` väljer viktat och
förbrukar exakt ett `rng.next()`. `profileFromHinterland` viktar `yield × richness`.

### Karta & terräng

| Parameter | 0.6 | 0.11 | Roll |
|---|---|---|---|
| karta (fast) | 44×34 | **60×46** | plats för fler resurskluster |
| `mapSizing.baseArea` | 1236 | **2400** | skalad karta större |
| `mapSizing.perPlayerArea` | 260 | **480** | mer yta per spelare |
| `hillsFraction` | — | **0.1** | ny terräng: kullar (fristående malm/sten/får) |
| `mountainFraction` | 0.14 | 0.14 | rika malm-/stenkluster |
| `forestFraction` | 0.2 | 0.2 | timmerkluster |
| `waterFraction` | 0.28 | 0.28 | hav (större karta kan splittra i 2 hav) |

Blob-antal skalar med ytan (`areaScale = round(total / 1500)`). Ny terräng **hills**:
UI-färg `#9a9d5a`. Resursglyfer: 🌾 grain, 🐟 fish, 🪵 timber, 🪨 stone, ⛏ ironOre,
🐑 wool, 🧂 salt.

### Botens platsval (`FounderBot`, `valueOf`)

Effektivt varuvärde = `baspris × max(efterfrågan, 0.01)`, där en förädlingsbar råvara
ÄRVER sin slutvaras värde (`REFINES_TO`: grain→beer, ironOre→tools, wool→cloth). Så
malm-/ull-lägen värderas efter vad staden faktiskt SÄLJER, inte råvarans magra direktpris;
nischvaror (salt) nedviktas automatiskt. `WATER_BONUS = 0.35` (0.4+ tippade boten mot
låg-värda kustlägen och kraschade `geography` seed 2 — knivsegg, behållen 0.35).

### Test-omkalibreringar (ärliga, speglar den nya ekonomin)

- `stability`/`breathe`: scopar till AKTIVA varor (`consumptionPerCapita > 0`) — inerta
  förädlingsinputs pegar identiskt i alla städer och hör inte till den klassiska marknaden.
- `contested` `siteValue`: använder `valueOf`-modellen (speglar boten, som kommentaren lovar).
- `kartan` H4 `firstDeliveryTime`: fraktar `grain` (konsumerad → äkta spread) i stället för

## 0.15 "Landskapet" — upplösningsratt `k` (Steg 1: skalning, BYGGD)

**Kärna:** `mapResolution` (`k`) i `SimConfig`, default 1 = "exakt som idag" (bit-identiskt).
`createMapConfig(seed, { resolution: k })` sätter `config.mapResolution = k` och skalar hela
katalogen så en `k²`-finare karta beter sig **ekonomiskt identiskt**. `k` bärs på `GameMap`
(`resolution`) → de rena funktionerna (`profileFromHinterland`, `detourRatio`) självjusterar.
Endast den spelbara kartan (senare) + invariant-testerna sätter `k>1`. GreedyBot 78691 (kartlös)
+ classic-läget orörda.

### Skalningskatalogen (spec §3-4) — före/efter vid `k = 3`

| Fält | Kategori | k=1 | k=3 | Var |
|---|---|---|---|---|
| `founding.rangeRadius` | avstånd × k | 12 | 36 | `config.ts applyResolution` |
| `founding.exclusionRadius` | avstånd × k | 5 | 15 | do. |
| `founding.startExclusionRadius` | avstånd × k | 8 | 24 | do. |
| `founding.harvestRadius` | avstånd × k | 3 | 9 | do. |
| `freight.terrainStepCost.water` | per-steg ÷ k | 1 | 0.333 | do. |
| `freight.terrainStepCost.{plain,forest,hills,mountain}` | per-steg ÷ k | 2/3/3/6 | 0.667/1/1/2 | do. |
| `freight.terrainStepTime.*` | per-steg ÷ k | 1/1/2/2/3 | ÷3 | do. |
| `mapSizing.baseArea` (distance) | yta × k² | 9000 | 81000 | do. |
| `mapSizing.perPlayerArea` | yta × k² | 480 | 4320 | do. |
| `seaShape.largeLandmassMinCells` | yta × k² | 150 | 1350 | do. |
| `seaShape.coastFractionMin/Max` | kvot ÷ k | 0.2 / 0.55 | 0.067 / 0.183 | do. |
| `areaScale = round(total/1500)` | yta-normaliserad | `total/1500` | `total/(1500·k²)` | `map.ts generateMap/SeaMap` |
| `bumps = floor(total/120)` | yta-normaliserad | `total/120` | `total/(120·k²)` | `map.ts buildElevation` |
| `detourRatio` "stor ö" ≥ 80 | yta × k² | 80 | 720 | `map.ts detourRatio` (via `map.resolution`) |

**Skalar medvetet INTE:** `map.resourceDensity` (0.5 = per-cell-sannolikhet, × k² → >1 ogiltig),
`freight.fixedFee` (30), `routing.activationFee` (100), `routing.marginThreshold` (10),
`founding.cost` (5000) — alla per-resa/per-transaktion i pengar. Tidskonstanter
(`surplusWindow` 300, `buildTime` 20) k-invarianta by design (håller så länge per-steg-*tiden* ÷ k).
`minLargeIslandRoughness` (8) skalinvariant (`perim/√area`).

### Omlands-normaliseringen (spec §9 löst — skiv-cellkvot, inte ren ÷k²)

`profileFromHinterland` delar den råa omlandssumman med den **exakta hex-skiv-cellkvoten**
`A(R)/A(R₀)` (`A(n)=3n²+3n+1`, `R₀ = R/k`), INTE med `k²`. En skiva med cell-radie 9 rymmer
271 celler — inte `9×37=333` → ren ÷k² överkorrigerar ~19 % (mätt: k=3-produktion 0.81× utan
detta). Skiv-cellkvoten gör aggregatet **exakt** oförändrat och är förankrat (k=1 → `A(R)/A(R)=1`
→ bit-identiskt). `scoreSites` ärver via samma anrop.

### Baslinje (`npm run baseline`, `resolutionBaseline.ts`, 800 tickar, FounderBot 15k, seeds 1-5)

| k | cells | gen ms (medel) | sim ms/800t (medel) | grundade | netWorth (medel) |
|---|---|---|---|---|---|
| 1 | 9 520 | ~41 | ~92 | 2.0 | 76 519 |
| 3 | 85 261 | ~1 630 | ~3 550 | 2.0 | 21 771 |

**Grundningstempot är k-invariant** (2 städer i båda — kostnad i pengar, oskalad). netWorth-
divergensen (k=3 lägre, seed 1-2 → exakt 2000 = enbart restkassa) är **arkipelag-/hamnbrus**:
den finare kartan separerar städerna mer med hav, och `FounderBot` saknar hamn-byggheuristik
(känt "kvar"-läge från 0.13) → rutten blockeras → ingen handel. **Inte** en skalningsbugg —
skalningsmatematiken (frakt per verklig sträcka, omland aggregerat) är invariant, bevisat av
`test:resolution-invariant-freight` + `test:hinterland-density` på isolerade fall.

### Tester (`src/engine/__tests__/resolution.test.ts`, 5 st)

- `test:resolution-k1-identical` — k=1 (utelämnad ≡ resolution:1) ger bit-identisk karta cellvis.
- `test:catalog-scaling` — k=3 skalar varje katalogpost (× k / ÷ k / × k²) korrekt; per-resa-pengar orörda.
- `test:resolution-invariant-freight` (H0) — 10 verkliga steg kostar/tar lika lång tid vid k=1 (10 celler) och k=3 (30 celler à ⅓).
- `test:hinterland-density` — medel-omlandsvärde per läge k=3/k=1 ∈ [0.85, 1.15] (utan normalisering ~7×).
- `test:resolution-invariant-founding` — FounderBot på klassisk landkarta: grundar ±1 och total pop × 0.4-2.5 vid k=1 vs k=3.

### Steg 2 — organisk generering + mjuk rendering (BYGGD)

**Beslut (Samuel):** spelbar karta flippad till **k=3**; k=1 **bit-identiskt bevarat** (bäst
långsiktigt — regressionsnätet intakt). Det organiska UTSEENDET görs k-agnostiskt i RENDERING
(ingen test/data-churn); äkta gen-data-tillägg (extra fBm-oktaver) är GATEADE till k>1.

- **Generering (map.ts):** `buildArchipelagoElevation` får två extra hög-frekventa fBm-oktaver
  (`cell ≈ minDim/72` amp 0.13, `minDim/115` amp 0.07) **bara vid k>1** → flikigare kust på den
  finkorniga kartan; k=1 konsumerar ingen extra RNG → bit-identiskt. Ny ren funktion `riverPaths`
  spårar flodårorna som ordnade polylinjer (källa→mynning via lägsta-höjd-nedström) — ingen
  gen-ändring, används av både rendering och test.
- **Rendering (mapView.ts):** `HEX = BASE_HEX / k` (finkorniga celler ryms i samma pixelyta);
  `MARK = max(HEX, 9)` golv så städer/etiketter syns vid k=3 (MARK≡HEX vid k=1). **Statiskt
  terränglager** cachat till offscreen-canvas (renderas EN gång, blit per frame) — nyckeln till
  prestanda: annars ~85k hexpolygoner varje tick. Mjuk fyllning (hexar ×1.03 = sömlöst + seedad
  ljushets-jitter ±11 = organisk textur), kustceller blandade 28 % mot sand (mjuk strand),
  floder som slingrande kurvor (quadratic genom cellcentrum), **togglebart rutnät** (▦-knapp,
  dev), resursglyfer läsbara vid inzoomning. Blitt-lagret markeras smutsigt vid ny karta/toggle.
- **Verifierat i browsern:** k=3-kartan läses som ett landskap (ingen urskiljbar hexruta),
  organiska kuster/floder, städer synliga; sim kör smidigt i 4× (dag 0→180 på sekunder,
  rivalen handlar och växer 15k→16,7k). Kartgenerering ~engångs 1,6 s.
- **Fas-2-tester (`organic.test.ts`, 4 st):** `test:coastline-flikighet` (största ön roughness
  > 6 = ej cirkel), `test:rivers-meander` (k=2: längsta åra ≥ 5 celler, max sinuositet > 1.15),
  `test:terrain-coherence` (skog/kullar/berg-koherens > 0.6 = kluster ej brus), determinism.

### Kvar (framtida — utanför 0.15)

Bot-hamnheuristik (`FounderBot`/`RivalBot` bygger hamnar → jämnare arkipelag-ekonomi vid k=3),
ev. re-render-baserad skarp zoom (nu CSS-transform), legend-komprimering i smal vy. Klassiska
generatorn (`generateMap`) kvar som referens (avveckling = eget städjobb).

  `tools`, och TVINGAR leverans varje tick → mäter TRANSPORTTIDEN (land = full, vatten =
  `round(travelTime × 0.5)`) oberoende av varans marginal. Vatten-dominanströskeln 0.5 → 0.45
  (större karta kan splittra havet i två stora hav).
- `coastLocations`: absolut `> 0.5` → `> 0.4` OCH `> randomShare × 2`. Den rikare
  inlandsekonomin gör att vatten inte längre vinner en ren majoritet av lägena — boten tar
  typiskt ETT prime-kustläge + rika inlandslägen. Relativ preferens 0.467 vs blind 0.133 är
  fortsatt markant (tas bonusen bort → andelarna sammanfaller → testet fallerar, som avsett).

### Nya M1-tester (`resources.test.ts`, 4 st)

- **goods-integrity:** de 11 varorna är unika; alla config-GoodMaps (konsumtion, baspris,
  säsongsfas, `effectPerLevel`, `costs`-tripplar) täcker dem utan hål/NaN.
- **no-tools-from-rock:** ingen resursnods yield innehåller en förädlad vara; hela kartans
  omlandsprofil ger noll `beer`/`tools`/`cloth`/`steel` (de kräver raffinaderi).
- **richness:** bergnoder rikare i snitt än skogsnoder (`> 1.5`, rik-dominerat); salt sällsynt
  (färre än malm/sten) men varje saltnod alltid rik.

### UI (`mapGame.ts`) — grundnings-buggen (A) fixad

`previewSite`/`foundCity` visar och loggar kärnans FAKTISKA (skalade) kostnad via
`engine.foundingCostFor(PLAYER_ID)` i stället för platt `founding.cost` → spelarens klick
avvisas inte längre tyst när skalkostnaden överstiger kassan.

### Kvarstående (skjuts till M2)

- **Grundnings-flöde (bug B):** billigare submarknadskostnad (~0.4×) + mildare eskalering
  (~1.3) + kalibrerad startkassa så flödet blir "1 hub billigt → stabilisera mat+trä →
  1–2 submarknader snart". Är sammanflätat med `pacing`-testets AVSIKTLIGA stall (15k når
  inte 3 hubbar) → kräver submarknads-ekonomin och ett medvetet designbeslut (M2).
- **`FounderBotBase.decide`:** räknar fortfarande upp `foundings` på platt kostnad; bör räkna
  FAKTISKA egna städer + skalad kostnad (self-correcting mot tyst avvisning). Rör `pacing` →
  M2 tillsammans med submarknads-kostnaden.

## 0.12 "Sundet" — distansberoende frakt & arkipelag-karta (BYGGD)

> Spec: [`docs/prototyp-0.12-sundet-claude-code.md`](docs/prototyp-0.12-sundet-claude-code.md).
> Ersätter distansoberoende frakt (`fixedFee + perUnitFee×q`, platt restid) + `waterFactor`-
> boolean med **sträckkostnad**: väg beräknas över hexar (`findPath`, Dijkstra), terrängkostnad
> + restid per steg, vatten billigare per steg. Kartgeneratorn `generateSeaMap` bygger en
> **arkipelag** (0.12b-omtag efter speltest): ORGANISKT fBm-brus → MÅNGA stora öar av
> NATURLIGA, oregelbundna former (inga cirklar, ingen carvad kanal). Straiten uppstår
> naturligt mellan närliggande stora öar. **Gatad bakom NY opt `distance`** (ortogonal mot
> `dynamics`) — `createMapConfig(seed, { dynamics:true, distance:true })`. Så 0.4–0.11:s siffror
> + GreedyBot-vakten (78691) hålls, och submarket/pacing (dynamics UTAN distance) är orörda.

| Parameter | Värde | Roll |
|---|---|---|
| `terrainStepCost` | water 1 · plain 2 · forest 3 · hills 3 · mountain 6 | kostnad/steg (per lastenhet); vatten billigast, berg dyrast |
| `terrainStepTime` | water 1 · plain 1 · forest 2 · hills 2 · mountain 3 | restid/steg (kapitalbindning skalar med sträcka) |
| `freight.fixedFee` (rest) | 30 (ärvt) | liten fast lastnings-/hanteringsavgift kvar |
| `freight.distanceMode` | true (bara i `distance`) | slår på sträckkostnad; annars platt + waterFactor |
| `map.archetype` | `"seAsia"` | väljer `generateSeaMap` (arkipelag) i `resolveMap` |
| `map.waterFraction` | 0.66 | mycket hav → land fragmenterar i MÅNGA öar |
| fBm-oktaver (map.ts) | cell minDim/9,/16,/28,/46 · amp 1,.62,.36,.2 | organiska former; grundfrekvens vald för många separata öar |
| kant-avtoning | `1 − edge⁴·0.35` | svag → land koncentreras EJ till en central klump |
| `seaShape.minDetourRatio` | 1.2 | ≥1 kontrollerbart sund mellan de närmaste stora öarna |
| `seaShape.coastFractionMin/Max` | 0.2 / 0.55 | kustandel-intervall (arkipelag, ej en klump) |
| `seaShape.minLargeLandmasses` | 3 | ≥3 STORA öar krävs (av ~15–25 massor totalt) |
| `seaShape.largeLandmassMinCells` | 150 | cellgräns för "stor ö" |
| `seaShape.minLargeIslandRoughness` | 8 | medel-oregelbundenhet (omkrets/√yta); cirkel≈3.5 → bevisar naturlig form |
| `mapSizing.baseArea` (distance) | 9000 | mycket större (~112×85 för 1 spelare) vs 0.11 (2400) |
| `DETOUR_CAP` (map.ts) | 8 | tak på omvägskvot när sundet mellan två öar blockeras (disconnect) |

**Omvägskvot-definition (§4-anpassad, arkipelag):** bland de stora öarna (topp 6 ≥ 80 celler),
ta det NÄRMASTE paret (kortaste sjöväg mellan deras kuster); hitta trängsta hexen; blockera en
disk; om-vägen / ursprungsvägen = kvoten (cap 8 om blockering splittrar = äkta chokepoint mellan
två öar). Väst↔öst-varianten dog i öppen arkipelag (parallella vägar → kvot ≈ 1).

**Mätt (seeds 1–15, råa):** ~40 % ger ≥3 stora öar direkt; `generateBalancedSeaMap` regenererar
tills MÅNGA stora öar + naturlig form + ≥1 sund + kust klaras → balanserade kartor (seed 1–12)
fick 3–4 stora öar (storlek 150–2600), meanRoughness 13–20 (mycket organiskt), coast 0.32–0.37,
detour 1.5–3.0. Generering ~80 ms/karta. Fallback (omöjlig tröskel) → `attempts = maxRegenAttempts`.

**Öppna designfrågor (spec §8, ej lösta):** traverseringsregler för vatten, path-medveten
FounderBot-scoring i distansläge (kör kvar på `WATER_BONUS 0.35`), östorleksfördelning-tuning.
Vägar/tull/hamnar (§14) vilar på denna sträckkostnad.



## 0.13 "Hamnar" — sjöhandel kräver hamn, hamnstorlek = kapacitet (BYGGD, M1)

> Spec: [`docs/prototyp-0.13-hamnar-claude-code.md`](docs/prototyp-0.13-hamnar-claude-code.md).
> Bygger på 0.12:s path-modell. **Samuels beslut (2026-07-26): all sjö↔land-handel måste ske
> GENOM en hamn** — realiserat som en övergångsregel i pathfindern (findPath med `portHexes`):
> ett steg mellan VATTEN och LAND tillåts bara på en hex som bär en hamn (level≥1). Vatten↔
> vatten (segla) + land↔land (gå) är fria. Följd: en ö måste ha egen hamn för att lägga ut, och
> fastlandssidan (kust-submarknad / kusthub / relä-kustmarknad) måste ha en hamn för att ta emot;
> en INLANDShub behöver ingen egen hamn (nås via land från kusthamnen — Dijkstra hittar reläet).
> Fastland utan hamn men landförbundet → landväg (aldrig blockerad, §15); ö utan hamn → isolerad.
>
> **Gate:** ny ortogonal opt `createMapConfig(seed, { ports:true })` → `freight.portsRequired`.
> 0.12-tester (distance UTAN ports) = abstrakt sjö bevarad; classic/0.4–0.11 orörda; GreedyBot
> **78691 orörd**. UI kör `{ dynamics:true, distance:true, ports:true }`.

| Parameter | Värde | Roll |
|---|---|---|
| hamnkostnad (kaj/hamn/storhamn) | **3 000 / 8 000 / 20 000** | byggkostnad per storlek (0.3-investeringsväg, egen `PortState`) |
| hamn-byggtid | **20 tickar** | tickar innan hamnen/uppgraderingen ger effekt |
| kapacitetstak (kaj/hamn/storhamn) | **80 / 160 / 320** | sjö-laststorlek/leverans (min över ändpunkterna) |
| tier-gate | **kaj: village · hamn/storhamn: Town+** | dock/port kräver Town+; wharf fri |
| byggbarhet | **hasWaterAccess (kust ELLER flod)** | flodstad får bygga (framåtkompat), men river-hamn INERT tills navigerbara floder |
| sjö/land-batchkvot | **kaj 2× · hamn 4× · storhamn 8×** | land = `routing.deliveryVolume` (40); sjö = capacityByLevel |
| uppmätt marginalkvot sjö/land | _mäts vid speltest_ | 0.12:s per-steg-rabatt hålls mild → batchen (denna) är den stora spaken |

**Kapacitetsspaken (M1-val):** laststorlek/leverans (INTE samtidighet). `planDelivery` sätter
volymtaket per riktning: sjöled (path.waterSteps>0) → `capacityByLevel[min(portLevel) − 1]`,
annars 40. Path-cache + hamn-hex-cache invalideras när en hamn blir klar/uppgraderas (deterministiskt).

**Namn:** `wharf/dock/port` (identifierare) → **kaj / hamn / storhamn** (UI).

**Tester (`src/engine/__tests__/hamnar.test.ts`, 8):** sea-needs-ports, island-needs-ports (pure
findPath + motorintegration ö-sub↔hub via routePath), land-fallback, sea-to-land-through-port
(Samuels relä), port-tier-gate, sea-carries-more + port-capacity-throttles, gate-inert-utan-ports.
Hela sviten grön (156, 26 filer), build grön.

**Öppna designfrågor (spec §8, ej lösta i M1):** navigerbara floder i storlekar (Samuels
framtidsriktning — flod-hamn är byggbar men inert tills floder blir farbart vatten), samtidighets-
kapacitet som andra spak, hamn-pacing (tunas efter speltest), tull (egen milstolpe — 0.13 sätter
bara upp den ägda, gatade infrastrukturen). **Kvar M1-verifiering:** Samuels speltest (DoD §9).

## 0.14 "Kartvyn" — rektangulär projektion + kart-fokus + zoom (BYGGD)

> Spec: [`docs/prototyp-0.14-rektangeln-claude-code.md`](docs/prototyp-0.14-rektangeln-claude-code.md).
> Tre delar om samma vy: **(1) Rektangeln** — axial-romb → odd-r offset så kartan fyller rutan
> (tomma triangelhörn försvinner); ren refaktor men **alla kart-tester rebaselinas** (varje seed ger
> ny karta). **(2) Kartan som hjälte** — rensa gammal chrome (dubbla stats: global classic-topbar
> `50 000` vs kart-toolbar `15 000`; inaktuell "prototyp 0.3"-etikett), kartan blir standardvy + den
> dominerande ytan, sekundärpaneler ovanför/under. **(3) Zoom & panorering** — hjul/knappar/passa-in,
> lagom default. Del 2–3 = rent vy-state (INGEN motorpåverkan, inga tester). Classic + GreedyBot 78691 orörda.

| Parameter | Värde | Roll |
|---|---|---|
| offset-paritet | **odd-r** (udda rad +0,5 hex) | kartans publika koordinatkonvention (Del 1) |
| mapSizing (baseArea/perPlayerArea) | **oförändrad** | rebaseline höll utan omkalibrering (kart-fraktioner intakta) |
| seaShape-trösklar | **oförändrade** | sundet/detour/kust-tester gröna mot ny form utan justering |
| zoom-clamp | **min = "passa in", max = max(fit×8, 3)** | kan aldrig zooma ut förbi hela kartan; pixelated vid inzoom |
| zoom default | **fit-to-view (hela kartan)** | viewporten får kartans aspect-ratio → fyller kolumnbredden |

**Del 1 (map.ts):** `OFFSET_DIRS` (paritetstabell) ersätter `HEX_DIRS`; `offsetToCube`/`cubeToOffset`
(odd-r) driver `neighbors`/`hexDistance` (kub-avstånd) + `findPath`/`growBlob` (inline paritetsdeltas).
Ny publik projektion `offsetToPixel`/`pixelToOffset` (px=√3·size·(col+0,5·(row&1)), py=1,5·size·row);
`axialToPixel`/`pixelToAxial` behålls som linjära hjälpare (hex-ring-riktningsvektorer + kub-avrundning).

**Nya tester (kartan.test.ts §4):** test:map-fills-rectangle, test:offset-neighbors (kub-bijektion +
korsvalidering mot hexDistance), test:distance-preserved, test:click-round-trip. **Rebaseline utfall:**
endast 2 sviter behövde röras — kartan (hexgeometri: axial-deltas → offset-grannar) + geography
(FounderBot-edge mot Random föll från ~100 % → ~72 % head-to-head på ny geometri; per-seed-vakten
[1,2,3,7,42]=alla ersatt av ärlig AGGREGATmätning över seeds 1–12: högre medel+median, majoritet av
möten, går aldrig back). Övriga kart-sviter (mapgen/resources/coastLocations/contested/sundet/hamnar/
tiers/submarket/pacing/migration) gröna UTAN ändring → BFS-baserade mått är konventionsokänsliga.

**Del 2–3 (UI, rent vy):** index.html versionsetiketter uppdaterade (0.3/0.5 → 0.14); main.ts startar i
kartläge (`switchView(true)`); CSS döljer global `.stats` i kartläge (dödar dubbla stats). Zoom = CSS-
transform (väg (a)) på en `.mv-stage` (canvas + floats) i overflow-gömd viewport; hit-test via
`canvas.getBoundingClientRect()` är redan zoom/pan-medveten (ingen manuell avräkning). Determinism intakt:
GreedyBot 78691 + classic orörda. **154 tester gröna** (geography 7→2, kartan hexgeometri 2→5; nettosumma).


## 0.16 "Kolonierna" — städer som byggda strukturer (M1, BYGGD)

Pivot: en stad föds **tom** (bara basmat); produktionen härleds varje tick ur **placerade, typade
byggnader** (§9). Gate `{colony}` (ortogonal, som `distance`/`ports`, kräver `dynamics`). Utan gaten =
0.15 bit-identiskt. Kalibrerat vid **k=1** (deterministiskt), spelat vid **k=3**. GreedyBot 78691 +
classic kartlösa → orörda.

| Parameter (`config.colony`) | Värde (k=1) | Roll |
|---|---|---|
| `baseFood` / `baseFoodGood` | **4 grain/tick** | gratis grace-mat; < bys matbehov (pop 80 × 0,1 = 8) → import KRÄVS (§8) |
| `buildableRadiusByTier` | **village 3 · town 4 · city 5** (× k) | stadens byggbara radie (växer milt m. tier, §14) |
| `extractionRadius` (ρ0) | **2** (× k) | bas-extraktionsradie; ρ(ℓ) = ρ0 × radiusFactor(ℓ) |
| `radiusFactorByLevel` | **[1, 1.5, 2]** | R = 2/3/4 per nivå (k=1); vald så heltalsradien FAKTISKT växer |
| `rateFactorByLevel` | **[1, 1.7, 2.6]** | primär uppgraderingsspak (mer per täckt hex) |
| `extractorCosts` | **[1200, 3000, 7000]** | bygg + uppgradering per nivå |
| `refinerCosts` | **[1600, 4000, 9000]** | förädling dyrare än extraktor |
| `buildTime` | **20** | som produktionsbyggnader (0.3) |
| `refinerInputPerOutput` / `refinerCapacityByLevel` | **2** / **[8, 16, 26]** | förädling: input→output, kapacitet/tick per nivå |
| `dividendShare` | **0.5** | utdelning på absorberad extraktion (återbruk 0.3:s no-money-printer) |

**Extraktionsformel (§6):** `out(b) = rateFactor(ℓ) · norm · Σ_claimade RESOURCE_YIELD[res]·richness · laborFactor`.
`norm = A(R/k)/A(R)`, `A(n)=3n²+3n+1` (exakt skiv-cellkvot, samma försoningskontrakt som 0.15). Förankrat:
k=1 → norm=1 (referens exakt). Katalogen är heltalsvänlig (ρ0·radiusFactor ∈ ℤ, ×k delbart) → R/k heltal
→ en åder ger EXAKT samma total vid k=1/k=3 (H2, area-förankrat). **Claim (§14 default):** en nod-hex
skördas av NÄRMASTE samma-typ-byggnad (tie-break byggnads-id) → "placera en till för att täcka mer" är
meningsfullt.

**Kinds:** extraktorer woodCutter→timber, ironMiner→ironOre, quarry→stone, farm→grain, fishery→fish;
förädling brewery (grain→beer), smelter (ironOre→steel), workshop (steel→tools). Typ ⇒ fast mål-resurs.

**Mjuk labor-grind (§7, H3):** varje byggnad foldas in i 0.9:s `potential` som en sektor; underbemanning
stryper `output` (laborFactor < 1) — en överbyggd stad svälter på arbetskraft av sig själv. Ingen hård
blockering. Boten (FounderBotBase.colonyStep) bygger bara medan `employment.gap < 0` (arbetskraftsslack).

**Bot-heuristik (§10, KRÄVS för grön svit):** efter grundandet placerar boten den högst värderade matchande
extraktorn på rikaste täckta noden inom byggbar radie → matchande förädling → uppgradering medan slack
finns. Deterministisk (ingen engine-RNG). Gatad på `ctx.colony` → FounderBot/RivalBot bit-identiska i 0.4–0.15.

**Nya tester (13):** engine/__tests__/colony.test.ts (9): colony-starts-empty, colony-gate-inert,
extractor-yields-from-node, upgrade-raises-rate-and-radius, extraction-k-anchored, multi-hex-node-area-
invariant, soft-labor-cap, food-import-sustains-colony. bots/__tests__/colonyBot.test.ts (4): bot-builds-
and-earns (FounderBot seed 1–3 + RivalBot i colony-läge, netWorth > startkapital). **Handgjorda resurskartor
injiceras via `createEngine(cfg, mapOverride)`** (som sundet/hamnar pure-findPath). Hela 0.15-sviten grön via
gaten; **176 tester gröna** (163 + 13); typecheck + build gröna; GreedyBot 78691 orörd.

**UI (mapGame/mapView):** spelbar karta `{ dynamics, distance, ports, colony, k:3 }`. City-panel: byggpalett
(8 typer + kostnad), lista m. uppgradering + extraktion/tick, 👷 sysselsättning, tier-progress. Place-läge:
välj typ → klicka ruta inom byggbar radie (blå ring + grön/röd hover-validitet). Byggnads-glyfer + nivå-
punkter + bygg-ring på kartan. Verifierat i browsern (0.16, k=3-landskap, grunda→välj→palett→place-läge;
placeringsvalidering körd — "Kan inte bygga på hav" avvisning).

### Kvar (utanför 0.16 M1)
- **M2:** nöjdhetsbyggnad (→ naturalRate-boost) + handelsbyggnad + node-storleksvarianter.
- **M3:** terräng-beroende gröda-effektivitet (farm) + node-depletion.
- Dedikerad node-klustringsprocess (§5): M1 återanvänder befintliga terräng-blob-kluster som ådror (karta
  oförändrad i colony-läge → gate-inert trivialt). Samuels speltest (DoD §16) kvarstår.



