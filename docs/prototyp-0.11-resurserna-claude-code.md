# The Merchant's Reach — Prototyp 0.11 "Resurserna & Rikedomen"
## Spec för Claude Code

> **Kontext:** 0.10 klar (migration följer arbetskraftsgap, 128 tester gröna, commit på `feat/prototyp-0.10-migrationen`). Ekonomisubstratet (prissättning, rutter, submarknader, tiers, arbetskraft, migration) är moget. Men det körs på en **för tunn varulista** (4 varor) och en **för liten karta**, och två grundnings-buggar gör att både spelaren och AI:n fastnar på 2 städer. 0.11 breddar ekonomin så den faktiskt går att testa: fler råvaror, fler higher-tier-varor, resursnoder med **varierande rikedom**, en **större karta**, och ett fixat expansionsflöde.
>
> **Designprincip oförändrad:** grov balans, runda tal, ingen tuning-jakt. Determinism intakt (classic/`testMode` orört, GreedyBot-vakten 78691, samma seedade RNG-ordning). En milstolpe i taget, visa testsiffror innan nästa.
>
> **Samuels riktning (2026-07-06):** "Fokusera på att få kartan expanderad och resurserna utspridda som vi vill. Fler resurser och fler higher-tier-varor så vi kan kolla att ekonomin fungerar. Långsiktigt: rika noder och magra noder — järnmalm och sten spawnar mer och i större/effektivare noder, medan en skog kan ha en stenbumling som går att använda men inte är effektiv. Kartan är för liten. Och verktyg ska inte komma direkt från bergrutor."

---

## 1. Hypoteser som prototypen ska testa

- **H1 (Djupare ekonomi):** Med 3-lagers-varukedjor (råvara → förädlat → higher-tier) uppstår längre handelskedjor och tydligare komparativa fördelar än med 4 varor — utan att prisstabiliteten (H2, 0.1) bryts.
- **H2 (Rikedomsgeografi):** Resursnoder med varierande rikedom gör VAR man grundar mer betydelsefullt: en rik malm-/stenregion är värd att kämpa om; en mager stenbumling i skogen är en bonus, inte en bas. FounderBot ska föredra rika noder.
- **H3 (Expansionsflöde):** Spelaren kan grunda EN huvudstad billigt, få igång mat+trä, och sedan ganska snart (inte direkt) lägga 1–2 submarkets som fångar in fler resurser — utan att gå in i en vägg efter stad 2. Samma flöde gäller AI:n.

---

## 2. Varulistan — från 4 till 11 varor (§9)

Utöka `GOODS` (types.ts). Behåll ordningen på de fyra befintliga först (determinism/regressioner), lägg nya sist.

### Lager 1 — Råvaror (geografi avgör tillgång)
| Vara | Källa (terräng) | Roll |
|---|---|---|
| `grain` | slätt | Basmat, alla städer konsumerar (Village-bas) |
| `fish` | kust / vattentillgång | Alternativ mat, **kustfördel** (Village-bas nära vatten) |
| `timber` | skog | Bygginput + förädlingsinput |
| `stone` | **berg (rik), kulle (måttlig), skog/slätt (mager bumling)** | Byggmaterial — konsumeras vid grundande/uppgradering (efterfrågesänka) |
| `ironOre` | **berg (rik), kulle (måttlig)** | Input till stål |
| `wool` | **kulle + gräsland/slätt** (får betar på båda) | Input till kläder — OCH ger **mat** (kött), se nedan |
| `salt` | **sällsynt fyndighet** (få noder, hög rikedom) | Konservering/Town-konsumtion; framtida monopolobjekt (Kronan) |

> **Får ger både ull och mat (Samuel 2026-07-06):** en får-/betesnod är inte bara en klädfabrik — den föder också staden. Modellera genom att låta en resursnod ge ett **bunt** av varor i stället för en enda: generalisera `RESOURCE_YIELD` från `Record<Resource,{good,amount}>` till `Record<Resource, Partial<GoodMap>>`. Får-noden ger `{ wool: huvud, grain: mindre }` där `grain` står för generell **stapelmat** (jordbruk + boskap abstraheras till samma matvara i prototypen; separat `meat`-vara är framtida scope). Det gör ull/får till en gångbar TIDIG resurs (mat+ved-fasen), inte bara en higher-tier-input.

