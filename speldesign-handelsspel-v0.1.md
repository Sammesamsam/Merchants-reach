# Designdokument v0.1 — The Merchant's Reach (arbetsnamn)

*Datum: 2026-07-02 · Status: Levande dokument, uppdateras löpande*

---

## 1. Vision

Ett ekonomiskt strategi- och territoriebyggarspel i långsam realtid där spelaren bygger ett
handelsimperium i ett kungadöme under perioden 1400–1700. Spelaren placerar strategiska städer,
utvinner och förädlar resurser och bygger ett nätverk som skapar monopol, kontrollerar handelsrutter
och påverkar priser. Konflikten är i första hand ekonomisk; en eventuell militär dimension hör hemma
sent i spelet och ska främst säkra eller bryta ekonomisk kontroll. Teknologisk utveckling förlänger
spelarens räckvidd steg för steg, från lokal byteshandel till interkontinental handel utanför kartans gränser.

**Inspirationskällor och vad som lånas:**

| Spel | Lånad mekanik |
|---|---|
| OpenTTD | Städer som konsumerar/producerar, logistik, långa sessioner |
| Banished | Progressiv byggnadsutveckling (nedtonad — ej ryggrad) |
| Europa Universalis 5 | Lokala marknader, räckviddsexpansion, automatiserbara system, trögrörliga priser |
| Offworld Trading Company | Karta med resurser, claims/auktioner, uppköpsseger, ekonomisk krigföring |
| Patrician 3 / Port Royale | Lagerbaserad prissättning, klassbaserad konsumtion |

## 2. Kärnloop

1. Läs kartan och välj ett strategiskt läge
2. Grunda och bygg upp en specialiserad stad
3. Utvinn råvaror och förädla eller sälj
4. Koppla städer med autonoma handelsrutter och nödvändig infrastruktur
5. Skapa monopol, kontrollera flaskhalsar och påverka priser
6. Återinvestera i byggnader, nya städer och teknologi
7. Repeat — tills en spelare når ekonomisk dominans eller vinner vid spelets slut

## 3. Spelarens roll

**Kärnsyssla (automatiseras aldrig):**
- Läsa karta, marknader, beroenden och pristrender
- Besluta var nästa stad grundas och vilken resurs eller handelsväg den ska kontrollera
- Placera och specialisera byggnader, samt prioritera teknologi och infrastruktur
- Välja när nätverket ska expandera, konsolideras eller användas för att påverka marknaden

**Automatiserbart (EU5-stil, valfritt):**
- Stadsoptimering (produktion, byggnadsval)
- Handelsrutter och logistik (karavaner/skepp sköter sig själva, handpillbart för marginaler)

**Designprincip:** Automation får aldrig vara strikt bättre eller strikt sämre än manuell styrning —
spelet ska alltid erbjuda ett viktigare strukturellt beslut att flytta uppmärksamheten till.

## 4. Tempo och format

- **Långsam realtid** (OpenTTD/EU5-känsla), långa sessioner
- Multiplayer med AI- och/eller mänskliga motståndare som spelar samtidigt

## 5. Ram och konfliktmodell

- Spelet utspelar sig inom ett **kungadöme** där kronans fred håller den tidiga konflikten ekonomisk; en eventuell militär dimension hör hemma sent i spelet
- **Kronan som neutral aktör:** auktionerar ut mark, säljer privilegier och monopolcharter, beskattar, lägger beställningar
- **Konflikt är ekonomisk:** budgivning om land och resurser, prisdumpning, uppköp, marknadsmanipulation
- Land tas via **auktioner** — vill du ha någon annans mark får du bjuda över

## 6. Progression

- **Tidigt spel:** familjefirma, lokal handel, häst-och-vagn och enkla roddbåtar
- **Mittspel:** handelskompani, regionala marknader, bättre skepp och vägar
- **Sent spel:** kompani med andelar (historiskt förankrat — VOC grundades 1602), interkontinental handel utanför kartan
- Milestones/teknologier låser upp nya varor, byggnader, transportmedel och räckvidd

## 7. Vinstvillkor

