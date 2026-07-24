# The Merchant's Reach — Prototyp 0.6 "Kartan"
## Spec för Claude Code

> **Kontext:** 0.4 klar (fri stadsplacering, `test:geography-matters` grön). 0.5 "Rivalen" specad (1 AI-motståndare som konkurrerar om lägen). Samuel har uppdaterat **designdoc §12 Kartan** — punkterna 1, 2, 4, 5, 6. Denna prototyp översätter de ändringarna till kod. Azgaar-pipelinen (§12 punkt 3) förblir **långsiktig inspiration**, inte detta milstolpe.
>
> **Designprincip oförändrad:** grov balans, ingen tuning-jakt. En milstolpe = en hypotes. **H4: "vatten är billig transport" ska göra kust och flodmynningar till mätbart bättre lägen** — annars är kartan bara vackrare, inte djupare.

---

## 0. Sekvensering (läs först — påverkar scope)

§12 har två sorters ändringar med olika beroenden:

- **Strukturella / geografiska (1, 2, 4):** hex-grid, kust/floder/öar, storlek-som-formel. Beroende: bara på nuvarande motor. **Kan byggas nu.**
- **Flerspelarprocess (5, 6):** rättvis draft/budgivning + startskydds-radier *mellan spelare*. Beroende: kräver att **0.5 "Rivalen" (flera ägare på kartan) är byggd först**. Om 0.5 inte är byggd: leverera 5/6 som config + regler nu, men aktivera draft/budgivning när flera spelare finns.

**Rekommendation:** bygg 1+2+4 som kärnan i 0.6 (det ger en spelbar, mätbar förändring på egen hand). Fäll in 6 (radie-config) direkt eftersom den är billig. Håll 5 (draft/budgivning) bakom ett flagg tills 0.5 är på plats. Se §7.

---

## 1. Hex-grid (§12 punkt 1)

- **Migrera fyrkantsgrid → hex** (axial-koordinater `q, r`). Motiv ur §12: uniforma grannar, radier blir rena hexringar, naturliga flodkanter.
- **Byt ut `tileDistance` (euklidisk) mot hex-avstånd** (`(|dq| + |dq+dr| + |dr|) / 2`). Alla radier (räckvidd, ensamrätt, skörderadie) uttrycks nu i hexringar.
- **Migrationsvakt:** `map.ts` är ren data utan DOM-beroenden — behåll det. `profileFromHinterland`, `countResources`, `foundCity`-validering och kartvyn måste följa med till hex i samma svep.
- **Determinism intakt:** samma seed → exakt samma karta (som alltid). GreedyBot-vakten (netWorth 78691) rör vi inte — den kör classic-läge utan karta och ska förbli grön.
- Behåll `createMapConfig` men lägg kartparametrarna i hex-termer (radie i ringar, ej rutor).

## 2. Kust, floder och öar (§12 punkt 2)

**Genereringspipeline (Azgaar-*inspirerad*, inte Azgaar-*implementerad*):**
höjd → vatten (hav) → floder → resurser i kluster. Klimat väntar (§12 punkt 3, senare).

- **Höjdfält per seed** (t.ex. staplade value-noise-oktaver eller blob-höjder — behåll blob-ansatsen om enklare). Havsnivå = tröskel → sammanhängande hav + naturlig **kustlinje** (flikig: bukter, halvöar, sund, öar).
- **Floder:** droppa "vatten" på höga hex, låt rinna nedför gradienten till havet; ackumulerad flödesväg = flod-hex-kant. Flodmynning = där flod möter kust.
- **Öar:** landmassa omgiven av hav utan landförbindelse. **Kulisser tills sjöfart finns** — ska genereras och renderas men inte vara grundningsbara med land-räckvidd (de blir naturligt onåbara, vilket är önskat).

**Mekanisk utdelning (detta är H4 — utan den är kartan bara kosmetik):**
- **Vatten är billig transport.** En handelsled vars sträckning följer kust/flod får **rabatterad frakt** (lägre `perUnitFee`/`travelTime`) jämfört med ren landled. Grov faktor: ~½ landkostnad (§11: historiskt ~10x, men börja milt och tuna ej).
- Följd: **kustlägen och flodmynningar blir eftertraktade** (billiga leder ut) → geografins guldlägen/flaskhalsar blir verkliga strategiska mål, inte bara pixlar.
- Detta är en **minimal skiva av sjöfart** (ledrabatt), INTE full skeppsmekanik (skepp som vara, räckviddstech, hav-crossing). Full sjöfart = senare prototyp.

## 3. Storlek som formel + garanterade startlägen (§12 punkt 4)

