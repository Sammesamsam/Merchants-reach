# The Merchant's Reach — Prototyp 0.12 "Sundet"
## Spec för Claude Code

> **Kontext:** 0.7–0.11 byggda (tiers, tvåmotorstillväxt, submarknader/buffertmodell, arbetskraft, migration, 11 varor + rikedomsband, 132 tester). Playtest av 0.7-och-framåt gav samma dom varje gång: **kartan känns som en tabell, inte ett territorium.** Grundorsaken är inte estetisk utan mekanisk: frakten är **distansoberoende** (`fixedFee + perUnitFee×q`, platt restid) och vattenrabatten är en **boolean på staden** (`waterFactor 0.5` när båda städer har `hasWaterAccess`), inte en egenskap på *sträckan*. Ett läge = omlandsprofil + en flagga. Därför kan sund, flaskhalsar, vägar och tullkontroll inte existera som mekanik — de förutsätter alla att "omvägen är dyr", vilket kräver **sträckkostnad**. 0.12 lägger den grunden. Designdoc §11 + §12 (uppdaterade) är källan.
>
> **Numrering (viktigt):** Denna milstolpe placeras som **0.12**, inte 0.8. Substansen (distansberoende frakt, SE-Asien-karta) är en *foundational* omarbetning som saknas ännu — men 0.8 "Submarknader" är redan byggd. Se §0 för hur detta förhåller sig till kedjan 0.1→0.11.
>
> **Designprincip oförändrad:** grov balans, runda tal, ingen tuning-jakt. En milstolpe = en hypotes. **Kärnhypotes: när frakt kostar per steg blir avstånd, terräng och sund verkliga strategiska variabler** — annars är kartan bara vackrare, inte djupare. **Bygg INGEN kod på detta dokument ännu** (denna leverans = spec + designdoc + TUNING-rubrik). Koden byggs i ett separat pass.

---

## 0. Sekvensering & förhållande till kedjan (läs först)

- **Vad 0.12 gör:** byter ut den distansoberoende frakten mot **sträckkostnad** (pathfinding över hexar med terrängkostnad per steg, vatten billigare), och omformar kartgeneratorn mot **SE-Asien-arketypen** (få stora massor, äkta sund, öar i kedjor, öar grundningsbara) mätt med **grafmått** i regenereringsloopen.
- **Varför 0.12 och inte 0.8:** Sundet är egentligen ett *fundament* som borde ha legat före submarknaderna. Men 0.8 "Submarknader" byggdes redan **ovanpå den distansoberoende motorn** — §8:s buffertmodell lovar "flöde by→hub med restid (billigaste väg — vatten rabatterat)", men i dag använder de flödena platt `travelTime` + `waterFactor`-boolean. **0.12 aktiverar §8:s löfte retroaktivt:** när path-restid finns blir submarknadernas fördröjning geografiskt äkta. Vi flyttar alltså INTE submarknader; vi ger dem den sträckkostnad de förutsatte. Detta löser den flaggade posten *"distansskalad flödesfördröjning"* i 0.10:s kvarstående-lista.
- **Beroende:** bara på nuvarande motor + karta (0.11). Kan byggas nu.

---

## 1. Distansberoende frakt (§11) — KÄRNAN

Detta är själva pivoten. Allt annat i speccen tjänar den.

- **Ny fraktmodell:** kostnad och restid för en led beräknas på **faktisk väg** över hexar mellan käll- och målstad, inte på en platt avgift.
  - **Restid** = `Σ stepTime(hex)` längs kortaste vägen.
  - **Kostnad** = `Σ stepCost(hex) × q` (per lastenhet) `+ fixedFee` (behåll en liten fast avgift för lastning/hantering).
  - **Terrängkostnad per steg:** vatten billigast, slätt/kust mellan, skog/kulle dyrare, berg dyrast (eller ogenomträngligt). Rund tabell i config, tuna ej i detta pass.
  - **`waterFactor`-booleanen utgår.** "Vatten är billigt" faller nu ut ur att vattensteg har lägre `stepCost`/`stepTime` — inte ur en flagga på staden. `test:water-is-cheaper` skrivs om till att mäta detta per steg (§6).
