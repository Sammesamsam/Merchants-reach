# The Merchant's Reach — Prototyp 0.16 "Kolonierna"
## Spec för Claude Code

> **Namn provisoriskt** ("Kolonierna" = expansion via grundade städer som samlar resurser).
> Byt gärna (alt: "Byggmästaren" — spelarrollen).
>
> **Tema:** en **pivot i klass med 0.2**. Städer föds ~**tomma**; spelaren går in i staden
> ("city mode"), zoomar in och **placerar typade byggnader** som extraherar råvaror ur noder,
> förädlar dem, och (senare) försörjer befolkningen. Du bygger upp en hemstad, grundar sedan
> avlägsna kolonier *för att* nå resurser du inte når hemifrån, och **handeln mellan dina egna
> städer** blir spelets motor.
>
> **Kontext:** idag är en stad **passiv och auto-genererad**. `foundCity` läser omlandet EN
> gång ([map.ts](../src/engine/map.ts) `profileFromHinterland`) och sätter statisk
> basproduktion + auto-byggda refinerier ([engine.ts](../src/engine/engine.ts) `foundCity`).
> Det enda spelardrivna byggandet är 0.3-investeringar: en abstrakt `BuildingState` per
> `(stad, vara)`, nivå 1–3, utan placering eller typ. Kolonimodellen vänder på detta:
> produktionen blir **härledd ur placerade, typade byggnader** i stället för given vid
> grundandet.
>
> **Kärnan:** ny gate `{colony}` (ortogonal, som `{distance}`/`{ports}`). I colony-läge:
> generaliserad `BuildingState` (typad + placerad + id-nycklad), stadens **byggbara radie**,
> per-byggnads **extraktionsradie**, **multi-hex-noder** (mätta i yta), **mjuk
> arbetskraftsgrind** och **matimport** via den befintliga marknaden. `foundCity` slutar
> auto-producera.
>
> **Karaktär:** en **medveten mekanikpivot**, helt bakom gaten så 0.15 + hela sviten + botarna
> är orörda. Grov balans, runda tal. **Bygg INGEN kod på detta dokument i detta pass**
> (leverans = spec). Koden byggs efter granskning, milstolpe **efter 0.15**.
>
> **Beroende:** **0.15 "Landskapet" måste vara byggt först.** Den fina kartan (`k=3`) är det
> som gör tile-placering meningsfull (radie `harvestRadius × 3 = 9` ger en placeringsduk;
> multi-hex-ådror läses som landskap). **Kalibrera colony vid `k=1`** (deterministiska tester),
> **spela vid `k=3`** — samma disciplin som 0.15. GreedyBot-vakten (**78691**, kartlös) +
> classic (kartlöst) orörda.

---

## 0. Sekvensering & vad som ändras mot dagens modell

- **Dagens auto-omlandsmodell bevaras utanför gaten:** utan `{colony}` sätter `foundCity`
  fortfarande `profileFromHinterland`-produktion + auto-refinerier → 0.15-tester, pacing,
  migration, submarket, sundet, hamnar **orörda**.
- **I colony-läge föds staden tom:** ingen statisk `cfg.production`, inga auto-refinerier.
  Produktionen räknas **varje tick** ur placerade byggnader (§6/§9).
- **`k²`-fällan flyttar hit:** 0.15 normaliserade `profileFromHinterland` med `× 1/k²`; i
  colony-läge är den borta → **samma `× 1/k²` måste omsluta per-byggnad-extraktionen** (§6).
- **Den spelbara kartan blir** `{ dynamics, distance, ports, colony, k:3 }` — gates staplar
  (etablerat mönster).

---

## 1. Gate `{colony}`

- Ny opt i `createMapConfig(seed, { dynamics, distance, ports, colony, k })`. `{colony:true}`
  sätter en `ColonyConfig` och slår om `foundCity`/produktion till byggnadsdriven modell.
- Kräver `dynamics` (labor/tiers/growth). Inert utan `{colony}` → 0.4–0.15 + classic orörda.
- **Determinismvakterna är kartlösa** → per automatik orörda.

