# The Merchant's Reach — Prototyp 0.7 "Tempot & Tiers"
## Spec för Claude Code

> **Kontext:** 0.5 klar (Rivalen, 94 tester). Samuels speltest gav två fynd: (1) blitz-grundande — allt byggs dag 1, sen passiv inkomst = var-beslutet blir ETT beslut i stället för en resa; (2) städer saknar progression. 0.7 fixar båda: expansionstempo + stadstiers med tvåmotorstillväxt. Designdoc §10 (uppdaterad) är källan.
>
> **OBS:** Kartan (hex/floder/kust) är REDAN BYGGD som 0.6 (104/104 grönt). Denna spec heter därför 0.7 men bygger vidare på 0.6-koden. Grov balans gäller fortfarande — vi testar DYNAMIK (växer rätt städer?), inte siffror.

---

## 1. Tempo (litet, gör först)

- **Startkapital ned** (t.ex. 100k → 15k): räcker till 1 grundande + lite rutter/byggnader. Config-flagga `testMode` behåller 100k för gamla botsviter — regressioner ska inte skrivas om
- **Skalande stadskostnad:** kostnad × faktor^(antal egna städer), t.ex. 5k → 8k → 13k…
- **Rivalen ärver tempot automatiskt** (samma regler) — verifiera att den inte deadlockar med låg kassa (test §4)

## 2. Stadstiers

- **Village → Town → City** (Megalopolis = senare, 3 tiers räcker för att bevisa dynamiken)
- **Pop-klasser per tier:** Village = bas-pops (spannmål/timmer[bränsle]) · Town = +öl-krav · City = +verktygs-krav. (Kläder/vin finns inte i varulistan än — mappa mot befintliga 4 varor, notera i TUNING.md)
- **Tier-lyft kräver BÅDE** befolkningströskel **OCH** ihållande handelsöverskott (rullande fönster, t.ex. positiv nettohandel 200 av senaste 300 tick) **OCH** att tier-varorna finns tillgängliga (marknaden har öl att köpa). Fattig storby = fet Village — detta är kärnregeln, testas explicit
- Högre tier: mer befolkning möjlig, mer konsumtion (större marknad), ev. produktionsbonus (mild)

## 3. Tillväxt — tvåmotorsmodellen (§10)

- **Motor 1, naturlig:** försörjningskrav mötta → långsam procentuell tillväxt
- **Motor 2, migration:** handelsöverskott → extra tillväxt, OCH motsvarande utflytt från städer utan överskott (trögrörligt, §13 — ingen insta-död). Summan ska vara ungefär bevarande + naturlig tillväxt: migration flyttar folk, den skapar dem inte
- Befolkning driver konsumtion/efterfrågan dynamiskt (ersätter fast population) — decay/desiredStock följer med

## 4. Tester

- **`test:tiers-require-trade`** (kärnan): stad A med stort handelsöverskott når Town; stad B med samma befolkning men noll överskott gör det INTE. Fet Village-regeln bevisad
- **`test:migration-couples-cities`**: hubb med överskott växer snabbare; grannby utan tappar folk — trögt, ingen kollaps under X tickar
- **`test:pacing`**: med 15k start hinner en FounderBot inte grunda 3 städer före tick N (t.ex. 500) — expansion är en resa. Rivalen deadlockar inte: går plus och grundar ≥2 städer på 3000 tickar trots snål start
- **`test:demand-scales`**: tier-lyft ökar efterfrågan → priser/handel reagerar
- Full gammal svit grön (testMode-flaggan skyddar gamla siffror), determinism, GreedyBot-vakt

## 5. UI

- Tier-badge på stad (🏠/🏘️/🏛️) + befolkningssiffra som tickar
- Tier-lyft = toast + händelselogg ("Ekdala har blivit Town!") — dopamin
- Progress mot nästa tier synlig men VAG för spelaren ("växande handelsöverskott ✓, befolkning 340/500") — dev-läget får exakta siffror
- Migrationsflöden i dev-telemetri (räcker; visualisering = senare)

## 6. Definition of done

- Tester gröna, determinism intakt, committat per delmoment
- **Samuels speltest:** börja med EN stad och 15k. Domen: (a) kändes expansionen som en resa med beslut längs vägen? (b) blev du stolt när första staden nådde Town? (c) växte RÄTT städer (hubbar > avkrokar)? (d) en runda till?

## 7. Utanför scope

Megalopolis, kläder/vin/nya varor, submarknader, outpost-mekanik utöver "grunda Village", interplayer-handel, sjöfart.

---
*Skapad 2026-07-05. Kedja: 0.1 → 0.2 → 0.3 → 0.4 → 0.5 → 0.6 (kartan) → denna.*
