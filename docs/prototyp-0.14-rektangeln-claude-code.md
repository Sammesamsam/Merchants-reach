# The Merchant's Reach — Prototyp 0.14 "Kartvyn"
## Spec för Claude Code

> **Namn provisoriskt** ("Kartvyn" = kartan i fokus). Tidigare arbetsnamn "Rektangeln". Byt gärna.
>
> **Tema:** göra **kartvyn till spelets centrum**. Tre delar som hör ihop (alla om samma vy):
> 1. **Rektangeln** — byt projektion axial‑romb → offset‑rektangel så kartan fyller rutan (§1–§4).
> 2. **Kartan som hjälte** — rensa gammal chrome, kartan blir standardvyn och den dominerande ytan (§9).
> 3. **Zoom & panorering** — zooma till en lagom nivå, panorera, passa in (§10).
>
> Del 1 är en koordinatmodell‑refaktor (med test‑rebaseline). Del 2–3 är rent UI/vy‑state (rör INTE
> motorn → ingen test‑rebaseline). De kan byggas i den ordningen, var för sig, med grön svit emellan.
>
> **Kontext (Del 1):** Kartan lagras och ritas i **axiala hex‑koordinater** (0.6 "Kartan").
> Projektionen [`axialToPixel`](../src/engine/map.ts) är `px = √3·size·(q + r/2)`, `py = 1,5·size·r`
> — `+ r/2` förskjuter varje rad en halv hex åt höger, kumulativt. Ett `width × height`‑rutnät i
> (q, r) blir därför en **parallellogram (romb)** i pixelrymden: den rektangulära canvasen får tomma
> trianglar uppe‑vänster och nere‑höger. Kartan är **fullt genererad** (alla `width × height` hexar
> har terräng) — trianglarna är inte obyggd karta, de ligger bara utanför rombens fotavtryck. Samuel
> vill att kartan **fyller rektangeln** (mindre bortkastad yta, mer läsbar, mer spelbar kant).
>
> **Kärnan (Del 1):** byt kartans koordinatkonvention från **axial‑romb** till **offset‑rektangel**
> (odd‑r). Hexmatematiken (grannar, avstånd) förblir kubbaserad — bara *vilka* (col, row) som är
> giltiga och *hur* de projiceras till pixlar ändras. Cellantalet är oförändrat (`width × height`);
> det är FORMEN (romb → rektangel) och pixelprojektionen som ändras.
>
> **Karaktär:** en refaktor + vy‑förbättring, ingen ny spelmekanik. Grov balans, inga nya tuning‑
> rattar. **Bygg INGEN kod på detta dokument i detta pass** (leverans = spec). Koden byggs senare.
>
> **Beroende:** Del 1: eftersom generering vilar på `neighbors`/`hexDistance` ändras **varje genererad
> karta** → alla kart‑baserade tester **rebaselinas** (nya förväntade värden). Classic‑läget
> (kartlöst) och **GreedyBot‑vakten (netWorth 78691)** är oberörda. Del 2–3: inga tester påverkas
> (vy‑state). Zoom/pan bygger på Del 1:s `pixelToOffset` (klick‑invers måste räkna bort zoom+pan).

---

## 0. Vad ändras — och vad ändras INTE

- **Ändras:** map‑koordinaternas *bounds* (romb → rektangel), `neighbors()` och `hexDistance()`
  (offset↔kub‑konvertering), pixelprojektionen (fyller rektangel), canvas‑mått, klick/hover‑invers,
  hex‑ringar och rutt‑linje‑rendering (allt som ritar via projektionen). Generatorns *utfall* (alla
  seeds ger nya kartor).
- **Ändras INTE:** cellantalet (`width × height`), founding‑radier i hexringar (`rangeRadius`,
  `exclusionRadius`, `harvestRadius` — fortfarande hex‑avstånd), 0.11‑resurstabeller, 0.12‑
  sträckkostnad/path‑cache, 0.13‑hamngrind (findPath‑övergångsregeln är terräng+portHexes, oberoende
  av koordinatkonvention). **Classic‑läge byte‑identiskt; GreedyBot 78691 orörd** (ingen karta).

**Nyckelinsikt:** `pos.x`/`pos.y` på städer är redan *opaka rutnätskoordinater* som konsumeras via
`neighbors()`/`hexDistance()`/`idx()`. Om de tre primitiverna byter till offset‑semantik *konsekvent*
fortsätter allt ovanpå fungera — utan att röra grundning, pathfinding eller hamnar i sak.

---

## 1. Koordinatmodellen (odd‑r offset)

- **Lagring oförändrad:** `idx = row·width + col`, `col ∈ [0, width)`, `row ∈ [0, height)`. Nu tolkas
  (col, row) som **offset‑koordinater** i st.f. axiala (q, r) → fotavtrycket blir en **rektangel**.