---

## 2. Kärnloopen (hela hypotesen)

```
mat-import → befolkning ↑ → arbetskraft L = pop × participation ↑
          → fler/högre extraktorer kan bemannas → råvara + förädlat ↑
          → handel → mat & kapital till nästa koloni
```

**Kärnhypotes:** att göra staden till en **byggd** struktur (extrahera → förädla → försörja)
gör **expansion** till spelets motor — du grundar en avlägsen koloni *för att* dess mark bär
en åder du inte når hemifrån, och tvingas bygga matlogistik dit. Struktur, inte mikrohandel.

---

## 3. Datamodell: generaliserad `BuildingState`

Dagens `BuildingState` är nycklad per `(cityId, good)` (en per stad+vara). Kolonin kräver
**typade, placerade, id-nycklade** byggnader, **flera av samma typ** tillåtna:

```ts
type BuildingKind =
  | "woodCutter"   // → timber
  | "ironMiner"    // → ironOre
  | "quarry"       // → stone
  | "farm"         // → grain   (senare: terräng-effektivitet)
  | "fishery"      // → fish    (kustnära)
  | "brewery"      // grain   → beer   (förädling)
  | "smelter"      // ironOre → steel
  | "workshop";    // steel   → tools
  // Senare faser (§15): satisfaction, trade. (port finns redan som PortState 0.13.)

interface ColonyBuilding {
  id: string;                     // unik instans (EJ per good)
  cityId: string;
  ownerId: string;
  kind: BuildingKind;             // ⇒ fast mål-resurs/-förädling, ej valbar parameter
  pos: { x: number; y: number };  // placerad hex inom stadens byggbara radie
  level: number;                  // effektiv nivå (0 = första bygget ej klart)
  pendingLevel: number;
  buildTicksRemaining: number;
}
```

- **Byggnadstyp ⇒ resurs.** En `woodCutter` extraherar bara timmer; placerad utan timmer-nod i
  radien ger den `0`. Geografi tvingar rätt byggnad på rätt plats.
- **Hamnmodellen (0.13 `PortState`) är mallen** för build/upgrade-actions, byggtid, ägande —
  återanvänder `trader.cash` + `foundedBy`, **ingen ny ägarprimitiv**.
- **Nya actions:** `buildColonyBuilding` (stad, kind, pos, owner) + `upgradeColonyBuilding`
  (buildingId, owner). Validerar ägande, radie, kostnad; ogiltig = ren no-op (tyst avvisning
  aldrig via fel kostnad — dela kostnadsfunktion som `foundingCostFor`, 0.11-läxan).

---

## 4. Spatial modell: byggbar radie + extraktionsradie

- **City mode:** UI zoomar in på staden (0.14:s zoom/pan finns). Staden har en **byggbar
  radie** (territorium) runt centrum — där får byggnader placeras.
- **Varje extraktor har en egen extraktionsradie** och skördar alla **matchande** nod-hexar
  inom den. En byggnad med räckvidd täcker naturligt **flera hexar av en multi-hex-nod** — det
  är *räckvidd*, inte en gruva per ruta. Placeringen blir ett pussel: sikta så byggnaden täcker
  så mycket av ådern som möjligt.
- **Båda radierna är distansmått → `× k`** (0.15-katalogen). `harvestRadius = 3` omtolkas i
  colony-läge till stadens **byggbara radie** (auto-produktionen den drev är borta).

---

## 5. Multi-hex-noder — uttryckta i YTA, inte cellantal

- **Stor nod = kluster av angränsande celler** av samma resurs (en åder), med `richness` och en
  storlek mätt i **yta**. En 4-cellers åder vid `k=1` blir en `~36`-cellers åder vid `k=3` som
  representerar **samma verkliga yta**.
- **Nodgenereringen blir en klustringsprocess** (så en nod till en mål-*yta*), som **ersätter**
  den platta per-cell-`resourceDensity`-rullningen. Processen är själv area-förankrad (som
  0.15:s `areaScale`/`bumps`-fixar) och förbrukar RNG deterministiskt (fast ordning).