1. **Primärt: Ekonomisk dominans** — kontroll över strategiska resurser, handelsrutter, marknader och ekonomiska beroenden
2. **Senare fördjupning: Uppköpsseger** — när kompanier med andelar existerar kan spelare köpa majoritet i konkurrenter
3. **Fallback: Rikast vid spelets slut** — tematiskt ramad, t.ex. "kronan utser Rikets Handelsfurste år 1700"
4. **Möjlig krydda: Kronans gunst** — poäng för att uppfylla kungliga beställningar (ger sekundära mål för spelare som inte leder ekonomiskt)

## 8. Marknad och prissättning

### Marknadshierarki (huvudmarknader och submarknader)
- **Huvudmarknader** är de enda prisnoderna. **Submarknader** (mindre städer) har inga egna priser — de fraktar automatiskt sitt överskott till sin huvudmarknad och hämtar det de behöver (intern logistik, ej handel)
- **All handel sker mellan huvudmarknader** — även mellan spelarens egna. Submarknader handlar aldrig direkt med varandra eller med andra spelares städer
- **Varje stad tillhör exakt en huvudmarknad** (spelarens egen). Marknader delas inte mellan spelare
- **Ny huvudmarknad är ett spelarbeslut, inte en algoritm:** när riket växer köper spelaren marknadsrätt (charter/privilegium av kronan, jfr historiska stapelstäder) och utser vilken stad som blir ny huvudmarknad. Kräver förberedelse — basförsörjning bör finnas innan man kopplar om
- **Designskäl:** få prisnoder = beräkningsbart och läsbart (N² undviks), arbitrage och ekonomisk krigföring koncentreras till marknad↔marknad-lederna, som blir naturliga strategiska mål
- **Delat lager per marknad (buffertmodellen):** huvudmarknaden äger poolen och prisbilden. Varje submarknad har en liten **lokal buffert** (ej prisnod): produktion landar där, lokal konsumtion tas därifrån FÖRST; överskott flödar automatiskt till poolen med **fördröjning** (travel time by→hub, billigaste väg — vatten rabatterat) och underskott auto-fylls från poolen med samma fördröjning. Allt värderas till hubbens pris vid leverans — inga lokala priser, ingen per-stad-plånbok. Möjliggör hamnstads-mönstret: mainmarket inåt land + hamn-Village vid kusten som marknadens dörr mot sjörutter
- **By↔hub-flöden KLASSAS som handel:** stadens nettoflöde (export − import, värderat i hubpris) är dess **handelsbalans** (samma EMA som tillväxtmotorn §10/§13). Följd: submarknader kan tier-lyfta — en nettoexporterande by bygger överskott, en by som bara konsumerar förblir fet Village. Kärnregeln överlever marknadshierarkin
- **Tilldelning:** nya städer kopplas automatiskt till närmsta egna huvudmarknad (travel time). Vid charter av ny huvudmarknad **väljer spelaren** vilka egna städer som flyttas dit. Automatisk omkoppling med hysteres = framtida fråga (flip-flopp-risk)
- Huvudmarknader har extra attraktionskraft (handel dras dit) och växer snabbare

### Spelarens inkomst — tvåkanalsmodellen
- **Kanal 1, stadsnivå — netto-export-utdelning:** varje stad betalar ägaren en andel av sin utjämnade netto-export (EMA-handelsbalansen). Betalar för PLACERING + SPECIALISERING; felplacerade/importtunga städer ger noll. Distans straffar sig naturligt via fördröjning (kapitalbindning + dämpad EMA)
- **Kanal 2, marknadsnivå — courtage:** ägaren av en huvudmarknad tar X % av allt **absorberat** värde i poolen (samma absorptionsformel som byggnadsutdelningen — mättade varor förmultnar obetalt, no-money-printer intakt). Detta är "stor befolkning = pengar"-kanalen, grindat av tillväxtmotorn: stor pop kräver handelsöverskott, som kräver struktur
- **Loopen:** smart placering → specialisering → handel → migration → större pop → större konsumtion → courtage. Stad = kostnad dag 1, kassako år 10 — om placeringen var rätt
- **⚠️ Flaggor (TUNING.md, lös ej i förväg):** (a) dubbeldipp — samma vara ger export-utdelning i byn OCH courtage i hubben; accepteras tills mätt. (b) courtage får inte belöna självförsörjning — skyddas av att isolerade städer stagnerar (0.7), men ska TESTAS (`test:no-idle-empire`), inte antas

