# The Merchant's Reach — Prototyp 0.15 "Landskapet"
## Spec för Claude Code

> **Namn provisoriskt** ("Landskapet" = kartan ska läsas som ett landskap, inte ett bräde).
> Byt gärna.
>
> **Tema:** göra den spelbara kartan **finkornigare och mer organisk** — förebild County of
> Fortune, där rutnätet aldrig syns. En ratt `k` (upplösning) delar hexen i mindre celler; en
> andra fas gör genereringen organisk (slingrande floder, mjuk rendering, resurser som följer
> terräng). Källa: [`docs/finkornig-organisk-karta-findings.md`](finkornig-organisk-karta-findings.md)
> (full skalningskatalog med exakta fält finns där — följ den till punkt och pricka).
>
> **Kontext:** den spelbara kartan =
> `createMapConfig(seed, { dynamics:true, distance:true, ports:true })` → `generateSeaMap`
> (arkipelag, fBm-höjd), `mapSizing.baseArea = 9000`, `waterFraction 0.66`. Rutorna är stora
> nog att kartan läses som ett bräde. Vid `k=3` delas hexens kantlängd i tre → `~9×` fler
> celler per ytenhet → landskap i stället för rutnät. Den klassiska generatorn (`generateMap`,
> radiella höjdbulor) **behålls** — den driver de äldre kart-testerna och alla icke-distans-
> lägen; att avveckla den är ett eget städjobb.
>
> **Kärnan:** inför `mapResolution` (`k`) som **explicit config-parameter**, default `1` =
> "exakt som idag". `k` appliceras på **EN plats** (`resolveMap`): skala `width/height` för
> fast karta, `baseArea × k²` för `mapSizing`. Bara (a) den spelbara kartan (`mapGame.ts`) och
> (b) de nya invariant-testerna sätter `k=3`.
>
> **Karaktär:** en **refaktor + visuell** milstolpe, **INGEN mekanikändring**. Kartan får se
> annorlunda ut och ha fler celler, men ekonomin, botarnas val och fraktkostnaderna ska bete
> sig som förut. **Ändras det ekonomiska beteendet är det en bugg, inte ett resultat.** Grov
> balans, inga nya spelrattar. **Bygg INGEN kod på detta dokument i detta pass** (leverans =
> spec). Koden byggs efter granskning.
>
> **Beroende:** bygger på 0.13 "Hamnar" + 0.14 "Kartvyn" (kartan är redan standardvy med
> zoom/pan). Ingen milstolpe beror på 0.15 mekaniskt — men **0.16 "Kolonierna" förutsätter den
> fina kartan** för att tile-placering ska kännas som val av *plats*. Bygg 0.15 grönt först.

---

## 0. Vad ändras — och vad ändras INTE

- **Ändras:** kartans **cellantal** (finare rutnät vid `k>1`), var resurser hamnar (fas 2),
  hur kartan renderas (mjukare, utan synliga cellkanter). Vid `k>1` konsumerar generatorn RNG
  annorlunda → **samma seed vid `k=1` och `k=3` ger INTE identiska kartor** (väntat).
- **Ändras INTE:** ekonomin, prissättningen, botarnas beslutsmodell, fraktkostnaden **per
  verklig sträcka**, tier-timingen. `k=1` ger **bit-identiska kartor** mot idag. GreedyBot-
  vakten (**netWorth 78691**, kartlös) och classic-läget (kartlöst) är oberörda.
- **Uttryckligen utanför scope (föreslå ej):** grödolämplighet, terrängbaserad fraktkostnad,
  maxTier-som-funktion-av-geografi, **multi-hex-noder** (de är en mekanikändring → 0.16),
  nod-depletion.

---

## 1. En ratt `k`, default 1

- `mapResolution` (`k`): heltal ≥ 1. `k` = hur många gånger hexens kantlängd delas → `k=3`
  ≈ `9×` fler celler per ytenhet.
- **`k = 1` betyder "exakt som idag".** Hela den befintliga sviten anropar `createMapConfig`
  utan `k` → `k=1` → bit-identiska kartor → **grön per konstruktion**.
- `k` appliceras på **EN plats** — där kartan materialiseras (`resolveMap`): skala
  `width/height` för fast karta, `baseArea × k²` för `mapSizing`.

**Kärnhypotes H0 (finare utan att förändra):** kartan kan bli `9×` finare och organisk utan
att en enda ekonomisk siffra rör sig — bevisat av att `k=3` beter sig ekonomiskt som `k=1`
över en fix seed-uppsättning. `test:resolution-invariant-freight` + `-founding`.

---

## 2. De tre skalningsreglerna

Hela buggrisken är att blanda ihop dessa tre. Inget test fångar det automatiskt → den
handgjorda katalogen (§3) är facit.

| Kategori | Skalning | Intuition |
| --- | --- | --- |
| **Avstånd/radier** (mätt i hexsteg) | **× k** | Samma verkliga sträcka = fler, mindre rutor |
| **Per-steg-kostnader** (pris/tid per hex) | **÷ k** | Samma resa går över `k×` fler rutor |
| **Ytbaserade** (räknar celler i ett område) | **× k²** | En yta har `k²` fler rutor |

