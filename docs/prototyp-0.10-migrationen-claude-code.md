# The Merchant's Reach — Prototyp 0.10 "Migrationen"
## Spec för Claude Code

> **Kontext:** 0.8 klar (submarknader/huvudmarknader, buffertmodell, tvåkanalsinkomst, 120 tester). 0.9 "Sysselsättningen" klar (arbetskraftsbegränsad produktion — `L = pop × participation`, jobb-allokering efter lönsamhet, `glutFloor`-grind mot glut). Committad `577733f`. Speltest efter 0.9 avslöjade ett **kvarstående systemfel**: huvudstäderna (både spelarens och AI:ns) krymper mot befolkningsgolvet medan submarknaderna sväller. 0.10 fixar **vad som gör en plats attraktiv att flytta till** i en hub/sub-värld.
>
> **Designprincip oförändrad:** grov balans, runda tal, ingen tuning-jakt. **H-tes: befolkning ska flytta dit det finns ARBETE — inte dit varor råkar exporteras.** Ett välbyggt handelsnav ska växa för att det efterfrågar arbetskraft, inte krympa för att det "bara" omfördelar.

---

## 1. Diagnos — varför inversionen uppstår (0.7-modellen i hub/sub-världen)

Motor 2 (migration, `updateGrowthAndTiers`) styr flyttriktningen på **`smoothedBalance`** — ett EMA av tickens nettohandel (`export +`, `import −`, värderat till hubpris). Överskottsstäder (`smoothedBalance > surplusThreshold`) DRAR folk; alla andra DONERAR `migrationRate` av sin pop (ned till `minPopulation`-golvet).

I hub/sub-världen (0.8) bokförs handeln via `addTrade`:
- **Submarknad exporterar** överskott till poolen → `addTrade(subId, +värde)` → subens saldo blir **positivt** → subben drar folk.
- **Hubben** tar emot och omfördelar via poolen men bokför **inget eget exportöverskott** (den handlar inte med sig själv). Dess saldo ≈ 0 → hubben klassas som icke-överskott → **donerar folk till subbarna**.

Resultat: den ekonomiska motorn (hubben — pool, bruk, byggnader, courtage) blöder befolkning till sitt eget omland. Efter 0.9 blev det extra tydligt: överproducerande subbar hade stort exportsaldo och sög åt sig folk medan hubben tömdes till pop 25.

**Kärnfel:** "exportöverskott" är fel attraktivitetssignal. En hub är attraktiv för att den erbjuder ARBETE (förädling, hantering, sysselsättning), inte för att den nettoexporterar.

---

## 2. Designbeslut — migration följer arbetskraftsefterfrågan

0.9 räknar redan, per stad och tick, ett **arbetskraftsbehov** (`total need = Σ potential/productivity` över lönsamma sektorer) och ett **utbud** (`L = pop × participation`). Den kopplingen återanvänds som migrationens drivkraft:

- **Arbetskraftsgap** `gap = need − L` (i arbetarenheter):
  - `gap > 0` → **obesatta jobb** → staden är attraktiv → DRAR migranter.
  - `gap < 0` → **arbetslöshet/överskott av folk** → staden stöter bort → DONERAR migranter.
- **Migrationsriktning** ersätter `smoothedBalance`-signalen i Motor 2 med det **utjämnade arbetskraftsgapet** (EMA, samma trög­het som idag — jobb är ihållande, inte stötvisa som handel, men EMA ger stabilitet och determinism).
- **Bevarande + trögt + golv oförändrat:** summan av utflytt (från städer med negativt gap, ned till `minPopulation`) fördelas på städer med positivt gap **i proportion till gapet**. `migrationRate`-tak och `minPopulation`-golv som idag → grannar tappar folk men kollapsar aldrig (§13).
- **Tier-tak oförändrat:** en stad kan aldrig migreras över sitt tier-tak (`maxPopByTier`).

### Varför detta löser inversionen
- Hubben har bruk (förädling), byggnader och stor pool-genomströmning → högt `need` → positivt gap även med hyfsad pop → **drar folk och växer**.
- En liten timmerrik sub har litet `need` (få sektorer lönsamma efter grinden) → när dess pop passerat behovet blir gapet negativt → **slutar svälla, börjar donera**. Exakt beteendet du efterlyste: "varje invånare blir anställd i något; en person kan bara producera en viss mängd" — nu gäller det även VAR folk bor.
- Självförstärkande med 0.9: produktion är arbetskraftsgated OCH befolkning söker sig till arbete → jämvikt där varje stad bär den pop dess sektorer kan sysselsätta.