- **Lokala marknader** (EU5-noder, inte en global börs) — priset på stål skiljer sig mellan städer, vilket skapar arbitrage och komparativa fördelar
- **Lagerbaserad prissättning** (Patrician-modellen): pris = funktion av stadens lagernivå mot önskad nivå
- **Pristak och prisgolv** (Victoria 3-stil) förhindrar dödsspiraler
- **Trögrörliga priser:** priset rör sig gradvis mot ett target-pris när utbud/efterfrågan ändras. Belönar spelare som läser trender och agerar i förväg
- **UI-krav:** target-pris eller trendindikator måste visas — trögheten ska kännas förutsägbar, inte seg
- **Basproduktion/baskonsumtion:** städer producerar och konsumerar alltid en grundnivå baserat på befolkning, vilket stabiliserar marknaden
- **Omvärlden som stabilisator och slutspel:** en långsam, svåråtkomlig extern källa/sänka med stabila priser och stora volymer. Tidigt spel: onåbar. Sent spel: nås via räckviddsteknologi — stabilisatorn och slutspelsmålet är samma system

## 9. Varor

**14 varor i 3 lager.**

### Lager 1 — Råvaror (geografi avgör tillgång)
| Vara | Roll |
|---|---|
| Spannmål | Basmat, alla städer konsumerar (medelklimat) |
| Frukt | Funktionell motsvarighet till spannmål i varmt klimat |
| Timmer | Bygg + input till skepp |
| Järnmalm | Input till stål |
| Ull | Input till kläder (kallare klimat) |
| Fisk | Alternativ mat, kustfördel |
| Salt | Konservering, få fyndigheter → naturligt monopolobjekt |

### Lager 2 — Förädlat (kräver byggnader + teknologi)
| Vara | Recept | Roll |
|---|---|---|
| Stål | Järnmalm + timmer/kol | Verktyg, skepp |
| Kläder | Ull | Massexportvara |
| Öl | Spannmål | Konsumtionssänka för spannmålsöverskott |
| Skepp | Timmer + stål + kläder | **Ökar spelarens räckvidd** — vara och mekanik i ett |
| Verktyg | Stål | Ökar produktivitet i städer som köper dem |

### Lager 3 — Lyx/strategiskt (sent spel)
| Vara | Roll |
|---|---|
| Kryddor | Finns endast utanför kartan → skälet att nå dit |
| Silver | Near-money, få gruvor, kronan efterfrågar |
| Vin/lyxvaror | Rika stadsbor efterfrågar, driver sent konsumtionsspel |

**Designlogik:** Salt och silver = monopolkamp. Skepp och verktyg = varor som påverkar spelet, inte bara säljs. Kryddor = morot för räckviddsteknologi. Mat/öl = stabil bas.

*Notera: exakt varulista justeras — spannmål/frukt visar principen "olika skin, samma funktion" för rättvis start i olika klimat.*

## 10. Städer och befolkning

### Stadstiers
- **Village → Town → City → Megalopolis.** Nya städer grundas som Village (behöver bara basvaror)
- Högre tier låser upp **higher-tier pops** med krav på mer avancerade varor (Town: öl/kläder · City: verktyg/lyx · Megalopolis: allt + vin/kryddor) — kopplar direkt till varulistans tre lager (§9)
- **Tier-lyft kräver handelsöverskott, inte bara storlek** — en fattig storby förblir en fet Village. Higher-tier pops flyttar bara in där varorna de kräver finns

### Tillväxt — tvåmotorsmodellen
- **Naturlig tillväxt (långsam, universell):** möts försörjningskraven växer befolkningen ("folk får barn")
- **Migration (snabb, selektiv):** handelsöverskott ger extra tillväxt — framgångsrika städer suger folk från omlandet. Hubbens boom är avkrokens broms; migrationen kopplar ihop städers öden (jfr trögrörlig migration §13)
- Städer utan handelsöverskott kan fortsätta växa långsamt men faller efter i tiers