---

## 3. Skalningskatalogen

Exakta fält (från findings-dokumentet — **den är den bindande listan**):

- **Avstånd/radier → × k:** `founding.rangeRadius` (12), `exclusionRadius` (5),
  `startExclusionRadius` (8), `harvestRadius` (3). (`hexDistance`/`neighbors`/BFS är
  cellbaserade → auto-skalar.)
- **Per-steg-kostnader → ÷ k:** `freight.terrainStepCost` `{water:1,plain:2,forest:3,hills:3,
  mountain:6}`, `freight.terrainStepTime` `{water:1,plain:1,forest:2,hills:2,mountain:3}`
  (enda äkta per-steg-storheterna; används bara i distansläge via `findPath`/`pathFor`).
- **Ytbaserade → × k²:** `mapSizing.baseArea` (2400 classic / 9000 distance),
  `mapSizing.perPlayerArea` (480), `seaShape.largeLandmassMinCells` (150), **och den
  hårdkodade `>= 80` i `detourRatio`** ([map.ts](../src/engine/map.ts)) — odöpt/inbäddad,
  lätt att missa.

---

## 4. Fynd som INTE passar en kategori (de viktigaste)

1. **`resourceDensity: 0.5` är en per-cell-sannolikhet, inte en yta.** `× k²` → `> 1`
   (ogiltig). **Rörs INTE.** Den verkliga inflationen sitter i summeringen (punkt 2).
2. **`profileFromHinterland` — den primära `k²`-fällan, helt utan normalisering idag.**
   Summerar `RESOURCE_YIELD[res][g] × richness` rått över omlandet. `harvestRadius × k` →
   `~k²` fler celler → `~k²` fler noder → **`k²` gånger fetare stad** (production skenar,
   tiers rusar). **Fix:** vikta summan `× 1/k²`, **förankrat så `k=1` är exakt identiskt**.
   `RESOURCE_YIELD`-värdena + `richness`-banden (0.4/1/2) står **still**. **Samma
   normalisering måste ärvas av `scoreSites`** (annars driver `minStartScore`/`maxScoreRatio`
   iväg).
3. **`areaScale = round(total/1500)` och `bumps = floor(total/120)` härleder ANTAL ur råa
   celler.** `total × k²` → blob-*antalet* × k² medan celler-per-blob hålls konstant →
   klustren krymper i yta (tvärtemot "kluster lika stora i yta"). **Fix:** normalisera
   `total → total/k²` i just dessa uttryck.
4. **`coastFraction` är en 1D/2D-kvot → skalar ÷ k.** Kustceller (∝ kustlinje) / landceller
   (∝ yta) ⇒ vid `k=3` blir andelen `~⅓`. `seaShape.coastFractionMin/Max` (0.2/0.55) faller
   sannolikt i permanent fallback vid `k=3`. **Fix:** `÷ k` på trösklarna (minsta ingrepp)
   eller omdefiniera måttet. **Kontrast:** `roughness = perimeter/√area` är skalinvariant →
   `minLargeIslandRoughness: 8` är säker.
5. **`submarketFlowTime` (icke-distansläge) = `hexDistance × waterFactor`** — ett hexavstånd
   använt SOM restid → × k. Samma gäller `travel()`-fallbacken. **Scope-beslut:**
   submarket/pacing kör dynamics utan distance och rensar oftast kartan → ligger **troligen
   utanför** k-scope, men det måste sägas uttryckligen (öppen fråga §9).
6. **`fixedFee` (30), `activationFee` (100), `marginThreshold` (10) skalar KORREKT INTE.**
   Per-resa/per-transaktion i pengar. Flaggade så ingen "råkar" skala dem.
7. **Tidskonstanter (`surplusWindow` 300, `buildTime` 20, stability-testets "500 tickar") är
   k-invarianta by design** — men bara om per-steg-*tiden* `÷ k` håller (punkt 5). Om
   restiden inflateras förskjuts tier-timingen.

---

## 5. Fasordning (en commit per steg)

- **Steg 0 — Baslinje.** Kör fraktscenarier + FounderBot över ≥10 fixa seeds, mät ticktid för
  en full ekonomirunda på en referensseed, skriv allt i TUNING.md. Facit för resten.
  (`runScenario` + FounderBot/harness finns; ticktids-mätning + samlad frakt-körning byggs som
  litet headless node-verktyg.)
- **Steg 1 — Upplösning.** Ren skalning enligt katalogen (§3–§4), i EN commit, ingen
  finjustering. Verifiera mot baslinjen.
- **Steg 2 — Organisk generering + rendering.** Först när Steg 1 är grönt. Får ändra hur
  kartan SER UT och var resurser hamnar, **inte** hur något prissätts. Fler brusoktaver,
  slingrande (seedade) floder, resurskluster lika stora i yta, mjuk rendering utan synliga
  cellkanter, togglebart rutnät, seedad dekor-jitter.

