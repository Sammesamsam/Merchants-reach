# The Merchant's Reach — Prototyp 0.8 "Submarknader"
## Spec för Claude Code

> **Kontext:** 0.7 klar (tiers, tvåmotorstillväxt, 111 tester). Designdoc §8 är uppdaterad med marknadshierarkins fulla beslut: buffertmodell, by↔hub-flöden klassas som handel, tvåkanalsinkomst (netto-export-utdelning + courtage). 0.8 bygger spelets ryggrad: **huvudmarknader och submarknader**. Market-separationen (0.4b) förberedde exakt detta — `MarketState` går från 1:1 till 1:N.
>
> **Designprincip oförändrad:** grov balans, runda tal, ingen tuning-jakt. **H5: smart marknadsstruktur (placering, specialisering, charter-timing) slår både passivt en-marknads-spel och dum charter.** Att bygga marknadsstrukturer ÄR spelet.

---

## 1. Marknadshierarkin i motorn

- **Huvudmarknad (hub):** stad med `role: 'hub'` som äger `MarketState` (pool, priser, brist). Enda prisnoderna — som idag
- **Submarknad:** stad med `role: 'sub'` + `marketId` → sin hub. **Ingen prisnod, ingen plånbok**
- **Lokal buffert per submarknad:** produktion landar i bufferten; lokal konsumtion tas därifrån FÖRST. Buffertstorlek = N ticks konsumtion (konfig, t.ex. 20 — rund siffra)
- **Automatiska flöden (ingen spelarhandling):**
  - Överskott över bufferttak → skickas till hubbens pool med fördröjning = travel time by→hub (billigaste väg; vattenrabatt `waterFactor` återanvänds)
  - Underskott (buffert under golv) → beställs från poolen, samma fördröjning. Finns varan inte i poolen uppstår **lokal brist** (påverkar tillväxt, inte pris)
- **Handelsbalans per stad:** nettoflöde (exportvärde − importvärde, värderat till hubpris vid leverans) matar **samma EMA (`smoothedBalance`) som 0.7** → tier-lyft och migration fungerar oförändrat för submarknader. Nettoexporterande by kan bli Town; konsumtionsby förblir fet Village
- **Bristomdefinition:** tillväxt/`shortageTolerance` (0.7) läser LOKAL buffert; prissättning läser marknadspoolen. Två nivåer, tydligt separerade
- **Rutter (0.2) endast hub↔hub.** Submarknader kan aldrig vara rutt-ändpunkt
- **Determinism som alltid:** flödesutvärdering i fast ordning, ingen RNG-konsumtion beroende på spelarval

## 2. Charter — ny huvudmarknad

- **Spelstart:** första staden = gratis hub. Alla nya städer auto-kopplas till **närmsta egna hub** (travel time)
- **`charterMarket {cityId, memberCityIds[]}`** via `applyAction()`:
  - Kostnad: fast (t.ex. 10 000 — rund, tune ej). Kronan finns inte än; kostnaden representerar chartern
  - Krav: staden är **Town+** (grov gate — en by kan inte bära en marknad), staden är egen, ej redan hub
  - Spelaren VÄLJER vilka egna städer som flyttas till nya marknaden (ingen auto-omkoppling — flip-flopp/hysteres = senare)
  - Nya marknaden startar med stadens buffert som pool-frö; priser initieras från baspris (grovt ok)
- Ogiltiga charters avvisas utan sidoeffekter

## 3. Inkomst — tvåkanalsmodellen (§8)

- **Kanal 1, `exportDividend`:** varje stad betalar ägaren `andel × max(0, smoothedBalance)` per tick (t.ex. andel 0.3 — rund). Importtunga/felplacerade städer ger noll. Distans straffar sig själv via fördröjning
- **Kanal 2, `brokerage`:** hubbens ägare får `andel × absorberat värde` i poolen per tick (t.ex. 0.05) — **samma absorptionsformel som byggnadsutdelningen (M7)**. Mättade varor absorberas inte → förmultnar obetalt → no-money-printer intakt utan specialregel
- Byggnadsutdelning (0.3) i submarknader värderas till hubbens pris — oförändrad formel, ny prisreferens
- **⚠️ Flagga i TUNING.md (lös ej):** dubbeldipp — samma vara kan ge exportutdelning i byn OCH courtage i hubben. Mät, dokumentera, rör ej