### Konsumtion
- **Klassbaserad konsumtion** (Patrician-stil): fattiga efterfrågar mat och öl, rika efterfrågar kläder, vin och lyx — klassmixen följer tier
- Byggnader ger förädlingskapacitet och uppgraderas via teknologi

### Expansionsfilosofi
- Spelet börjar med EN stad; expansion sker över tid via små outposts (Villages) som växer med framgång — inte alla städer på dag 1. Varje nytt grundande fattas med ny information (priser, rivalens drag)

## 11. Transport och räckvidd

- **Transportprogression konkretiserar räckvidden:** roddbåt → kogg → karavell (arbetsexempel). Spelaren ser sin räckvidd växa i hamnen
- **Vattenvägar är överlägsna:** sjö- och flodtransport avsevärt billigare än landtransport (historiskt ~10x). Floder blir handelsmotorvägar, flodmynningar strategiska lägen. **Realiserat mekaniskt (Sundet, 0.12):** frakt OCH restid beräknas på FAKTISK VÄG över hexar med kostnad PER STEG — vatten billigare per steg än land — så avstånd och terräng styr marginalen. Den distansoberoende modellen (`fixedFee + perUnitFee×q`, platt restid) och `waterFactor`-booleanen på staden utgår. Börja milt mot ~10x-riktmärket, tuna inte
- **Landtransport:** häst-och-vagn, dyr och kort räckvidd, begränsar tidig expansion
- Skepp krävs för handel över hav och floder; bättre skepp = längre räckvidd och större volymer
- **Hamnar krävs för sjöhandel (0.13):** en sjöled kräver hamn i BÅDA städerna — hamnar finns i storlekar (wharf → dock → port) som avgör genomströmning (kapacitet). Utan hamn faller en fastlandsled tillbaka på (dyrare) landväg; en ö utan landförbindelse kan inte handla alls utan hamn. Sjöleveranser bär större laster än land → billigare per vara, kapat av hamnstorleken. Se §14

## 12. Kartan

- **Hex-grid** — uniforma grannar, enkla radier (omland/ensamrätt/räckvidd som hexringar), naturliga flodkanter. Mekanik före estetik
- **Arketyp: arkipelag med många stora öar (omtag efter 0.12-speltest).** MÅNGA stora öar av NATURLIGA, oregelbundna former spridda över ett stort hav — inte en central kontinent, inte en cirkel-med-sund. *(Ändring mot den ursprungliga "Sydostasien, få stora massor + carvat sund"-idén: den gav en enda ellips med ett rakt streck igenom och kändes konstlad. Öppen arkipelag med organisk fBm-kust läser bättre som ett territorium.)* Ett KONTROLLERBART sund uppstår ändå naturligt mellan de närmaste stora öarna och väljs fram av grafmåtten
- **Vatten är billig transport (§11) — och avstånd kostar:** frakt beräknas på FAKTISK VÄG över hexar, terrängkostnad per steg och vatten billigare per steg (den gamla `waterFactor`-booleanen på staden utgår). Följd: kustlinje, flodmynningar och SUND blir guldlägen och kontrollerbara flaskhalsar, inte bara pixlar — omvägen runt ett sund är dyr eftersom den är LÅNG
- **Öar ÄR grundningsbara.** En ö vid ett sund kan bli spelets hetaste läge (kontroll + hamn). *(Ändring mot 0.6, som lät öar vara kulisser tills sjöfart fanns — sträckkostnaden gör dem meningsfulla redan nu.)*
- **Naturliga former, inte cirklar.** Landformerna byggs av fraktalt brus (fBm) → oregelbundna, flikiga kustlinjer. Mätbart via form-oregelbundenhet (omkrets/√yta ≫ en cirkels ~3.5) som ett regenereringsvillkor: en karta med runda "klumpöar" förkastas
- **Genereringen mäts med GRAFMÅTT, inte estetik:** generatorn regenererar (samma mönster som 0.6:s garanterade startlägen) tills geografin klarar mätbara villkor — **omvägskvot** (minst ett kontrollerbart sund mellan de närmaste stora öarna, väg-runt ≥ tröskel × väg-genom), **kustandel** inom intervall, **antal stora öar** (flera, inte en klump) och **form-oregelbundenhet** (naturlig, ej cirkulär). Klaras inte villkoren → nästa seed
- **Genereringspipeline:** fraktalt höjdfält (fBm) → vatten/floder → resurser i kluster → (senare: klimat). Självförsörjande lägen ska vara sällsynta — geografin skapar interdependensen
- **Storlek som formel, inte konstant:** yta skalar med spelarantal och är VÄSENTLIGT större än 0.6:s baslinje (en arkipelag behöver rum för många öar och långa sjöavstånd); generatorn garanterar N dugliga startlägen per spelare (FounderBot-scoring). Pacing-hierarki: räckvidden styr NÄR spelare möts, kartan bara OM — tuna aldrig båda samtidigt
- **Rättvis process i stället för balanserad karta:** (1) hela kartan synlig före start, (2) startval via turordning/snake draft eller budgivning — bästa läget kostar mer startkapital, obalans prissätts bort av spelarna, (3) sanity-golv: kartan regenereras om för få dugliga lägen finns eller topp-lägena skiljer för mycket
- **Startskydd mot griefing:** större ensamrätts-radie vid första staden (startExclusionRadius > cityExclusionRadius) — aggressiv grannstart möjlig, sabotage-start omöjlig