---

## 6. Determinism & regressionsskydd

- **`k=1` = exakt dagens tal.** Hela befintliga sviten anropar utan `k` → bit-identiskt.
  **GreedyBot-vakten (78691)** kartlös → orörd. Classic-läget kartlöst → orört.
- **Normaliseringen förankras vid `k=1`:** varje `× 1/k²` / `× k` / `÷ k` ger identiskt
  resultat vid `k=1` (multiplicera med 1). Ingen befintlig karta ändras.
- **Ingen ny RNG-läcka:** `k` påverkar bara cellantal + normaliseringsvikter, inte
  RNG-strömmens *ordning* (utöver att fler celler naturligt konsumerar fler `rng.next()` vid
  `k>1` — väntat, aldrig jämfört mot `k=1` cellvis).
- **Bygg per delmoment, committa var för sig** (Steg 0 → 1 → 2), grön svit emellan.

---

## 7. Tester (namngivna)

Nya tester jämför "gammal karta (`k=1`)" mot "finare karta (`k=3`)" och bevisar **ekonomisk**
likhet — inte cellinnehåll (kartorna skiljer sig; jämför statistik/ekonomi):

- **`test:resolution-invariant-freight`** (H0, KÄRNA) — fraktkostnad/restid per verklig
  sträcka lika vid `k=1` och `k=3` (inom tolerans) över fixa seeds.
- **`test:resolution-invariant-founding`** (H0) — FounderBot grundar likvärdigt (antal,
  timing, ekonomi) vid `k=1` och `k=3`.
- **`test:hinterland-density`** — omlandets resursvärde per stad är **aggregerat** oförändrat
  vid `k=3` (bevisar `1/k²`-normaliseringen; per-cell jämförs ALDRIG).
- **`test:tier-progression-invariant`** — tier-lyftens timing oförändrad (per-steg-tid `÷ k`
  håller).
- **Fas 2:** `test:coastline-flikighet`, `test:rivers-meander` (spåra `downstream` källa→
  mynning), `test:terrain-coherence`.
- **Hela gamla sviten grön** via `k=1`, **GreedyBot 78691 orörd**, determinism per seed intakt.

---

## 8. UI / rendering

- **Mjuk rendering:** rita landskapet utan synliga cellkanter (t.ex. terräng-utfyllnad +
  kustlinje-utjämning), **togglebart rutnät** (dev/debug), seedad dekor-jitter så inget ser
  stämplat ut.
- **Zoom/pan (0.14) räcker** för att navigera den finare kartan — ingen ny vy-kod krävs, men
  verifiera prestanda vid `~9×` celler (rendering + första-access-Dijkstra).
- **Klarhetskrav:** fem seeds i rad utan att kunna peka ut hexrutnätet (utan överlägg).

---

## 9. Medvetet öppna frågor (lös vid bygget)

- **Normaliseringsförankring:** OK att formulera omlands-/score-normaliseringen som `× 1/k²`,
  förankrad så `k=1` är exakt oförändrat? (Rekommenderat: ja.)
- **`coastFraction`-trösklar:** `÷ k` (minsta ingrepp) eller omdefiniera måttet till
  kust-per-kustlinjelängd?
- **Platt-lägets restid** (`submarketFlowTime`/`travel()`): bekräfta att den ligger **utanför**
  k-scope (submarket/pacing rensar oftast kartan).
- **Startvärde `k`:** `k = 3` för den spelbara kartan, eller börja på `k = 2` och känna efter?
  (0.16 motiverar `k = 3` — se den speccen.)

---

## 10. Definition of done

- **Mekaniskt:** baslinjesiffrorna (§5 Steg 0) återskapade inom tolerans; **GreedyBot-vakten
  orörd**; determinism intakt; `k=1` bit-identiskt; ticktid dokumenterad.
- **Visuellt:** fem seeds i rad utan urskiljbart hexrutnät (utan överlägg).
- **Speltest (Samuel):** kartan läses som ett **landskap**; placering känns som val av *plats*,
  inte *ruta*; ekonomin spelar likadant (ett "nej" här är en **bugg** att jaga); "en runda till?"
- **TUNING.md 0.15-sektion:** `k`-värdet, hela skalningskatalogen med **före/efter-värden**,
  ticktider, flikighetströskeln, flodmeander-tröskeln.

---

## 11. Utanför scope

Grödolämplighet, terrängbaserad fraktkostnad, maxTier-som-funktion-av-geografi, **multi-hex-
noder** (→ 0.16), nod-depletion, avveckling av den klassiska generatorn (eget städjobb),
path-medveten bot-omskrivning. 0.15 gör kartan **finkornig och organisk utan att röra
ekonomin** — inget mer.

---
*Skapad 2026-08-05. Kedja: speldesign v0.1 → … → 0.13 (Hamnar) → 0.14 (Kartvyn) → denna (0.15,
finkornig/organisk karta). Nästa: 0.16 "Kolonierna" (förutsätter denna). Källa: findings-
dokumentet + chatt-tråd (parkerad i repo-minnet).*
