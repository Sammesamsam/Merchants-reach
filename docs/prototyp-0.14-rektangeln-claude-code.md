# The Merchant's Reach — Prototyp 0.14 "Rektangeln"
## Spec för Claude Code

> **Namn provisoriskt** ("Rektangeln" = kartan fyller rutan). Byt gärna (t.ex. "Vidderna", "Kartrutan").
>
> **Kontext:** Kartan lagras och ritas i **axiala hex‑koordinater** (0.6 "Kartan"). Projektionen
> [`axialToPixel`](../src/engine/map.ts) är `px = √3·size·(q + r/2)`, `py = 1,5·size·r` — `+ r/2`
> förskjuter varje rad en halv hex åt höger, kumulativt. Ett `width × height`‑rutnät i (q, r) blir
> därför en **parallellogram (romb)** i pixelrymden: den rektangulära canvasen får tomma trianglar
> uppe‑vänster och nere‑höger. Kartan är **fullt genererad** (alla `width × height` hexar har
> terräng) — trianglarna är inte obyggd karta, de ligger bara utanför rombens fotavtryck. Samuel
> vill att kartan **fyller rektangeln** (mindre bortkastad yta, mer läsbar, mer spelbar kant).
>
> **Kärnan:** byt kartans koordinatkonvention från **axial‑romb** till **offset‑rektangel** (odd‑r).
> Hexmatematiken (grannar, avstånd) förblir kubbaserad — bara *vilka* (col, row) som är giltiga och
> *hur* de projiceras till pixlar ändras. Cellantalet är oförändrat (`width × height`); det är
> FORMEN (romb → rektangel) och pixelprojektionen som ändras.
>
> **Karaktär:** detta är en **koordinatmodell‑refaktor**, inte en ny spelmekanik. En hypotes ändå:
> *en rektangulär karta använder skärmen bättre och gör kanterna spelbara utan att ändra känslan*.
> Grov balans, inga nya tuning‑rattar. **Bygg INGEN kod på detta dokument i detta pass** (leverans =
> spec). Koden byggs i ett senare pass.
>
> **Beroende:** ingen ny mekanik krävs, men eftersom generering vilar på `neighbors`/`hexDistance`
> ändras **varje genererad karta** → alla kart‑baserade tester måste **rebaselinas** (nya förväntade
> värden). Detta är milstolpens verkliga kostnad. Classic‑läget (kartlöst) och **GreedyBot‑vakten
> (netWorth 78691)** är oberörda — de saknar karta.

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

## 5. UI

- Kartan fyller canvasen utan sneda tomrum; hexar förblir regelbundna (pointy‑top). Klick/hover,
  hex‑ringar (ensamrätt/omland), rutt‑ och sjöleder samt hamn‑glyfen (0.13) ritas oförändrat via den
  nya projektionen. Ingen ny panel; ren visuell uppstädning.
- Verifiera i browsern: karta fyller rutan, grundning/klick träffar rätt hex, rutter/paket följer
  path längs de nya positionerna.

---

## 6. Medvetet öppna frågor (lös vid bygget)

- **odd‑r vs even‑r:** vilken paritet förskjuts? (Kosmetiskt; välj en och håll fast.)
- **Kartstorleks‑omkalibrering:** rektangeln exponerar de gamla hörnen som spelbara → `mapSizing`
  (`baseArea`, `perPlayerArea`) och `seaShape`‑trösklarna (detour/kust/landmassor) kan behöva mild
  omkalibrering mot den nya formen (samma anda som 0.12‑körningen). Tuna EFTER rebaseline, inte före.
- **Behåll axial‑hjälpare?** Ev. lämna kvar `axialToPixel`/`pixelToAxial` som interna kub‑verktyg om
  någon matte är renare i kub — men kartans publika konvention blir offset.
- **Migreringsordning:** en central cutover (tre primitiver + projektion) vs stegvis bakom flagga.
  Flagga läcker komplexitet in i determinismvakterna → förslag: ren cutover + medveten rebaseline.

---

## 7. Definition of done

- `neighbors`/`hexDistance`/projektion/canvas/klick omskrivna till offset (rektangel); nya §4‑tester
  gröna; hela den gamla kart‑sviten rebaselinad och grön; **classic byte‑identiskt; GreedyBot 78691
  orörd; determinism per seed intakt**.
- Samuels visuella verifiering: kartan fyller rutan, kanterna är spelbara, klick/rutter träffar rätt.
- TUNING.md 0.14‑rubrik: offset‑konvention (odd/even‑r), ev. omkalibrerade `mapSizing`/`seaShape`,
  noteringar om rebaseline‑omfånget.

---

## 8. Utanför scope

Ny spelmekanik (kartan är enbart en projektions‑/bounds‑ändring), större/mindre karta som feature
(bara ev. omkalibrering), 3D/isometrisk vy, zoom/pan, klimat/biomer. **Hamnar (0.13), sträckkostnad
(0.12), resurser (0.11) är oberörda i sak** — de ärver bara den nya, rektangulära geometrin.

---
*Skapad 2026‑07‑26. Föranleddes av observationen att den axiala romben lämnar tomma triangelhörn i
canvasen. Kedja: 0.6 (Kartan, axial hex) → 0.12 (Sundet) → 0.13 (Hamnar) → denna (0.14, rektangulär
projektion). Ingen ny mekanik; en koordinatmodell‑refaktor med medveten test‑rebaseline.*
