# The Merchant's Reach — Prototyp 0.13 "Hamnar"
## Spec för Claude Code

> **Kontext:** 0.12 "Sundet" (spec: [`docs/prototyp-0.12-sundet-claude-code.md`](prototyp-0.12-sundet-claude-code.md)) inför **sträckkostnad** — frakt/restid beräknas på faktisk väg över hexar, vatten billigare per steg, SE-Asien-karta med äkta sund, öar grundningsbara. Men i 0.12 är sjötraversering fortfarande **abstrakt** ("transporten kan följa vatten där geografin tillåter"). 0.13 lägger **hamnekonomin** ovanpå: sjöhandel kräver **hamn i båda ändar**, hamnar finns i **storlekar** (wharf → dock → port) med olika **kapacitet**, och en ö-submarknad måste ha hamn för att alls koppla mot sin hub. Designdoc §11 + §14 (uppdaterade) är källan.
>
> **Beroende:** 0.13 **kräver att 0.12 är byggt först** — hela mekaniken hänger på path-modellen + path-cachen från 0.12. Bygg inte 0.13 innan 0.12:s tester är gröna.
>
> **Designprincip oförändrad:** grov balans, runda tal, ingen tuning-jakt. En milstolpe = en hypotes. **Kärnhypotes: hamnar gör kust-/öläget till ett investeringsbeslut och gör sund kontrollerbara (kontroll = hamn vid passagen)** — annars är sträckkostnaden bara friktion, inte territoriell makt. **Bygg INGEN kod på detta dokument i detta pass** (leverans = spec + designdoc §11/§14 + TUNING-rubrik). Koden byggs efter 0.12.

---

## 0. Sekvensering & vad som ändras mot 0.12

- **0.12 lämnar efter sig:** fri (abstrakt) sjötraversering — en rutt får följa vatten billigt där geografin tillåter, utan infrastruktur. Öar nås via ett gratis sjöhopp.
- **0.13 grindar sjötraverseringen bakom hamnar (Modell A):** en rutt får bara använda **vattensteg** om **båda** ändstäderna har hamn. Utan hamn tvingas fastlandsleder på landväg (dyrare); en ö utan landförbindelse blir isolerad tills hamn finns.
- **Rework mot 0.12 (väntat, flaggat i 0.12 §1/§8):** 0.12:s `test:islands-are-foundable`/`test:water-is-cheaper` antar fri sjötraversering. I 0.13 stramas ö-nåbarhet till hamn-gated — dessa tester uppdateras (grundning på ö = ok, men **handelslänken** kräver hamn). Detta är avsiktligt: 0.12 bevisar geometrin, 0.13 bevisar hamnekonomin.
- **Aktiverar §8 fullt ut:** submarknadsflöden by→hub (som 0.12 gav äkta path-restid) blir nu även **hamn-gated** för sjöben — en kust-/ö-submarknad är marknadens dörr mot sjörutter bara om den har hamn.

---

## 1. Hamnar som byggnad (§14)

- **Ny byggnadstyp `port` i tre storlekar:** `wharf` (liten) → `dock` (mellan) → `port` (stor), stigande **kapacitet**. Återanvänder investerings-/byggnadssystemet (0.3) — kostnad, byggtid, ägande, bokförd tillgång. Ingen ny ägandekod.
- **Tier-gate mot stadstier (grov):** en `wharf` kan byggas i vilken kust-/östad som helst; `dock`/`port` kräver Town+ (samma anda som charter-grinden §8 — en by bär inte en storhamn). Rund gate, tuna ej.
- **Kräver vattenaccess:** bara städer med `hasWaterAccess` (kust/flod, från 0.6) kan bygga hamn. En ren inlandsstad kan det inte.
- **Uppgradering, inte omval:** wharf → dock → port är uppgraderingssteg (som väg-tiers §14), inte tre separata byggnader.

---

## 2. Hamnkrav för sjöben (§11) — Modell A med graciös degradering

- **Sjösteg gated av hamn i båda ändar.** 0.12:s pathfinder får en ny regel: **vattensteg är tillåtna för en rutt endast om både käll- och målstad har hamn.** Saknas hamn beräknas rutten som ren landväg.
- **Fastland utan hamn → landväg (aldrig blockerad):** handel dör inte utan hamn, den blir bara dyrare (§15: "alternativa rutter finns alltid, bara dyrare"). Hamnen är en **uppgradering** som låser upp den billiga sjövägen.
- **Ö utan landförbindelse → hård grind:** en ö saknar landväg till fastlandet. Utan hamn i båda ändar finns **ingen** väg → en ö-submarknad isoleras från sin hub (lokal brist, ingen tier-lyft) tills hamn byggs. Det ÄR "bygg hamnen först"-satsningen som gör en ö i ett sund till ett verkligt strategiskt mål.
- **Path-cache-integration (0.12):** hamn-status påverkar vad path-cachen returnerar för ett `(src,dst)`-par. Cachen invalideras när en hamn byggs/uppgraderas i någon av ändpunkterna (inte per tick). Fortsatt deterministiskt, ingen RNG.

