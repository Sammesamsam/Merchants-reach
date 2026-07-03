# The Merchant's Reach — Prototyp 0.4 "Grundaren"
## Spec för Claude Code (bygger på 0.1→0.3-kedjan)

> **Kontext:** 0.3 avslutad med beslut: gaffel 1 light (botprincip: räkna in egen marknadspåverkan) + peg-fix (priser får inte fastna i tak — H2-krav) är inne; all vidare balanstuning FRYST. 3-städers-ekonomin har bevisat allt den kan. 0.4 är boss-fighten: **fri stadsplacering på genererad karta** — spelets kärnbeslut ("var?") blir spelbart för första gången.
>
> **Designprincip:** Grov balans accepteras. Vi testar STRUKTUR, inte siffror. Allt som funkar "ungefär rätt" är godkänt.

---

## 1. Kartan

- **2D-grid** (t.ex. 40×30 tiles), procedurgenererad från seed (determinism som alltid)
- **Terräng (minimal):** slätt, skog, berg, vatten. Vatten är barriär i 0.4 (sjöfart = 0.5+)
- **Resursnoder:** spannmålsjord (slätt), timmer (skog), malm (berg) — placeras i kluster, INTE jämnt utspritt. Ojämnheten är poängen: bra lägen ska finnas och vara olika bra
- **Ingen klimatdiversitet än** (designdoc §12 väntar) — en "biom" räcker för att testa placering
- Kartan renderas i UI:t: tiles + resursnoder synliga från start (designdoc: kartan avslöjas före start)

## 2. Stadsgrundande

- **Kostnad:** fast summa (t.ex. 5 000) — grov siffra, tuna ej
- **Krav:** (a) inom **räckvidd** från existerande egen stad (radie R tiles; första staden fri placering var som helst), (b) utanför alla städers **ensamrätts-radie** (radie E tiles)
- **Produktion från omland:** staden skördar resursnoder inom skörderadie (radie H tiles). Produktionsprofil = summan av noder i omlandet → geografin skapar specialisering och interdependens AUTOMATISKT (0.3-läxan: självförsörjning = död handel — kartgenereringen ska göra självförsörjande lägen sällsynta)
- **Startbefolkning:** fast, ingen tillväxt (0.5-fråga). Konsumtion per capita som förut
- Byggnader (0.3) och rutter (0.2) fungerar i grundade städer utan ändring — leder dras mellan städer (fågelväg × terrängfaktor: skog/berg dyrare; vägar som byggbart objekt = 0.5+)

## 3. Actions

- `foundCity {x, y}` via `applyAction()` — validerar räckvidd/ensamrätt/kostnad, deterministisk
- Befintliga actions (rutter, byggnader, ingripanden) oförändrade

## 4. Tester

- **`test:mapgen`** — seedad karta är deterministisk; resursfördelning inom sanity-gränser (minst N kluster av varje typ; ingen karta helt utan någon resurstyp)
- **`test:founding-rules`** — räckvidd/ensamrätt/kostnad enforceas; ogiltiga placeringar avvisas utan sidoeffekter
- **`test:geography-matters` (H1v4 — kärntestet):** `FounderBot` (poängsätter platser på resursomland + närhet till komplementära egna städer, med 0.3-principen: räkna in egen påverkan) vs `RandomFounderBot` (slumpar giltiga platser). Samma budget/seed, båda grundar 3 städer + öppnar rutter. **Krav: FounderBot vinner robust över seeds och över 3+ olika kartseeds.** Detta är designdokumentets kärnpåstående — "var du bygger avgör" — som mätbar hypotes
- **`test:no-island`** — en ensam stad utan handelsmöjlighet (medvetet dåligt läge) ska stagnera, inte blomstra. Motsatsbevis: isolering ska kosta
- Gamla sviten grön (omramad där 3-städers-antaganden ligger hårdkodade — kartlöst "classic mode" får behållas som testfixtur)

## 5. UI

- Kartvy med tiles, resursnoder, städers omland (skörderadie) och ensamrätts-radie synliga vid placeringsläge
- "Grunda stad"-läge: klicka tile → förhandsvisning av produktionsprofil för omlandet ("detta läge ger: 🌾18 🪵4 ⛏0") FÖRE köp — informerat val, inte gambling
- Befintliga paneler (rutter, byggnader, händelselogg, dev-telemetri) följer med

## 6. Definition of done

- Alla tester gröna, determinism intakt
- **Samuels speltest:** starta på tom karta, välj startläge, grunda 2–3 städer enligt en plan, koppla rutter, se ekonomin leva. Domen: (a) kändes VAR-beslutet viktigt och läsbart? (b) "en runda till?" — nu med olika kartseeds som återspelbarhets-test
- TUNING.md: kartparametrar loggade, inga balansambitioner utöver "fungerar grovt"

## 7. Utanför scope

Vägbygge som objekt, sjöfart, klimat/biomer, befolkningstillväxt, teknologi, kronan/gilden, AI-motståndare som grundar städer (0.5 — men FounderBot är förarbetet), multiplayer.

---
*Skapad 2026-07-03. Kedja: speldesign v0.1 → handoff 0.1 → pivot 0.2 → investeraren 0.3 → denna.*