*(Tidigare beslut behålls: klimatdiversitet med funktionellt likvärdiga basvaror per klimat — spannmål/frukt — införs när klimatlagret byggs. Vägar/stigar, tull och hamnar som byggnad (§14) förutsätter sträckkostnad och byggs efter att den finns — Sundet (0.12) lägger grunden.)*

## 13. Stadsgrundande och stadsstyrning

### Grundande
- **Fri placering:** städer grundas var som helst på kartan, mot kostnad i pengar och/eller resurser
- **Krav:** inom spelarens räckvidd + tillräckligt avstånd till existerande städer
- **Ensamrätts-radie:** varje stad skapar en zon där andra spelare inte kan grunda städer. Radien skalar svagt med stadens storlek/räckvidd. Egen radie kan skilja sig från radien mot andra spelare
- **Köpbar mark:** spelare kan lägga bud på andras landområden och städer — ägaren accepterar eller avböjer
- **Spelstart:** första staden placeras fritt. Kartinformation om resurser finns tillgänglig → avvägning mellan att välja snabbt (första tjing) och att leta optimalt läge

### Tillväxt och migration
- Städer börjar som byar och växer via naturlig befolkningstillväxt och inflyttning (rikedom och strategiskt läge attraherar)
- **Trögrörlig migration:** befolkning flyttar mellan städer vid t.ex. matbrist, men långsamt — press utan insta-död. Öppnar för ekonomisk krigföring (svält ut en konkurrents stad via marknaden)
- Större befolkning = starkare ekonomi men högre krav (mer mat, fler varor)

### Styrning: spelaren som investerare, inte borgmästare
- **Städer är autonoma:** staden bygger själv utifrån lokala priser (dyr öl → någon bygger bryggeri)
- **Spelaren styr via investeringar och privilegier:** finansiera byggnader (och äga andel i dem), ge marknadsprivilegier, subventionera invandring
- **Inkomstmodell (se §8 tvåkanalsmodellen):** ägaren tjänar på netto-export per stad (placering/specialisering) + courtage på konsumtion i egna huvudmarknader (befolkningsbas). Ingen inkomst för att bara ÄGA — en stad utan handel är en kostnad
- Löser automationsparadoxen: handpåläggning accelererar, ersätter inte

## 14. Vägar och hamnar

### Vägar

- **Hybridmodell:** stigar uppstår organiskt där handel flödar (visuell feedback på var ekonomin lever)
- **Uppgraderingar är ägda investeringar:** grusväg → stenväg → landsväg. Kostar pengar, ger räckvidd och kapacitet
- **Strategiskt byggande:** spelare kan även bygga helt nya vägar proaktivt där ingen handel ännu finns ("bygg vägen, så kommer handeln")
- **Tull:** ägda vägar kan beskatta andra spelares transporter — passiv inkomst och territoriell kontroll utan våld
- Vägar ger räckvidd, men mindre än vattenvägar
- Infrastruktur fungerar som pengarsänka i sent spel