- **Traversering (rekommenderad default, se §8 öppna frågor):** pathfindern får gå över både land- och vattenhex. Vattensteg är billigare. Skepp som *tech/vara* införs INTE här (§10) — detta är en abstrakt "transporten kan följa vatten där geografin tillåter", den minimala skiva sjöfart §11 kräver. Ett landlockat par tvingas landvägen (dyrt); ett par med kort sjöhopp får den billiga vägen. Det ÄR det som gör ett sund värt att kontrollera.
- **Path-cache (determinism + prestanda, ingenjörskrav):** kartan är statisk inom en match (även i `dynamics`-läge ändras inte terräng). Rutter är hub↔hub mellan fasta städer. **Beräkna och cacha `{pathCost, travelTime}` per `(src,dst)`-par vid ruttaktivering / kartladdning**, inte per leverans per tick. Detta är nödvändigt både för prestanda (undvik A* varje tick) och för determinismkravet "samma seed → identisk pathfinding". Cachen invalideras bara när kartan byts.
- **Founding-räckvidd blir path-medveten:** för att öar ska bli grundningsbara (§3) måste grundnings-räckvidden mätas via samma vattenmedvetna väg, inte ren hex-distans — en ö ett kort sjöhopp från kusten är då "nära". Se §3 + §5-gaten.
- **Submarknadsflöden ärver path-restiden:** by→hub-fördröjningen (§8-buffertmodellen) läser nu path-`travelTime` från samma cache. Ingen ny mekanik i submarknaderna — bara en äkta sträcka i stället för platt.

**Hypotes H1 (avstånd kostar):** två stadspar med *identiskt omland* men olika avstånd ger olika nettomarginal — det avlägsna paret lägre. Kärntestet `test:distance-matters`.

---

## 2. Kartans arketyp — Sydostasien, inte skärgård (§12)

- **Få stora landmassor, långa avstånd, äkta portar.** Målbilden är Malacka/Sydostasien: 2–3 kontinenter/stormassor + flera mindre öar, med sund som verkliga flaskhalsar. **Skärgårdslabyrint är uttryckligen bortvald** — fraktal kust ger många passager där alla är farbara och ingen kontrollerbar, vilket omöjliggör flaskhals-mekaniken.
- **Slät kust, få avsiktliga sund.** Generatorn ska hålla kustlinjen medvetet slätare (låg–måttlig kustandel) så att de sund som finns är få och kontrollerbara — motsatsen till 0.6:s "flikiga geografi".
- **Väsentligt större karta.** SE-Asien kräver rum för långa avstånd; kartan blir större än 0.6/0.11-formeln. **Exakta tal tunas senare** (öppen fråga §8). Behåll formeln `area = baseArea + perPlayerArea × spelarantal`, höj baslinjen.
- **Terräng-/resurslagret från 0.11 (11 varor, rikedomsband, hills) behålls** — det är ortogonalt mot geografins makroform.

**Hypotes H2 (sund kan kontrolleras):** generatorn levererar tillförlitligt ≥1 sund med hög omvägskvot över flera seeds. `test:chokepoint-exists`.

---

## 3. Öar: kedjor/bågar + grundningsbara (§12)

- **Öar i KEDJOR/BÅGAR mellan de stora massorna, aldrig slumpat strössel.** Bågar bildar väggar med få hål (förstärker sund); utspridda öar sänker omvägskvoten och återskapar den bortvalda labyrinten. Generatorn placerar öar deterministiskt längs bågar mellan massornas närmaste kuster, inte via uniform brus-spawn.
- **Öar ÄR grundningsbara** *(uttrycklig ändring mot 0.6, som lät öar vara kulisser tills sjöfart fanns).* En ö i ett sund ska kunna bli spelets hetaste läge: kontroll över den billiga vägen + hamnläge. Grundnings-validering mäter räckvidd via path-distans (§1/§5), så ett kort sjöhopp räcker.
- **Öarna måste förtjäna sin plats:** omvägskvoten (§4) mäts **efter** att öarna lagts ut. Om öarna sänker kvoten under tröskeln → regenerera.

**Hypotes H3 (öar förtjänar sin plats):** öar ligger klustrat i bågar mellan massor (mätbar klustring), inte uniformt spridda, och grundning på ö validerar korrekt. `test:island-chains` + `test:islands-are-foundable`.

---

## 4. Generatorn mäts med grafmått, inte estetik (§12)

"Ser ut som SE-Asien" är omätbart. Definiera dessa mått och använd dem som **regenereringsvillkor** — samma mönster som 0.6:s garanterade startlägen (`generateBalancedMap` regenererar seed+1, seed+2… tills villkoren klaras eller max försök nås).