### Lager 2 — Förädlat (kräver refinery i staden)
| Vara | Recept | Roll / Tier |
|---|---|---|
| `beer` | grain → beer | Town-konsumtion (befintlig) |
| `cloth` | wool → cloth | Town-konsumtion (massexport) |
| `steel` | ironOre + timber → steel | Mellansteg mot verktyg; City-input |
| `tools` | **steel → tools** (INTE malm→verktyg direkt) | City-konsumtion; höjer produktivitet (framtid) |

> **Fixar buggen:** `RESOURCE_YIELD.ore` gav `tools` direkt. Nu ger berg `ironOre`/`stone` (råvaror); `tools` blir ett förädlat steg (`ironOre → steel → tools`). Bergrutor ger alltså malm och sten, inte färdiga verktyg.

**Varför just dessa:** två parallella higher-tier-kedjor (öl+kläder → Town; stål+verktyg → City) ger tier-systemet flera varor att kräva på varje steg, så "fattig storby = fet Village" testas på riktigt. `stone` som byggmaterial ger den efterfrågesänka timmer/sten saknat (0.8/0.9-flaggan) OCH knyter expansion till resurser.

> **Faseringsnot:** om hela varulistan blir för stor för en milstolpe, landa i två vågor: **M1 råvaror** (fish/stone/ironOre/wool/salt + berg→malm-fixen) grönt först, **M2 förädlat** (cloth/steel + tools-kedjan + tier-mappning) sedan. Bygg inte båda innan M1:s tester är gröna.

---

## 3. Resursnoder med varierande rikedom (§12 "resurser i kluster") — kärnan i 0.11

I dag: en terräng bär exakt en resurs, noden finns eller inte (`resourceDensity`-sannolikhet), **fast yield**. Ersätt med en **rikedomsmodell**:

### Datamodell
- `Tile.resource` behålls, men lägg till `Tile.richness: number` (yield-multiplikator, 0 om ingen nod).
- `profileFromHinterland` summerar `RESOURCE_YIELD[res].amount × richness` över omlandet (i stället för fast amount).
- Rikedomsband (runda tal): **mager ≈ 0.4**, **normal ≈ 1.0**, **rik ≈ 2.0**. Exakta värden i config, tuna ej i förväg.

### Fördelning: en resurstabell PER terräng (inte 1:1)
Ersätt `TERRAIN_RESOURCE` (1:1) med en viktad tabell per terräng — vilka resurser som KAN spawna, med vilken sannolikhet och vilket rikedomsband:

| Terräng | Resurser (sannolikhet → rikedomsband) |
|---|---|
| `mountain` | ironOre (hög → **rik**), stone (hög → **rik**), salt (mycket låg → rik) |
| `hills` *(ny — se §4)* | ironOre (måttlig → normal), stone (måttlig → normal), wool (måttlig → normal) |
| `forest` | timber (hög → rik/normal), stone (låg → **mager** "stenbumling") |
| `plain` (gräsland) | grain (hög → normal), **wool (måttlig → normal, får på gräsland)**, stone (mycket låg → mager) |
| kust/vatten­tillgång | fish (läggs på kust-landhexar, oberoende av bas­terräng) |

Får-noden (`wool`) ger enligt §2 även en mindre matskörd (`grain`), oavsett om den ligger på kulle eller gräsland.

**Rik-nod-kluster:** järnmalm och sten ska spawna **tätare och rikare i berg** än sten i skog. Så:
- Berg seedas som i dag i blobbar; INOM en bergsblob får noderna hög täthet + rikt band.
- Skogens sten är en gles, mager slump ("en bumling som går att använda men inte effektiv") — exakt Samuels exempel.
- Salt: få noder totalt, spridda, hög rikedom → naturligt strategiskt (framtida monopol).

### Determinism
Rikedom/resurs dras ur samma seedade `Rng` i genereringspipelinen, i fast iterationsordning (radvis). Ingen ny RNG-konsumtion utanför generatorn. Samma seed → byte-identisk karta.

---

## 4. Terräng: hills (ingår)