**Hypotes H1 (hamnar gör läget till en investering):** ett kust-/öpar handlar via den dyra landvägen (eller inte alls, för ön) tills hamnar byggs; efter hamnbygge öppnas den billiga sjövägen. `test:sea-needs-ports` + `test:island-needs-ports`.

---

## 3. Kapacitet = genomströmning (§14)

- **Hamnstorlek kapar sjö-throughput**, inte per-steg-kostnaden (den är 0.12:s domän). Rekommenderad ratt: **hamntier sätter ett tak på sjö-laststorlek per leverans** (och/eller antal samtidiga sjöleveranser genom hamnen). En liten `wharf` stryper även ett perfekt sund → uppgradering är ett äkta beslut; en trång, hårt trafikerad passage *känns* trång (kongestion).
- **Kapaciteten är min över ändpunkterna:** en led begränsas av den mindre av de två hamnarna (en storhamn hjälper inte om andra änden är en wharf).
- **Håll det till en spak i M1.** Välj laststorlek ELLER samtidighet först (inte båda) för att hålla tuningen ren; den andra kan läggas till om M1 visar att den behövs. (Öppen fråga §8.)

**Hypotes H2 (kapacitet stryper):** större hamn → högre sjö-throughput; en wharf kapar volymen även på ett kort sund. `test:port-capacity-throttles`.

---

## 4. Sjö bär mer per resa → billigare per vara (§11/§14)

- **Sjöleveranser flyttar större laster än landleveranser** (kapat av hamnkapaciteten, §3). Det är detta som gör sjö billigare *per vara* i denna milstolpe — en annan spak än 0.12:s lägre per-steg-kostnad.
- **⚠️ Tuning-flagga (håll de två skilda):** 0.12:s per-steg-vattenrabatt OCH 0.13:s större sjö-batch uttrycker båda "sjö är billigt". Håll **per-steg-rabatten mild** och låt **batchen (hamn-kapaciteten)** vara den stora ekonomiska spaken — annars staplas de till "sjö är löjligt OP". Mät kvoten sjö/land-marginal och notera i TUNING.md; sänk inte i förväg.

**Hypotes H3 (sjö bär mer):** en sjöleverans (hamn-gated) flyttar mer per resa och ger lägre kostnad per vara än en landleverans över jämförbar sträcka. `test:sea-carries-more`.

---

## 5. Determinism & regressionsskydd

- **Gata bakom befintlig `dynamics`/`testMode`-flagga** (som 0.7–0.12). Hamnmekaniken är inert när gaten är av → 0.4–0.11:s botsviter + classic-läge orörda. GreedyBot-vakten (**netWorth 78691**) rör vi inte.
- **Ingen RNG-konsumtion:** hamn-status, kapacitetstak och path-omräkning är deterministiska funktioner av byggda hamnar + karta. Path-cachen invalideras deterministiskt vid hamnbygge. Ruttutvärdering i fast ordning.
- **Återanvänder 0.3-byggnadssystemet:** kostnad/byggtid/ägande/bokföring via befintlig `investment`-väg + byggnads-ledger. Inga nya ägande- eller telemetriprimitiver om det går att undvika.
- **Bygg per delmoment, committa var för sig** (byggnadstyp → hamn-gate i path → kapacitet → sjö-batch), håll sviten grön mellan stegen.

---

## 6. Tester (namngivna)

Alla nya tester körs i gatat läge. Namnge exakt:

- **`test:sea-needs-ports`** (KÄRNA, H1) — fastlandspar utan hamn handlar via (dyr) landväg; efter hamn i båda ändar öppnas den billiga sjövägen (lägre kostnad + kortare restid). Bevisar att hamnar låser upp sjön.
- **`test:island-needs-ports`** — ö-submarknad utan hamn är isolerad från sin hub (ingen länk, lokal brist); med hamn i båda ändar kopplas den och kan flöda/tier-lyfta. Bevisar den hårda ö-grinden.
- **`test:port-capacity-throttles`** (H2) — samma sund, olika hamnstorlek: större hamn → högre sjö-throughput; wharf kapar volymen. Kapacitet = min över ändpunkterna.
- **`test:sea-carries-more`** (H3) — hamn-gated sjöleverans flyttar större last per resa än landleverans → lägre kostnad per vara över jämförbar sträcka.
- **`test:land-fallback`** — ett fastlandspar utan hamn handlar ALLTID (via landväg), aldrig blockerat — §15-principen. (Kontrast mot den hårda ö-grinden.)
- **`test:port-tier-gate`** — `port`/`dock` avvisas i en Village; `wharf` tillåts; hamn avvisas i ren inlandsstad (ingen vattenaccess).
- **Uppdaterade 0.12-tester:** `islands-are-foundable` (grundning ok, länk hamn-gated), `water-is-cheaper` (mät efter hamnbygge). **Hela gamla sviten grön** via gaten, **GreedyBot 78691 orörd**, determinism per seed intakt.