### Hamnar (sjöfartens infrastruktur)

- **Sjöhandel kräver hamn i båda ändar:** en led kan bara nyttja den billiga sjövägen (§11) om båda städer har hamn. Utan hamn faller fastlandsleder tillbaka på landväg (dyrare, aldrig blockerad — §15-principen "alternativa rutter finns, bara dyrare"). En ö utan landförbindelse är HÅRT grindad: ingen hamn = ingen länk till sin hub (§8-submarknaden isoleras)
- **Storlekar = genomströmning:** wharf → dock → port (stigande kapacitet). Hamntier kapar sjö-throughput (laststorlek/samtidiga leveranser) — en liten wharf stryper även ett perfekt sund, så uppgradering är ett äkta beslut och trånga passager känns trånga. Grovt tier-gate: en `port` kräver Town+ (jfr charter §8)
- **Sjö bär mer per resa → billigare per vara:** sjöleveranser flyttar större laster än land; det är hamn-kapaciteten (inte per-steg-rabatten §11) som är den stora ekonomiska spaken. Håll de två skilda så "sjö är billigt" inte dubbelräknas
- **Ägd infrastruktur, sätter upp tull:** hamnar är ägda byggnader (återanvänder investeringssystemet §13) — en hamnägare vid ett sund kan senare beskatta andras sjöleveranser (tull, som ägda vägar ovan): territoriell kontroll utan våld
- **Öppna frågor (tunas/avgörs vid bygget):** hamnbyggkostnad + pacing (flera hamnar innan sundet lönar sig), exakt kapacitetsmappning (last/resa vs samtidighet), om floder kräver mindre hamn (jetty) eller ingen. Full skeppsmekanik (skepp som vara/tech, öppet-hav) är fortfarande senare

## 15. Ekonomisk krigföring och diplomati

### Verktygslåda
- **Strategiskt landägande:** köp flaskhalsar (vägar, mynningar) och beskatta — motvikt: alternativa rutter finns alltid, bara dyrare
- **Prisdumpning:** sälj under kostnad tills konkurrentens produktion blöder
- **Corner the market:** köp upp utbudet av knappa varor (salt, silver), sälj till ockerpris
- **Auktionskrig:** bjud upp mark för att dränera motståndarens kassa — med risk att bli sittande med den
- **Kronan som vapen:** lobba/muta för privilegier (exklusiva säljrätter, tullar mot konkurrenter). Dyrt, tidsbegränsat, kan snos av högstbjudande
- **Sno kronans beställningar:** underbjud konkurrenter på kungliga kontrakt
- **Lånemarknad:** låna ut till pressade konkurrenter, säg upp vid sämsta tillfälle
- **Andelskrig:** kursmanipulation och fientliga uppköp (sent spel, via kompanimekaniken)
- **Ej med:** spioner/sabotage av byggnader — dold-informationssystem utanför marknadslogiken

### Transparens och bulvaner
- **Default: full transparens** — alla ser vem som handlar och manipulerar
- **Anonymitet som köpt tjänst:** handla via gildens mäklare/bulvaner mot avgift → "okänd köpare"
- **Avslöjande:** motståndare kan betala gilden för att gräva fram vem som ligger bakom
- **Balansknapp:** kostnad för bulvan vs kostnad för avslöjande styr hur mycket intriger som lönar sig

### Rykte
- Avslöjade svek och brutna avtal kostar rykte hos kronan och gilden
- Lågt rykte = dyrare privilegier, sämre auktions- och avtalsvillkor

### Handelsavtal och allianser
- **Mekaniska kontrakt** med bindande villkor: tullsänkningar/tullfrihet i valda vägar/städer/marknader, leveranser av varor, betalningar
- **Brytbara men kostsamma:** avtalsbrott skadar rykte — intressen ändras, förräderi är möjligt men har ett pris
- **Kombination med bulvaner:** samarbeta öppet via avtal, underminera i smyg via mellanhänder — tills du åker fast

## 16. Kronan och gilden