- **Sinar EJ.** Ändlig reserv (depletion) är uttryckligen en **senare** milstolpe (§17).
- **Metaller vanligare i berg, svaga sten-/metallnoder på annat håll:** styrs av `richness` per
  terräng i `TERRAIN_RESOURCES` (finns: berg = rik malm/sten, kullar = måttlig, skog/slätt =
  mager sten). Klustringen ärver terrängviktningen.

---

## 6. Extraktionsformeln (area-normaliserad, `k`-säker)

För en extraktor `b` av typ `T` (→ resurs `res(T)`), på hex `p`, nivå `ℓ`:

```
extraktionsradie:  ρ(ℓ) = ρ0(T) · radiusFactor(ℓ) · k
täckta nod-hexar:  H = { h : hexDistance(p,h) ≤ ρ(ℓ)  ∧  tile[h].resource == res(T)
                            ∧  h ej "claimad" av annan byggnad av samma typ }
råsumma:           S = Σ_{h ∈ H}  RESOURCE_YIELD[res(T)] · richness[h]
extraktion/tick:   out(b) = rateFactor(ℓ) · (1/k²) · S · laborFactor(city, res(T))
```

- **`(1/k²)`** = samma försoningskontrakt som 0.15, nu på per-byggnad-summan. **Förankrat så
  `k=1` = referens.**
- **`richness` inuti summan** ⇒ en rik nod är bättre på **varje** nivå (rik nod > mager på alla
  nivåer). "Högre tak" faller ut av att man kan nå högre `ℓ`.
- **`rateFactor(ℓ)`** = primär uppgraderingsspak (mer per täckt hex). **`radiusFactor(ℓ)`** =
  sekundär (lite större radie per nivå → sväljer mer av ådern). Uppgradering ökar alltså
  **både rate och lite radie**. Exakta tal = TUNING, kalibrerade vid `k=1`.
- **`laborFactor`** = 0.9-modellen (§7) — det som håller `out` ändligt.

**Hypotes H1 (nod + nivå + richness):** en rik/stor åder ger mer redan på nivå 1 och tål högre
uppgradering; en mager platår-ar snabbt. Ett verkligt val av *var* och *hur mycket*.
`test:extractor-yields-from-node` + `test:upgrade-raises-rate-and-radius`.

**Hypotes H2 (k-förankring):** en åder ger **samma total** vid `k=1` och `k=3` (area, ej
celler). `test:multi-hex-node-area-invariant` + `test:extraction-k-anchored`.

---

## 7. Mjuk arbetskraftsgrind (LÅST val)

- **Ingen hård blockering.** Du får bygga/uppgradera fritt. Varje extraktor/förädling är en
  **sektor** i 0.9:s labormodell: `need = potential / productivity`, summerat behov ställs mot
  finit `L = pop × participation`. Underbemannat → `laborFactor < 1` → output stryps.
- **"Kan ej uppgradera indefinit" faller ut emergent:** en överbyggd stad **svälter på
  arbetskraft av sig själv**. För att bemanna mer måste du växa befolkningen (matimport +
  senare nöjdhetsbyggnader).
- **`k`-säker by construction:** `out` är area-normaliserad (`÷ k²`) → labor-balansen håller
  identiskt över `k`. **Ingen ny "ledig arbetskraft"-bokföring.**

**Hypotes H3 (mjukt tak):** en stad med fler/högre byggnader än befolkningen orkar bemanna
producerar mindre per byggnad (allt stryps), inte mer. `test:soft-labor-cap`.

---

## 8. Basförsörjning + matimport

- **Liten GRATIS basmat vid grundandet** (grace-period) så en ny koloni inte svälter direkt
  innan spelaren hunnit bygga.
- **Sedan importeras mat via den BEFINTLIGA marknadsfunktionen** (0.8-hub/pool + rutter,
  0.12/0.13-frakt) — **ingen ny handelsbyggnad**. En avlägsen gruvkoloni är per design en
  **mat-importör**; det gör matlogistiken till ett spelbeslut.