`hills` ger rikedoms­gradienten (berg = rik malm/sten, kulle = måttlig, gräsland/skog = mager) och en extra hemvist för `wool`. **Hills är FRISTÅENDE (Samuel 2026-07-06):** de seedas som egna blobbar spridda över kartan — INTE bara som en bård runt bergen, precis som i verkligheten (kullar finns även långt från bergskedjor). Lägg alltså `hills` i samma blob-pipeline som mountain/forest (egen `hillsFraction` + eget blob-antal), efter berg men de får överlappa/gränsa fritt. Ull finns dessutom på gräsland (§3), så får-ekonomin är inte inlåst till kullar.

---

## 5. Större karta (§12 "storlek som formel")

Kartan är för liten (44×34). Skala upp så flera rika regioner och en riktig expansionsresa får plats:
- Höj bas­kartan (`createMapConfig.map`) och `mapSizing.baseArea` (kandidat: ~60×46 ≈ 2760 hexar; `baseArea` ≈ 2400 så en­grundare-omfånget bevaras proportionellt).
- Behåll storleks­formeln och garanterade startlägen (0.6) — bara skalorna ändras.
- Verifiera att `resourceDensity`/blob-antal skalar med ytan så resurstätheten känns lika (fler blobbar på större karta), inte glesare.
- **Pacing-lag (§12):** räckvidden (`rangeRadius`) styr NÄR spelare möts. Med större karta, säkerställ att `rangeRadius` fortfarande tillåter 1–2 submarkets runt huvudstaden men inte hela kartan. Tuna karta ELLER räckvidd, aldrig båda i samma pass.

---

## 6. Expansionsflödet — fixa buggarna + pacing (H3, nödvändig följeslagare)

Utan detta går de nya resurserna inte att fånga in. Tre fel + en pacing-fråga:

1. **Skalad grundningskostnad respekteras inte.** `previewSite` (mapGame.ts) och `FounderBotBase.decide` (founderBots.ts) använder **platt** `founding.cost`, medan kärnan tar ut `cost × costScaleFactor^n`. Följd: spelarklick avvisas TYST; boten tror den grundar men gör det inte (och räknar ändå upp `foundings`). **Fix:** en delad `foundingCostFor(ownerId)` i kärnan som både UI, preview och botar frågar. Preview visar rätt kostnad; boten grindar på rätt kostnad och räknar bara upp `foundings` vid FAKTISK grundning (kolla `cities.length` före/efter, som `MapController.foundCity` redan gör).

2. **Submarkets ska vara en billigare expansion.** I dag kostar hub och sub samma eskalerande pris → "lägg 1–2 submarkets snart" blir en vägg. **Fix:** submarket-grundning får egen, lägre kostnad (kandidat: `subFoundCost ≈ 0.4 × hub-baskostnad`, eller egen mildare eskalering). Rollen (hub/sub) avgörs redan vid `registerCity` (närmsta egna hub) — koppla kostnaden till samma beslut.

3. **Mildare eskalering + startkassa.** `costScaleFactor 1.6` + `MAP_START_CASH 15 000` stallar vid 2 städer. Kalibrera (kandidat: `costScaleFactor` ~1.3 för hubbar, submarkets billiga; `MAP_START_CASH` så flödet blir: 1 hub billigt → stabilisera på mat+trä → 1–2 submarkets inom rimlig tid ur egen inkomst). Runda tal, verifiera mot H3-testet.

4. **AI följer samma flöde.** RivalBot/FounderBot ska grunda huvudstad → få igång → expandera med submarkets, inte fastna på 2. När fix 1–2 sitter följer det nästan automatiskt (boten slutar "spendera" tick på misslyckade grundningar). Höj ev. `targetCities` när kostnaden tillåter fler.

5. **Tydligt UI-fel vid avvisat klick** (i dag tyst): visa varför (för dyrt / för nära / utom räckvidd) — `previewSite.reason` finns redan, se bara till att den når spelaren när en grundning nekas.

---

## 7. Tier-mappning (generalisera från hårdkodat par)

`perCapita` och tier-lyftet hårdkodar `beer`/`tools`. Generalisera till en liten tabell:
- **Village-bas:** grain, timber, fish (mat + ved).
- **Town-krav:** beer, cloth, salt (tier-varor som måste finnas i lager för lyft).
- **City-krav:** tools, steel.
- `perCapita(good, tier)` returnerar 0 under varans tier, bas vid/över. Tier-lyft kräver (som i dag) pop-tröskel OCH ihållande överskott OCH att minst tier-varorna finns i lager.