## 4. Rivalen (minimal anpassning)

- RivalBot spelar vidare med EN marknad (första staden = hub, resten submarknader). **AI-charter = utanför scope** — den ska inte deadlocka, inte optimera
- Verifiera: rivalens flöden/inkomst följer samma regler, determinism intakt

## 5. Tester

- **`test:submarket-flows`** — buffert konsumeras först; överskott anländer poolen efter exakt travel time (vattenväg snabbare); underskott fylls; determinism (två körningar → identisk state)
- **`test:submarket-tiers`** — nettoexporterande submarknad når Town; folkrik konsumtionsby förblir Village; ren importör förblir Village. 0.7-kärnregeln överlever hierarkin
- **`test:charter-rules`** — kostnad/Town-krav/ägarkrav enforceas; medlemsval flyttar rätt städer; ogiltiga charters = inga sidoeffekter
- **`test:income-channels`** — exportutdelning bara vid positiv EMA-balans; courtage följer absorption (mättad vara → ~0); summan av kanalerna gör en välbyggd struktur lönsam över 3000 tick
- **`test:no-idle-empire`** — isolerad självförsörjande stad ger försumbar ägarinkomst jämfört med handelsnav med samma pop. Konsumtion utan struktur ska INTE betala
- **`test:market-structure` (H5 — kärntestet):** tre botar, samma budget/seed/karta:
  - `MarketBot` — grundar specialiserade städer kring hub, chartrar andra marknad när kluster nr 2 är moget (Town + avstånd gör fördröjningen dyr)
  - `OneMarketBot` — samma grundningar, chartrar aldrig
  - `BadCharterBot` — chartrar tidigt/fel stad (Village-nära, fel läge)
  - **Krav: MarketBot > OneMarketBot > BadCharterBot robust över ≥3 kartseeds.** Dum charter ska svida — annars är chartern ingen investering
- Full gammal svit grön (`testMode`/classic oförändrat), GreedyBot-vakten (78 691) orörd

## 6. UI

- Marknadszoner färgade på kartan (hub-ikon + tunn linje by→hub); flöden syns som små paket längs leden
- Stadspanel: roll (hub/sub), buffertnivå, handelsbalans-trend, "din utdelning"
- Charter-läge: välj stad (Town+ highlightas) → välj medlemsstäder → kostnad + förhandsvisning FÖRE köp (informerat val, som 0.4)
- Inkomstpanel: kanal 1 + kanal 2 separat (spelaren ska SE varför pengarna kommer)
- Charter-ögonblicket får dopamin: toast + händelselogg ("Ekdala är nu huvudmarknad!")

## 7. Definition of done

- Alla tester gröna, determinism intakt, committat per delmoment
- **Samuels speltest:** bygg ett kluster runt starthubben, expandera bort, chartra din andra marknad. Domen: (a) kändes det som att bygga en STRUKTUR, inte bara städer? (b) var charter-beslutet (när/var) ett riktigt beslut? (c) syns det VARFÖR du tjänar pengar? (d) en runda till?
- TUNING.md: buffertstorlek, fördröjningar, utdelnings-/courtageandelar, dubbeldipp-mätning, H5-siffror

## 8. Utanför scope

Auto-omkoppling/hysteres av städer, AI som chartrar, interplayer-handel/avtal/tullar, kronan som aktör (charter är bara en kostnad), vägar som objekt, submarknad↔submarknad-flöden, hamnstads-UI-specialfall, fler varor.

---
*Skapad 2026-07-06. Kedja: speldesign v0.1 (§8/§13 uppdaterade) → 0.1 → … → 0.7 → denna.*