**Hypotes H4 (mat binder ihop kolonierna):** en koloni utan matnod överlever via import och
kollapsar utan den → spelaren tvingas bygga en försörjningsrutt hemifrån.
`test:food-import-sustains-colony`.

---

## 9. Produktion härledd-från-byggnader

- I colony-läge sätter `foundCity` **ingen** statisk `cfg.production` och **inga**
  auto-refinerier. `profileFromHinterland` vid grundandet utgår (ger på sin höjd basmaten §8).
- Produktionen räknas **varje tick** ur placerade byggnader (`out(b)` §6).
  `applyBuildings`/`computeLaborFactors` räknar redan byggnadsbidrag → **utökas att läsa
  nod-täckning** i st.f. platt `effectPerLevel`. Utdelnings-/no-money-printer-logiken (0.3)
  återanvänds oförändrad (utdelning på absorberad produktion).

---

## 10. Botar: placeringsheuristik (KRÄVS för grön svit)

- **Utan auto-produktion tjänar FounderBot/RivalBot inga pengar** → pacing/rival-testerna dör.
  Botarna behöver en **deterministisk auto-placering** i colony-läge: grunda → placera den
  högst värderade matchande extraktorn på den rikaste täckta noden inom byggbar radie →
  matchande förädling → uppgradera medan `laborFactor` ännu lönar sig.
- **Förbrukar ingen engine-RNG** (deterministiskt givet kartan), som all botlogik. Detta är en
  **förutsättning** för att sviten ska kunna vara grön i colony-läge.

**Hypotes H5 (boten spelar modellen):** FounderBot/RivalBot i colony-läge bygger upp städer och
tjänar positiv netWorth (pacing/rival gröna, gatade). `test:bot-builds-and-earns`.

---

## 11. Determinism & regressionsskydd

- **Gata all ny mekanik bakom `{colony}`** — utan gaten = 0.15 bit-identiskt. 0.15-tester,
  pacing, migration, submarket, sundet, hamnar orörda.
- **GreedyBot-vakten (78691)** kartlös → orörd. Classic-läget kartlöst → orört.
- **Ingen ny RNG-läcka från spelarval:** byggnadsplacering påverkar inte RNG-strömmen;
  nodgenerering + botheuristik är deterministiska (fast ordning, förankrat vid `k=1`).
- **Bygg per delmoment, committa var för sig** (gate + datamodell → radie/placering → noder →
  extraktion → labor → matimport → bot-heuristik → UI), grön svit emellan.

---

## 12. Tester (namngivna)

Alla nya tester körs i gatat läge (`{colony}`), kalibrerade vid `k=1`:

- **`test:colony-starts-empty`** — en grundad colony-stad har ingen produktion/refineri, bara
  basmat; auto-omlandet är AV.
- **`test:extractor-yields-from-node`** (H1, KÄRNA) — `woodCutter` på timmer-nod producerar;
  samma byggnad utan matchande nod i radien ger `0`.
- **`test:upgrade-raises-rate-and-radius`** (H1) — uppgradering ökar output och täcker
  (minst lika många) nod-hexar.
- **`test:multi-hex-node-area-invariant`** (H2) — en åder av given yta ger samma total-
  extraktion vid `k=1` och `k=3`.
- **`test:extraction-k-anchored`** (H2) — `k=1` = referens-talen exakt.
- **`test:soft-labor-cap`** (H3) — överbyggd stad → `laborFactor < 1`, output stryps; ingen
  hård blockering.
- **`test:food-import-sustains-colony`** (H4) — koloni utan matnod överlever via importrutt,
  kollapsar utan den.
- **`test:bot-builds-and-earns`** (H5) — FounderBot/RivalBot i colony-läge tjänar positiv
  netWorth (pacing/rival gröna).
- **`test:colony-gate-inert`** — utan `{colony}` är kartan/ekonomin bit-identisk med 0.15.
- **Hela 0.15-sviten grön** via gaten, **GreedyBot 78691 orörd**, determinism per seed intakt.