- **Offset ↔ kub‑konvertering (odd‑r, pointy‑top):**
  - `offsetToCube(col, row)`: `x = col − (row − (row & 1)) / 2`, `z = row`, `y = −x − z`.
  - `cubeToOffset(x, z)`: `col = x + (z − (z & 1)) / 2`, `row = z`.
- **`neighbors(col, row)`:** konvertera till kub, applicera de sex fasta kub‑grannarna, konvertera
  tillbaka till offset, filtrera på bounds. Ger **paritetskorrekta rektangel‑grannar** (även/udda rad
  skiljer sig) utan att generatorn behöver veta om det.
- **`hexDistance(colA, rowA, colB, rowB)`:** konvertera båda till kub, `(|dx| + |dy| + |dz|) / 2`.
  Semantiskt identisk hexring‑känsla → founding‑radier oförändrade.
- **Determinism:** ingen RNG i konverteringarna; grannar i fast ordning (bevara `HEX_DIRS`‑ordningen
  i kub‑rymden så pathfindingens tie‑break förblir stabil).

---

## 2. Rendering (fyll rektangeln)

- **Projektion:** ersätt `axialToPixel` med `offsetToPixel(col, row)`:
  `px = √3·size·(col + 0.5·(row & 1))`, `py = 1,5·size·row`. Udda rader förskjuts en halv hex
  (zigzag) i st.f. kumulativt → **rektangulärt fotavtryck**, inga tomma trianglar.
- **Invers:** `pixelToOffset(px, py)` med kub‑avrundning (som dagens `pixelToAxial`), sedan
  `cubeToOffset`. Klick/hover måste fortsatt träffa rätt hex (kub‑avrundning, inte naiv `round`).
- **Canvas‑mått:** `width ≈ √3·size·(width + 0.5) + 2·MARGIN`, `height ≈ 1,5·size·height + 2·MARGIN`
  (ingen `+ r/2`‑term längre). ~30 % mindre bortkastad yta.
- **Berörda ritvägar (mapView):** `hexCenter`, `canvasDims`, hex‑ringar (`hexRing`), rutt‑/paket‑
  linjer (följer path‑hexar via projektionen), grundnings‑förhandsvisning. Alla går via projektionen
  → en central bytpunkt.

---

## 3. Determinism & regressionsskydd (milstolpens verkliga kostnad)

- **Kart‑tester rebaselinas:** generering vilar på `neighbors`/`hexDistance` → varje seed ger en NY
  karta (rektangel‑topologi ≠ romb‑topologi vid rand/hörn). Följande sviter behöver nya förväntade
  värden (INTE försvagade — omkalibrerade mot den nya, korrekta geometrin):
  `kartan`, `mapgen`, `resources`, `geography`, `coastLocations`, `contested`, `sundet`, samt de
  dynamik‑tester som kör med karta (`tiers`/`submarket`/`pacing`/`migration` där de sätter map).
- **Pure‑matte‑tester:** `hexDistance`/`neighbors`/projektionens round‑trip skrivs om mot offset‑
  semantiken (nya explicita väntevärden). `findPath` pure‑tester (handgjorda ASCII‑kartor) är
  oberoende av konventionen (de sätter terräng direkt) → oförändrade.
- **Orört (hård invariant):** classic‑läge (kartlöst) byte‑identiskt; **GreedyBot netWorth 78691**;
  0.13‑hamngrindens övergångsregel (terräng + portHexes).
- ** Arbetssätt:** gör konverteringen central (tre primitiver + projektion), kör `npm test`, gå
  igenom varje rött kart‑test och verifiera att den nya siffran speglar korrekt geometri (inte en
  regression). Rebaselina medvetet, ett test i taget.

---

## 4. Tester (namngivna)

- **`test:map-fills-rectangle`** — projektionens bounding box för hela rutnätet fyller en rektangel:
  vänsterkanten zigzaggar inom en halv hex (ingen kumulativ skjuvning); ingen rad börjar mer än
  `0.5·√3·size` från kartans vänsterkant.
- **`test:offset-neighbors`** — `neighbors(col, row)` ger exakt de sex paritetskorrekta grannarna för
  både jämn och udda rad; kub‑konverteringen är en bijektion (`cubeToOffset(offsetToCube(x)) == x`).
- **`test:distance-preserved`** — `hexDistance` i offset = kub‑avstånd; hexring‑radier (grundning)
  ger samma antal celler som i axial (radie‑semantiken oförändrad).
- **`test:click-round-trip`** — `pixelToOffset(offsetToPixel(col, row)) == (col, row)` för alla celler
  (klick träffar rätt hex).