### Kronan — spelets enda NPC-aktör
- **Roll:** regelsättare och storkund. Girig, inte lojal — säljer till högstbjudande varje gång
- **Auktioner:** mark, monopolcharter, tidsbegränsade privilegier. Regelbundna intervall + händelsestyrda ("kronan behöver pengar")
- **Beställningar:** kungliga kontrakt (t.ex. 500 stål till fästningsbygge) med deadline — bästa bud vinner. Ger sekundära mål och styr efterfrågan
- **Skatt:** procentuell, förhandlingsbar via rykte/privilegier
- **Kronans gunst** som valuta: tjänas via kontrakt, spenderas på privilegier
- **Anti-snöbollning:** privilegier är tidsbegränsade och auktioneras om — den rike kan inte köpa permanent övertag

### Gilden — infrastruktur, inte aktör
- **Gildhus är byggnader i städer.** Husets nivå avgör vilka tjänster som finns: marknadsplats → mäklare/bulvaner → kontraktsregister → lånekontor
- **Autonom tillväxt:** gildhuset uppgraderas av sig självt i takt med stadens rikedom och handelsvolym — spelare kan inte köpa/sponsra uppgraderingar (gilden hålls okorrumperbar). Avancerade tjänster finns därmed bara där ekonomin är het
- Regionala gilden uppstår organiskt ur geografin (gildhus per stad), ingen separat gild-AI
- **Tjänster:** courtage på handel (pengarsänka), bulvantjänster, avslöjandegrävningar, kontraktsregistrering, lån
- **Avtal görs mellan spelare** — gilden registrerar och verkställer påföljder mekaniskt, den "dömer" inte med egen vilja

### Rykte — regionalt och resande
- Rykte lagras **per gildhus/region**, inte globalt
- Svek i en region påverkar först lokalt — men **ryktet reser med handelsvägarna** och sprids i takt med att världen kopplas samman
- Lågt rykte = högre courtage, ingen tillgång till bulvaner, sämre lånevillkor, sämre avtalsvillkor
- Sent spel: världen är sammankopplad → ingenstans att gömma sig

## 17. Teknologi

- **Grenat, klassiskt träd** med tre grenar som speglar spelets system:
  - *Transport & räckvidd* — skepp, vägar, navigation, kartografi
  - *Produktion* — förädlingskedjor, verktyg, byggnadsuppgraderingar
  - *Handel & finans* — kontraktsformer, lån, bulvantekniker, kompaniformen (låser upp andelar/uppköp)
- **Bas-rate från byggnader:** bibliotek och skolor i städer ökar forskningstakten
- **Aktivitetsdriven bonus:** praktik driver kunskap — mycket sjöhandel boostar transportgrenen, mycket förädling boostar produktionsgrenen, mycket avtal/finansaktivitet boostar handelsgrenen
- **Diffusion via handelskontakt** (EU-stil): teknologi sprids billigare till den som handlar med en teknologiledare — inbyggd rubber banding
- **Designtema:** rykte, teknologi och omvärldskontakt reser alla längs handelsvägarna

## 18. Kompani- och andelsmekaniken

### Familj vs kompani
- **Spelaren är familjen** — oköpbar, äger alltid sitt säte (huvudstad + kärnland)
- **Privat läge (spelstart):** en plånbok, familjen är firman, alla inkomster är dina. Ingen utdelningslogik
- **Kompanibildning är ett val, inte en milestone:** låses upp via teknologi (handelsgrenen). Tillgångar flyttas in i kompaniet, andelar kan säljas
- **Dilemmat:** privat = trygg men kapitalbegränsad · publik = raketbränsle (andras pengar) men köpbar

### Kapital och likviditet
- **Gilden som market maker:** vid börsintroduktion köper marknaden (gilden/passiva investerare) andelarna till värderingspris → säljaren får alltid sitt kapital. Spelare köper sedan från detta free float
- **Värdering:** tillgångar i landet + inkomstström + innehav i andra kompanier, påverkad av utdelningsnivå

### Två plånböcker (endast publika)
- **Kompanikassan:** handelsinkomster, bygger städer/skepp/vägar — kan INTE köpa andelar i andra
- **Familjens privata kassa:** fylls via utdelning — enda vägen till uppköpsmakt
- **Utdelningspolicy som slider:** X % av vinsten delas ut. Hög utdelning = privat makt + högre kurs, men läcker till minoritetsägare. Låg utdelning = snabb expansion men låg kurs = billig att köpa in sig i. Girighet = sårbarhet