---

## 13. UI

- **City mode:** klick på egen stad zoomar in (0.14 zoom/pan). Byggbar radie + noder synliga.
- **Byggpalett:** välj byggnadstyp, placera på hex i radien; ogiltig placering (utom radie /
  ingen matchande nod / för dyrt) avvisas med **tydlig orsak** (aldrig tyst).
- **Byggnad på kartan:** typ-glyf + nivå + täckt nod-yta; uppgraderingskostnad i panelen.
- **Sysselsättning läsbar** (0.10 👷): visa när staden är underbemannad (allt stryps) — det är
  signalen att sluta bygga och börja växa befolkningen.
- **Matimport läsbar:** en koloni som lever på import visar sin försörjningsrutt / brist.

---

## 14. Medvetet öppna frågor (rekommenderade default, lös vid bygget)

- **Överlapp:** två byggnaders radier täcker samma nod-hex. **Default: claim** — cellen skördas
  av närmaste byggnad av samma typ; tie-break på byggnads-id/hex-index (deterministiskt). Gör
  "placera en till för att täcka mer av ådern" meningsfullt.
- **Byggbar radie:** växer den med tier? **Default: ja, mild** (village→town→city, återbrukar
  0.7). Annars fast.
- **Exakta tal** (`ρ0`, `rateFactor`, `radiusFactor`, kostnadskurva, basmat, byggtid): TUNING,
  **kalibrerade vid `k=1`**. Grov balans först.
- **Node-storleksvarianter** (mager/normal/rik × liten/stor åder): mängd/spridning tunas efter
  första körningen.

---

## 15. Fasning inom 0.16 (börja smalt)

- **M1 (smalt):** gate + generaliserad `BuildingState` + byggbar/extraktionsradie + multi-hex-
  noder (yta) + **extraktor + förädling** + mjuk labor + basmat/import + bot-heuristik +
  city-mode-UI. Grön svit via gaten.
- **M2:** **nöjdhetsbyggnad** (→ `GrowthConfig.naturalRate`-boost) + **handelsbyggnad** +
  ev. node-storleksvarianter.
- **M3:** **terräng-beroende gröda-effektivitet** (farm) + ev. **node-depletion**.

---

## 16. Definition of done (M1)

- Alla M1-tester (§12) gröna; hela 0.15-sviten grön via gaten; determinism intakt; **GreedyBot-
  vakten (78691) orörd**; classic byte-identiskt.
- **Samuels speltest** på en colony-karta (`k=3`). Domen:
  - (a) Kändes det som att **bygga upp** en stad (placera, uppgradera, se den växa)?
  - (b) Gav en **avlägsen åder** en verklig anledning att **grunda en koloni**?
  - (c) Kändes **matlogistiken** till kolonin som ett meningsfullt beslut?
  - (d) Slog det **mjuka arbetskraftstaket** in naturligt (man känner när man byggt för mycket)?
  - (e) "En runda till?"
- **TUNING.md 0.16-sektion:** byggnadskostnader/byggtid per typ, `ρ0`/`rateFactor`/
  `radiusFactor`, basmat, byggbar/extraktionsradie, node-storleks-/richness-fördelning,
  labor-observationer — allt **kalibrerat vid `k=1`**.

---

## 17. Utanför scope

Nöjdhets-/handelsbyggnader (M2), terräng-beroende gröda + node-depletion (M3), skepp som vara,
tull, teknologiträd, gilden. 0.16 M1 = **städer som byggda strukturer med tile-placerad
extraktion + förädling, matimport och mjukt arbetskraftstak** — inget mer.

---
*Skapad 2026-08-05. Kedja: speldesign v0.1 → … → 0.13 (Hamnar) → 0.14 (Kartvyn) → 0.15
(Landskapet) → denna (0.16, kolonier/städer-som-byggnader). Beroende: 0.15 måste vara byggt
först — tile-placering vilar på den fina kartan. Källa: chatt-tråd (parkerad i repo-minnet) +
findings-dokumentet (integration).*