- **Rebaselinade sviter (§3):** hela den gamla sviten grön mot de nya kartorna; classic + GreedyBot
  78691 orörda; determinism per seed intakt (två körningar → identisk karta).

---

## 5. Rendering — pure hex‑ritning

- Kartan fyller canvasen utan sneda tomrum; hexar förblir regelbundna (pointy‑top). Klick/hover,
  hex‑ringar (ensamrätt/omland), rutt‑ och sjöleder samt hamn‑glyfen (0.13) ritas oförändrat via den
  nya projektionen. Ingen ny panel här; ren geometrisk uppstädning.
- Verifiera i browsern: karta fyller rutan, grundning/klick träffar rätt hex, rutter/paket följer
  path längs de nya positionerna.

---

## 6. UI‑refokus — kartan som hjälte (Del 2, rent vy)

**Problem (audit 2026‑07‑26):** appen har TVÅ lager av chrome. Den globala topbaren
([`index.html`](../index.html) `.topbar`) byggdes för *classic*‑spelet (0.3) och ligger kvar i
kartläget → dubbla stats (global visar classic‑controllerns `50 000`, kartans egen `15 000`),
inaktuell versionsetikett, och kartan (hjälten) kläms mellan två verktygsrader + en 340 px sidopanel.

**Audit — behåll / gammalt:**

| Del | Var | Verdikt |
|---|---|---|
| Titel ⚓ + "The Merchant's Reach" | topbar | Behåll (identitet, förminskad) |
| Undertext "Investeraren — prototyp 0.3" | topbar | **Gammal** — ta bort/uppdatera versionsetikett |
| Stats Netto/Kassa/Dag (`50 000`, classic) | topbar | **Gammal i kartläge** — dubblett, dölj |
| Play/Steg/Hastighet/Debug | topbar | Redan dolda i kartläge (CSS) — mönstret dubblerat |
| Classic/Karta‑växlare | topbar | Behåll (förenkla, ev. flytta in i kart‑toppbaren) |
| Hela **classic‑vyn** (0.3, 3 fasta städer, SVG‑leder) | `#classic-view` | **Gammal** — referens/testbädd; demota, kartan blir standardvy |
| Seed + Ny karta | mv‑toolbar | Behåll (kompakt) |
| Play/Steg/Hastighet | mv‑toolbar | Behåll (enda tidkontrollen) |
| Stats Netto/Kassa/Dag/Rival (`15 000`) | mv‑toolbar | Behåll som ENDA statsraden |
| Grunda‑toggle | mv‑toolbar | Behåll |
| Debug | mv‑toolbar | Behåll, dev‑only |
| **Canvas** | canvas‑wrap | **Hjälten** — förstora + zoom (§7) |
| +$‑floats, rival‑event | canvas‑wrap | Behåll (overlay) |
| Legend (lång textrad) | canvas‑wrap | Komprimera/fäll |
| Sidopanel: Grunda/Bygg‑kort | mv‑panel | Behåll (kontextåtgärder) |
| Sidopanel: Rutter | mv‑panel | Behåll |
| Sidopanel: Logg | mv‑panel | Behåll, kortare |
| Sidopanel: Analys/CSV/orsakslogg | mv‑panel | Dev‑only — dölj utan debug |

**Mållayout (kartan som hjälte):**
- **Kartan blir standardvyn** (starta i kartläge, inte classic). Classic nås via växlaren men är ej default.
- **En slank toppbar** (en rad): mini‑titel + Classic/Karta‑växel + Play/Steg/Hastighet + Seed/Ny
  karta + Grunda + stats inline. **Ingen andra stats‑rad** (ta bort den globala i kartläge).
- **Kartan fyller resten av viewporten** (full bredd, stor höjd) — "allt annat anpassar sig ovanför
  eller under" (Samuel). Sekundära paneler (Rutter/Logg/Bygg) som **fällbar panel/drawer** eller ett
  tunt fält under kartan, så den behåller ytan.
- **Rensa gammal chrome:** dölj globala `.stats` i kartläge (finns redan CSS‑mönster för play/step),
  uppdatera/ta bort "prototyp 0.3"‑etiketten, dölj Analys‑sektionen utan `debug`.
- **Rör inte motorn:** allt är layout/DOM/CSS. Inga tester påverkas.

---

## 7. Zoom & panorering (Del 3, rent vy)

- **Mål:** zooma kartan till en **lagom** nivå (default = passa hela kartan i vyn), zooma in för
  detalj, panorera när inzoomad. Ren vy‑state ovanpå canvas‑renderingen — ingen motorpåverkan.
- **Kontroller:** +/−‑knappar, **scroll‑hjul** (zooma mot muspekaren), **drag** för att panorera när
  inzoomad, och en **"passa in"**‑knapp (fit‑to‑view). Min/max‑clamp (t.ex. 0.5×–3×) + lagom default.