### Öppna kalibreringsval (runda tal, tune ej i jakt)
- `need`/`L` mäts i "arbetarenheter" (redan `potential/productivity`). Gapet är direkt jämförbart mellan städer → ingen ny skala behövs.
- Behåll `migrationRate 0.0025`, `migrationSmoothing 0.02`, `minPopulation 25` som start. Ny `surplusThreshold` för gap = 0 (positivt gap = attraktiv). Justera bara om ett speltest visar för snabb/långsam omfördelning.

---

## 3. Motor 1 (naturlig tillväxt) — liten men viktig justering

Idag växer en stad naturligt om försörjningen är mött (låg brist), upp till tier-taket. Det står kvar. **Men** en fullt bemannad stad (gap ≤ 0, arbetslöshet) bör inte fortsätta växa naturligt in i arbetslöshet:

- Lägg en mjuk broms: naturlig tillväxt gäller bara medan `gap ≥ 0` (det finns jobb att växa in i) ELLER pop under en liten baströskel. En stad utan obesatta jobb växer inte "gratis" — den måste först efterfråga mer arbete (fler sektorer/byggnader/tier).
- Detta stänger kryphålet där en självförsörjande men jobbfattig by ändå kryper uppåt i pop.

*(Om detta visar sig för hårt i test: behåll Motor 1 som idag och låt enbart Motor 2 sköta omfördelningen. Motor 1-bromsen är sekundär till huvudfixen.)*

---

## 4. Rivalen & determinism

- RivalBot rör inget: samma motor, samma signaler. Verifiera bara att AI-hubben nu **växer** i stället för att tömmas.
- Determinism intakt: gapet räknas från redan-deterministiska storheter (`potential` utan RNG, pop, priser). Ingen ny RNG-konsumtion. Fast iterationsordning över `state.cities`.
- Gated bakom `dynamics` (som all 0.7+-dynamik). `testMode`/classic oförändrat → GreedyBot-vakten orörd.

---

## 5. Tester

- **`test:hub-grows`** (kärntestet): hub + N submarknader, 3000 tick. Krav: hubbens pop **> minPopulation-golvet** och hubben är bland de folkrikaste i sin marknad. Inversionen (hub vid golvet medan subbar sväller) får INTE återuppstå. Kör ≥3 seeds.
- **`test:jobs-pull-migration`**: en stad med konstruerat obesatt arbetskraftsbehov (bruk/byggnader) drar folk från en jobbfattig granne; riktningen följer gap-tecknet, inte handelssaldot.
- **`test:migration-conserves`**: total befolkning bevaras över migrationssteget (utflytt = inflytt), ingen stad under `minPopulation`, ingen över sitt tier-tak. (Naturlig tillväxt undantagen — den skapar folk.)
- **`test:no-collapse`**: donerande grannar planar ut på golvet, kollapsar aldrig till 0 (§13).
- **`test:determinism`**: två körningar samma seed → byte-identisk state (pop-serier inkluderade).
- **`test:labor-migration-equilibrium`**: efter inkörning bär varje stad ungefär den pop dess sektorer kan sysselsätta (|gap| litet i jämvikt) — 0.9 och 0.10 samverkar.
- Full gammal svit grön, `testMode`/classic oförändrat.

---

## 6. UI

- Stadspanel: visa **sysselsättning** — arbetskraft (`L`), arbetskraftsbehov (`need`), och gapet som en enkel indikator ("söker folk" / "full sysselsättning" / "överbefolkad").
- Kartan: en subtil markör/pil på städer som drar respektive tappar folk (migrationsriktning), så spelaren SER varför en stad växer.
- Ingen ny paneltyp krävs — häng på befintlig stadspanel och rollindikator (0.8).

---

## 7. Definition of done

- Alla tester gröna, determinism intakt, committat som egen milstolpe (0.10).
- **Samuels speltest:** bygg ett hub-kluster och expandera. Domen: (a) VÄXER huvudstaden nu som marknadens centrum? (b) planar submarknaderna ut på en storlek som matchar deras arbete i stället för att svälla? (c) känns befolkningsrörelsen begriplig ("folk flyttar dit jobben finns")? (d) en runda till?
- TUNING.md: migrationssignalen (gap-EMA), Motor 1-bromsen, `surplusThreshold`-byte, kalibreringsnoter, samt de sedan 0.8/0.9 flaggade posterna (distansskalad flödesfördröjning, dubbeldipp, timmer-glut/efterfrågesänka).

---

## 8. Utanför scope

Timmerns efterfrågesänka (bygg/underhåll som konsumerar timmer — eget balanssteg), migration mellan spelare/marknader som förhandling, arbetslöshet som egen resurs/effekt utöver flyttsignal, pendling, åldersstruktur, AI som aktivt "rekryterar", fler varor.

---
*Skapad 2026-07-06. Kedja: speldesign v0.1 → 0.1 → … → 0.8 "Submarknader" → 0.9 "Sysselsättningen" (commit 577733f) → denna.*