- **Kartyta = formel av spelarantal**, inte konstant. `area ≈ base + perPlayer × playerCount` (grov, tuna ej). Config-styrt.
- **Garantera N dugliga startlägen per spelare**, mätt med **FounderBot-scoring** (finns redan). Efter generering: scanna kartan, räkna hexar vars omlandsprofil ≥ tröskel och som ligger utanför varandras startskydd.
- **Sanity-golv (regenerera):** om `dugligaLägen < N × spelarantal` ELLER om topp-lägena skiljer sig för mycket (max/median-poäng > tak) → **regenerera med nästa seed-inkrement** (deterministiskt: seed, seed+1, seed+2…) tills golvet klaras eller max försök nås.
- **Pacing-lag (§12):** räckvidden styr NÄR spelare möts, kartan bara OM. Tuna aldrig kartstorlek och räckvidd samtidigt — om möten sker för tidigt/sent, ändra räckvidd, inte ytan.

## 4. Rättvis process (§12 punkt 5) — bakom flagg tills 0.5 finns

- **Hela kartan synlig före start** (finns redan i 0.4-UI:t — behåll, nu i hex).
- **Startval via turordning:** enkel **snake-draft** när flera spelare finns (0.5). Ordning slumpas per seed och visas tydligt. Budgivning ("bästa läget kostar startkapital") = senare påbyggnad, håll gränssnittet öppet för den.
- **Om bara 1 spelare (nuläget):** fri placering som i 0.4. Draften är no-op tills flera ägare existerar.

## 5. Startskydd (§12 punkt 6)

- **Två radier i config:** `startExclusionRadius > cityExclusionRadius` (idag finns bara `exclusionRadius: 5` → döp om/utöka). Första staden skapar den större zonen → aggressiv grannstart möjlig, **sabotage-start omöjlig**.
- **Enforcas mellan spelare** (0.5-krav): verifiera att exclusion gäller cross-owner, inte bara mot egna städer. Om 0.5 inte är byggd: implementera radie-logiken redan nu så den bara "tänds" när fler ägare finns.

## 6. Tester

- **`test:mapgen`** (uppdatera) — hex-determinism (samma seed → identisk karta), alla resurstyper representerade, resurser klustrar (behåll klustringsassertionen i hex-termer).
- **`test:coastline`** — genererad karta har sammanhängande hav + ≥1 flod med mynning över flera seeds; öar existerar men är landmässigt isolerade.
- **`test:water-is-cheaper` (H4-kärntestet):** en handelsled längs flod/kust har lägre total fraktkostnad än en likvärdig landled över samma hex-avstånd. Bevisar att vatten faktiskt är billigare — grunden för att kustlägen är värda mer.
- **`test:coast-locations-win`** — `FounderBot` på karta med kust/flod ska robust föredra kust-/mynningslägen framför inlandslägen med likvärdigt omland (billigare leder → högre score). H4 som botbeteende.
- **`test:guaranteed-starts`** — generatorn levererar ≥ N×spelarantal dugliga startlägen (eller regenererar); sanity-golvet triggar regenerering på en avsiktligt dålig seed.
- **`test:start-protection`** — `startExclusionRadius` blockerar sabotage-nära start mellan spelare; `cityExclusionRadius` (mindre) tillåter aggressiv men laglig grannstart.
- Full gammal svit grön (classic-läge omramat till hex-fritt fixtur), **GreedyBot-vakten (78691) orörd**, determinism per seed intakt.

## 7. UI

- **Hex-rendering** av kartvyn: tiles som hexar, kust/floder synliga, radier som hexringar. Omland + ensamrätt vid placeringsläge (som 0.4, nu hex).
- **Vattenleder visuellt distinkta** från landleder (så spelaren ser var den billiga transporten går) — feedback på §11-principen.
- Draft-panel (flera spelare): visar turordning + vems tur att välja. No-op vid 1 spelare.
- Befintliga paneler (rutter, byggnader, händelselogg, dev-telemetri) följer med.

## 8. Definition of done

- Alla tester gröna, determinism intakt, GreedyBot-vakten orörd.
- **Samuels speltest:** ny hex-karta med kust/floder. Domen:
  - (a) Kändes **kust-/flodmynningslägen** tydligt mer värda? (H4)
  - (b) Läste du kartan annorlunda — sökte du billiga vattenleder?
  - (c) "En runda till?" med olika kartseeds.
- TUNING.md: hex-radier, vattenfraktfaktor, storleksformel, N-garanti-tröskeln + regenereringsstatistik.

## 9. Utanför scope

Full sjöfart (skepp som vara, räckviddstech, öppet-hav-crossing, öar som grundningsbara), klimat/biomer (§12 punkt 3-forts + spannmål/frukt), Azgaar-fullpipeline, budgivning om startlägen (snake-draft räcker nu), vägbygge som objekt/tull, kronan/gilden, teknologiträd.

---
*Skapad 2026-07-03. Kedja: speldesign v0.1 (§12 uppdaterad) → 0.1 → 0.2 → 0.3 → 0.4 → 0.5 → denna.*