- **Två implementationsvägar (välj vid bygget):**
  - *(a) CSS‑transform* på canvas (`transform: scale()+translate()` i en `overflow:hidden`‑wrap):
    billigt, ingen om‑rendering; men `image-rendering:pixelated` → blockig vid inzoom ("fult är fint").
  - *(b) Om‑rendering vid variabel `HEX`‑storlek:* skarpt vid alla nivåer men ritar om vid zoom.
  - Förslag: börja med (a) (enklast), byt till (b) om skärpan stör.
- **Klick/hover med zoom+pan:** hit‑testet måste **räkna bort** zoom‑skalan och pan‑offseten innan
  `pixelToOffset` (§2). Detta är den enda kopplingen till Del 1 — gör pixel↔hex‑inversen zoom‑medveten.
- **Determinism/tester:** zoom/pan är rent presentationstillstånd (ingen RNG, ingen motor) → **ingen
  test‑rebaseline**. Ett litet interaktionstest (klick träffar rätt hex vid zoom ≠ 1) räcker.

---

## 8. Medvetet öppna frågor (lös vid bygget)

- **odd‑r vs even‑r:** vilken paritet förskjuts? (Kosmetiskt; välj en och håll fast.)
- **Kartstorleks‑omkalibrering:** rektangeln exponerar de gamla hörnen som spelbara → `mapSizing`
  (`baseArea`, `perPlayerArea`) och `seaShape`‑trösklarna (detour/kust/landmassor) kan behöva mild
  omkalibrering mot den nya formen (samma anda som 0.12‑körningen). Tuna EFTER rebaseline, inte före.
- **Behåll axial‑hjälpare?** Ev. lämna kvar `axialToPixel`/`pixelToAxial` som interna kub‑verktyg om
  någon matte är renare i kub — men kartans publika konvention blir offset.
- **Migreringsordning:** en central cutover (tre primitiver + projektion) vs stegvis bakom flagga.
  Flagga läcker komplexitet in i determinismvakterna → förslag: ren cutover + medveten rebaseline.
- **UI (Del 2):** ska classic‑vyn behållas som referensläge eller avvecklas helt? Förslag: behåll
  bakom växlaren tills vidare, men kartan default. Drawer vs fält‑under‑kartan för sekundärpaneler.
- **Zoom (Del 3):** CSS‑transform (a) vs om‑rendering (b); default‑zoomnivå ("lagom"); pan‑gränser.

---

## 9. Definition of done

- **Del 1 (Rektangeln):** `neighbors`/`hexDistance`/projektion/canvas/klick omskrivna till offset
  (rektangel); nya §4‑tester gröna; hela den gamla kart‑sviten rebaselinad och grön; **classic
  byte‑identiskt; GreedyBot 78691 orörd; determinism per seed intakt**.
- **Del 2 (Kartan som hjälte):** dubbla stats/versionsetikett borta i kartläge; kartan är standardvy
  och den dominerande ytan; sekundärpaneler anpassar sig ovanför/under; Analys döljs utan debug.
- **Del 3 (Zoom):** zooma (knappar + hjul), panorera, passa in; klick träffar rätt hex vid zoom ≠ 1;
  lagom default. Rent vy‑state — inga tester påverkade.
- Samuels visuella verifiering: kartan fyller rutan, dominerar, kanterna spelbara, zoom känns lagom.
- TUNING.md 0.14‑rubrik: offset‑konvention (odd/even‑r), ev. omkalibrerade `mapSizing`/`seaShape`,
  rebaseline‑omfång; UI/zoom är vy‑ändringar (inga tuning‑tal).

---

## 10. Utanför scope

Ny spelmekanik (kartan är enbart en projektions‑/bounds‑ändring + vy), större/mindre karta som
feature (bara ev. omkalibrering), 3D/isometrisk vy, klimat/biomer, minikarta/översikt. Full
ombyggnad av classic‑vyn (den demoteras, inte omdesignas). **Hamnar (0.13), sträckkostnad (0.12),
resurser (0.11) är oberörda i sak** — de ärver bara den nya geometrin och vyn.

---
*Skapad 2026‑07‑26, utökad samma dag. Föranleddes av (1) att den axiala romben lämnar tomma
triangelhörn i canvasen och (2) Samuels önskan att göra kartvyn till spelets centrum med zoom.
Kedja: 0.6 (Kartan, axial hex) → 0.12 (Sundet) → 0.13 (Hamnar) → denna (0.14, kartvyn: rektangulär
projektion + kart‑fokus + zoom). Del 1 = refaktor med test‑rebaseline; Del 2–3 = rent vy/UI.*