| Mått | Definition | Villkor |
|---|---|---|
| **Omvägskvot** | För varje par av stora landmassor: kortaste segelbara väg genom passagen vs kortaste väg som undviker den. | Kräv **≥1** passage med kvot ≥ tröskel. Mäts EFTER öutläggning. |
| **Kustandel** | Andel landhex med minst en havsgranne. | Kräv **intervall**, inte maximering (låg = kontinental, hög = skärgård). |
| **Landmassefördelning** | Antal landmassor per storleksklass (connected components över landhex). | Assertion: **2–3 stora + flera mindre**. |
| **Vattennärhet** | Medelavstånd från slumpat landhex till närmaste segelbara väg. | Inom intervall (för mycket = kontinental öken, för lite = allt är kust). |

**Ingenjörsnot — omvägskvotens definition (förslag, inte låst):** "väg genom vs väg runt" kräver att man identifierar passagen. En ren, deterministisk formulering: beräkna **två kant-disjunkta kortaste segelvägar** mellan massparets närmaste kuster (Suurballe-liknande). Den kortaste går naturligt genom det smalaste sundet; den andra tvingas runt. `omvägskvot = längd(andra) / längd(första)`. Ett äkta sund ger hög kvot (alternativet är långt); en öppen kust ger kvot ≈ 1. Detta undviker att godtyckligt "peka ut" ett sund. Tröskeln lämnas öppen (§8) — kalibreras efter första körningen.

---

## 5. Determinism & regressionsskydd

- **Samma seed → identisk karta OCH identisk pathfinding.** Path-cachen (§1) beräknas deterministiskt; tie-breaking i A*/Dijkstra sker på **hex-index**, aldrig på RNG. **Pathfinding får inte konsumera engine-RNG** (samma invariant som rutter/botar).
- **Gata bakom befintlig `dynamics`/`testMode`-flagga.** Den distansoberoende frakten + `waterFactor`-booleanen ska leva kvar när gaten är AV, så att **0.4–0.7:s botsviter behåller sina siffror utan omskrivning**. Rekommendation: en ny config-egenskap (t.ex. `freight.distanceMode`) som `createMapConfig(seed, { dynamics:true })` slår på tillsammans med övrig dynamik; default (`testMode:true`) = gammal platt frakt + boolean. `geography`/`contested`/`coastLocations` + 0.11:s `kartan`-H4 kör kvar på den gamla modellen (opåverkade siffror).
- **GreedyBot-vakten (netWorth 78691) orörd.** Classic-läge (`createDefaultConfig`) har ingen karta → ingen väg → fall tillbaka till platt frakt. Rör inte tickordningen.
- **FounderBot:** behåll `WATER_BONUS 0.35` i den gatade-AV världen (skyddar `geography`/`coastLocations`). I distansläge blir vattenfördelen emergent ur path-kostnaden; om boten behöver path-medveten scoring där, håll det bakom samma gate (öppen fråga §8, rör inte legacy-siffrorna).

---

## 6. Tester (namngivna — testbara hypoteser)

Alla nya tester körs i distansläge (gatad). Namnge dem exakt:

- **`test:distance-matters`** (KÄRNTESTET, H1) — två stadspar med **identiskt omland** men olika hex-avstånd: det avlägsna paret ger **lägre nettomarginal** (högre path-kostnad + längre restid). Bevisar att avstånd kostar.
- **`test:water-is-cheaper`** (omskrivet, per steg) — en led vars kortaste väg går över vatten har lägre total fraktkostnad **per steg** än en likvärdig ren landled över samma antal steg. Ersätter 0.6:s boolean-baserade test.
- **`test:chokepoint-exists`** (H2) — generatorn levererar **≥1** passage med omvägskvot ≥ tröskel över flera seeds; en avsiktligt fientlig seed (ingen passage klarar tröskeln) **triggar regenerering** (samma regenskydd som `guaranteed-starts`).
- **`test:island-chains`** (H3) — småöar ligger i **kedjor mellan stora massor**, inte uniformt spridda (mät klustring, t.ex. nearest-neighbour-index eller andel öar inom bågkorridorerna vs slumpbaslinje).
- **`test:map-shape`** — kustandel OCH landmassefördelning inom sina intervall/assertions över flera seeds.
- **`test:islands-are-foundable`** — grundning på en ö (inom path-räckvidd via sjöhopp) validerar korrekt; en ö utom räckvidd avvisas.
- **Hela gamla sviten grön** (132) — legacy-läget kör oförändrat via gaten. **GreedyBot-vakten (78691) orörd.** Determinism per seed intakt (karta + pathfinding).