Behåll `beer→town, tools→city`-beteendet som specialfall så 0.7-tier-testerna kan uppdateras minimalt (eller gate:a de nya varorna bakom en tabell som defaultar till gammalt par i `testMode`).

---

## 8. Tester

- **`test:goods-integrity`** — alla `GoodMap`-strukturer täcker de nya varorna (emptyGoods, basePrices, consumptionPerCapita, RESOURCE_YIELD). Ingen `NaN`/undefined-vara läcker.
- **`test:richness`** — generera N seeds: bergsnoder (ironOre/stone) har högre snitt-rikedom OCH täthet än sten i skog; salt är sällsynt men rikt. Rik region går att särskilja från mager.
- **`test:no-tools-from-rock`** — en stad grundad enbart vid berg producerar `ironOre`/`stone`, INTE `tools` (regressionsvakt mot den fixade buggen). Tools uppstår bara via `steel`-kedjan.
- **`test:chains`** — ironOre + timber → steel → tools flödar i en simulering med rätt geografi; cloth flödar från wool. Längre kedja, priser andas (H1/H2).
- **`test:expansion-flow`** (H3) — spelare/bot med kalibrerad startkassa: grundar 1 hub, sedan ≥1 submarket inom rimligt tick-fönster ur egen inkomst; fastnar INTE på 2. Skalad kostnad respekteras (preview-kostnad = faktisk kostnad).
- **`test:founder-prefers-rich`** (H2) — FounderBot väljer rika resursregioner över magra över seeds.
- **`test:bigger-map`** — storleks­formeln ger den nya ytan; garanterade startlägen/spridning håller (0.6-golv).
- **Full gammal svit grön.** `testMode`/classic oförändrat. Determinism: samma seed → identisk karta+state. GreedyBot 78691 orörd.

---

## 9. UI

- **Kartan:** rita resursnoder med rikedom (t.ex. nod-storlek/ikon-intensitet: rik malmåder tydligt större än en mager stenbumling). Nya resurser får egna markörer/färger.
- **Stadspanel:** visa omlandets resursprofil med rikedom (redan `profileFromHinterland` — nu rikedomsviktad).
- **Grundnings-preview:** visa RÄTT (skalad) kostnad och submarket-kostnad; visa avvisnings-orsak tydligt.
- **Varulista/priser:** panelen måste rymma 11 varor läsbart (gruppera Lager 1 / Lager 2, ev. higher-tier visuellt avskilt).

---

## 10. Definition of done

- Alla tester gröna, determinism intakt, committat som egen milstolpe (0.11) på egen branch.
- **Samuels speltest:** (a) grundar jag en huvudstad billigt och får igång mat+trä? (b) kan jag snart (inte direkt) lägga 1–2 submarkets som fångar nya resurser? (c) känns rika vs magra noder — är en malm/sten-region värd att kämpa om? (d) syns de längre kedjorna (malm→stål→verktyg, ull→kläder) i handeln? (e) fastnar AI:n inte längre på 2 städer? (f) en runda till?
- TUNING.md: rikedomsband, ny varulista + recept, tier-tabellen, kart-/räckvidds­skalorna, grundnings­kostnads­fixen (skalad + submarket-pris + eskalering + startkassa), samt kvarvarande 0.8/0.9/0.10-flaggor.

---

## 11. Utanför scope

Kronan/auktioner (salt-monopol som mekanik väntar), klimatlager (frukt som grain-motsvarighet), verktygens produktivitets­bonus som aktiv effekt, kol som separat stål-input (använd timmer), vägar/tull, teknologi/räckviddsprogression, kompani/uppköp, omvärldshandel. Fokus 0.11 = **bredare ekonomi + rikedoms­geografi + större karta + fungerande expansion**, inget mer.

---
*Skapad 2026-07-06. Kedja: speldesign v0.1 → 0.1 → … → 0.9 "Sysselsättningen" → 0.10 "Migrationen" → denna. Källa: designdiskussion med Samuel 2026-07-06 (resurs-/rikedoms-/kart-riktningen).*