### Uppköp
- **Uppköpt = förlorat** (Offworld-modellen): tillgångarna integreras i köparens imperium, spelaren är ute
- **Uppköp ska vara svårt före slutspelet:** litet free float tidigt + enorma kapitalkrav gör elimination till crescendo, inte tidig sortering
- **Skyddsräcke:** endast kompanier kan ta majoritet i kompanier — privata familjer kan äga minoritetsposter (utdelningsinkomst, insyn, förhandlingskort) men aldrig sluka någon. Vill du bli rovdjur måste du själv bli köpbar

### Möjlig incitamentspak (vid behov)
- **Kompanicharter för oceanhandel:** handel utanför kartan kan kräva charter från kronan (historiskt: VOC). Aktiveras om incitamentet att gå publik visar sig för svagt i speltest

## 19. Omvärldshandel (slutspelet)

### Struktur
- **Fjärrhamnar i kartkanten** — fasta destinationer utanför kartan (nås med tillräcklig räckvidd + skepp). Varje hamn har egen handelsprofil (köper vissa varor dyrt, säljer t.ex. kryddor)
- Eventuellt krav: kompanicharter från kronan (se §18)

### Export — huvudfunktionen
- **Stabila men mättningsbara priser:** fasta baspriser som långsamt sjunker vid överdumpning — omvärlden får aldrig bli bättre än intern handel, bara ett komplement
- **Konkurrens via kapacitet:** ingen äger en fjärrhamn; charter + konvojplatser begränsar volym → spelare tävlar om andelar av flödet. Först på plats = feta marginaler tills andra kommer ikapp

### Import — dum och dyr nödventil
- Fjärrhamnar säljer basvaror till **fast pris = internt pristak + rejäl premie** (~+50 %) plus frakttid
- **Funktion: tak på monopolpriser** — corner-the-market förblir lönsamt (det SKA svida) men kan aldrig kväva en spelare helt. Premien är balansknappen
- Kryddor omvänt: fast inköpspris i fjärrhamnen, fraktas hem och säljs på interna marknaden

### Risk
- Långa rutter kan drabbas av storm/pirater (utanför kungadömets fred)
- **Försäkring via gilden** — ännu en gildtjänst och pengarsänka

### Hjälplinor för eftersläntrare (redan i designen)
- Exportsänkan garanterar efterfrågan · tech-diffusion via handel · kronans beställningar · gildens lån

## 20. Matchparametrar och events

- **Matchlängd:** 5–15 timmar, sparbara sessioner (spelas över flera kvällar, EU-stil)
- **Antal spelare:** designmål 4–6 (färre = tomt på intriger, fler = kaos på karta och marknader)
- **Events:** ja, milda men marknadspåverkande — pest, missväxt m.m. skakar om priser och skapar comeback-fönster
- **Omvärldsevents:** händelser utanför kartan ("krig i Levanten") höjer/sänker fjärrhamnarnas priser → export/import går i vågor, slutspelet får puls

## 21. Namn

- **Arbetsnamn: The Merchant's Reach** — fångar handel + räckviddsmekaniken. Känd svaghet: samhällsbygge/infrastruktur-dimensionen syns inte i titeln
- **Shortlist för omprövning:** Charter · Charter & Crown · Merchant's Charter · Mercantile Dynasty · Ledger & Legacy · Factori
- Titeltest: mät vilken folk *minns* dagen efter

## 22. Öppna frågor

Den aktuella prioriteringen och de kvarvarande designfrågorna finns i
[`docs/vision-och-roadmap.md`](docs/vision-och-roadmap.md). Nästa milstolpe är strategisk kontroll:
resursandelar, monopol, importberoenden och kritiska handelslänkar. Full militär, krona,
teknologiträd, multiplayer och kompani/uppköp väntar tills stads- och handelsloopen bär dem.

---

*Beslutslogg: Alla beslut ovan fattade i designdiskussion 2026-07-02.*