---

## 7. UI

- **Hamnbygge i stadspanelen** (som andra byggnader): visa storlek + kapacitet, uppgraderingskostnad, om staden har vattenaccess. Avvisning (Village vill bygga port / inlandsstad vill bygga hamn) med tydlig orsak.
- **Hamnar synliga på kartan** (⚓ eller storleksgraderad glyf vid staden) — spelaren ser var sjövägarna kan gå.
- **Sjöleder ritas bara där hamnar finns:** en rutt som tvingats på landväg (saknar hamn) ritas som landled; efter hamnbygge byter den till (blå/tjock) sjöled längs path-hexarna. Direkt visuell feedback på hamninvesteringen.
- **Ö-isolering läsbar:** en ö-submarknad utan hamn markeras som frånkopplad (t.ex. streckad/grå länk + brist-indikator) tills hamn byggs.
- **Kapacitet/kongestion (dev-telemetri räcker i M1):** sjö-throughput vs tak per hamn; visualisering senare.

---

## 8. Medvetet öppna frågor (lös INTE i detta pass)

- **Kapacitets-mappning:** laststorlek/resa vs antal samtidiga sjöleveranser vs båda. Välj EN i M1, mät, lägg ev. till den andra.
- **Hamnkostnad + pacing:** flera hamnar (två fastland + ev. ö) innan ett sund lönar sig → payoffen (billig väg + framtida tull) måste vara värd det. Kalibreras efter första körningen; tuna aldrig kostnad + kapacitet samtidigt.
- **Floder vs hav:** kräver flodhandel en (mindre) hamn/jetty eller ingen alls? Default-förslag: floder kräver ingen hamn (billig men lågkapacitets-led), hav kräver hamn. Avgörs vid bygget.
- **Tull (§14):** en hamnägare vid ett sund som beskattar andras sjöleveranser är den naturliga fortsättningen — men **tull byggs i väg-/tull-milstolpen**, inte här. 0.13 sätter bara upp den (ägd, gated infrastruktur).
- **Naming:** wharf → dock → port (stigande) — bekräfta eller byt (t.ex. kaj → hamn → storhamn).
- **Skepp som vara/tech + öppet-hav-crossing (§11):** full sjöfart, fortfarande senare. 0.13 är hamn-som-infrastruktur, inte skepp-som-vara.

---

## 9. Definition of done

- Alla nya tester (§6) gröna; uppdaterade 0.12-tester gröna; hela gamla sviten grön via gaten; determinism intakt; **GreedyBot-vakten (78691) orörd**; classic-läge byte-identiskt.
- **Samuels speltest** på en 0.12-karta med hamnar. Domen:
  - (a) Kändes en **hamn vid ett sund** som territoriell makt (kontroll över den billiga vägen)?
  - (b) Var en **ö i ett sund** värd "bygg hamnen först"-satsningen?
  - (c) Kändes hamn-**uppgradering** (wharf → port) som ett verkligt beslut (kapacitet stryper)?
  - (d) Bar sjön mer/billigare per vara — utan att bli löjligt OP?
  - (e) "En runda till?"
- TUNING.md 0.13-sektionen fylld: hamnkostnader/byggtid per storlek, kapacitetstak per storlek, tier-gate, sjö/land-batchkvot + uppmätt marginalkvot (sjö vs land), pacing-observationer.

---

## 10. Utanför scope

Tull som mekanik (egen väg-/tull-milstolpe — 0.13 sätter bara upp den), skepp som vara/tech + räckviddsteg + öppet-hav-crossing, vägbygge som objekt (§14 Vägar-delen), path-medveten bot-omskrivning utanför gaten, klimat/biomer, kronan/gilden, teknologiträd. Hamnar är **infrastruktur som grindar och skalar sjöhandel** — inget mer i denna milstolpe.

---
*Skapad 2026-07-24. Kedja: speldesign v0.1 (§11 + §14 uppdaterade) → … → 0.11 → 0.12 (Sundet, sträckkostnad) → denna (0.13, hamnekonomi). Beroende: 0.12 måste vara byggt först — hamnmekaniken vilar på path-modellen.*