---

## 7. UI

- **Rutter ritas längs sin faktiska väg**, inte som ett rakt streck stad→stad. Paket rör sig längs path-hexarna via `travelTime` — spelaren SER att den billiga vägen följer vattnet och att omvägen runt ett sund är lång.
- **Vattenleder visuellt distinkta** från landled (behåll 0.6:s färgkodning, nu per segment: sjöben blå/tjocka, landben grå/streckade).
- **Sund/flaskhalsar läsbara:** geografin ska göra det visuellt uppenbart var den kontrollerbara passagen går (dev-overlay får rita omvägskvots-passagen).
- **Öar renderas som grundningsbara** (ingen "kuliss"-gråning); grundningsläget visar path-räckvidd (inte bara hex-ring) så spelaren ser att en ö är nåbar.
- Befintliga paneler (rutter, byggnader, tiers, sysselsättning, händelselogg, dev-telemetri) följer med.

---

## 8. Medvetet öppna frågor (lös INTE i detta pass)

- **Tröskel för "stor landmassa"** (behövs för omvägskvoten och massfördelningen) — config, tunas efter första körningen.
- **Omvägskvots-tröskeln** och **kustandels-/vattennärhets-intervallen** — kalibreras mot första generatorkörningen (mät fördelningen över många seeds, sätt intervall som fångar SE-Asien-känslan utan att förkasta för många seeds).
- **Exakt kartstorlek och östorleksfördelning** — större än 0.11, men talen tunas separat (tuna aldrig storlek + räckvidd samtidigt).
- **Traverseringsregler för vatten** — får en ren inlandsled "simma" genom vatten, eller krävs kustkontakt för att nyttja vattensteg? Default ovan (fri traversering, vatten billigare) är enklast; om det ger orimliga "genvägar genom havet" för landlockade par, kräv kustkontakt. Beslut efter mätning.
- **Path-medveten FounderBot-scoring i distansläge** — ersätter platt `WATER_BONUS` med äkta path-kostnad till grannar/marknad. Gatas separat; rör inte legacy-siffrorna.
- **Vägar/stigar (organisk mekanik), tull, hamnar som byggnad (§14)** — förutsätter sträckkostnad; byggs FÖRST efter att den finns. Kommer i senare prototyp.
- **Skepp som tech/vara + öppet-hav-crossing (§11)** — full sjöfart, senare. 0.12 ger bara den abstrakta sträckrabatten.

---

## 9. Definition of done

- Alla nya tester (§6) gröna; hela gamla sviten (132) grön via gaten; determinism (karta + pathfinding) intakt; **GreedyBot-vakten (78691) orörd**; classic-läge byte-identiskt.
- **Samuels speltest** på en ny SE-Asien-karta med distansfrakt. Domen:
  - (a) Kändes kartan som ett **territorium** i stället för en tabell?
  - (b) Läste du kartan efter **billiga vattenleder och kontrollerbara sund**?
  - (c) Var en **ö i ett sund** ett läge du ville ha?
  - (d) Kändes ett avlägset läge dyrare att handla från (avstånd = kostnad)?
  - (e) "En runda till?" med olika kartseeds.
- TUNING.md 0.12-sektionen fylld: terräng-stegkostnader/-tider, `fixedFee`-rest, omvägskvots-tröskel, kustandels-/vattennärhets-intervall, kartstorlek + regenereringsstatistik (hur ofta grafmåtten tvingar omgenerering).

---

## 10. Utanför scope

Full sjöfart (skepp som vara/tech, räckviddsteg, öppet-hav-crossing), vägbygge som objekt + tull + hamnar som byggnad (§14 — kräver denna sträckkostnad först), klimat/biomer (§12 klimatlagret), Azgaar-fullpipeline, budgivning om startlägen (snake-draft räcker), submarknads-*omdesign* (de aktiveras bara — ingen ny submarknadsmekanik), kronan/gilden, teknologiträd, path-medveten bot-omskrivning utanför gaten.

---
*Skapad 2026-07-24. Kedja: speldesign v0.1 (§11 + §12 uppdaterade) → 0.1 → … → 0.11 → denna (0.12). Substans-motivering: distansoberoende frakt är grundorsaken till att kartan känns som en tabell; 0.12 inför sträckkostnad så sund, avstånd och (senare) vägar/tull kan existera som mekanik.*
