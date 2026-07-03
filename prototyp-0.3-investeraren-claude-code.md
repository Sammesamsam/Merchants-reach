# The Merchant's Reach — Prototyp 0.3 "Investeraren"
## Spec för Claude Code (bygger på 0.1-handoff + 0.2-pivot)

> **Kontext:** M1–M5 klara, 38/38 grönt. Samuels speltest (M5) gav domen: flöde och självreglering ✓, agens ✗ — spelaren saknar sin stora ratt. Botarna mätte samma sak: struktur 2.21×, ingripande 1.10×. Prototypen amputerade strukturlagret (allt är förplacerat). 0.3 ger spelaren tillbaka det — via **produktionsinvesteringar**, investerarrollen från designdokumentet (§13).
>
> **Designriktning (viktig):** Knapphet ska ligga i KAPITAL och STRUKTUR, inte i logistikslottar. Spelaren är investerare, inte dispatcher. Micromanagement av köer är fel spel.

---

## 0. Quick fix först (10 minuter, separat commit)

Sänk `globalMaxConcurrent` 3 → 2 så prioritet/tvinga binder med 3 öppna rutter. Syfte: verifiera i UI:t att knapphet väcker ingripandeverktygen till liv. **Ingen vidare tuning av detta** — det är en observation, inte lösningen. Om det gör spelet till kö-babysittande: notera i TUNING.md och återställ.

## 1. Nytt system: Produktionsinvesteringar

### Byggnader
Per stad och vara kan spelaren finansiera **produktionsbyggnader** som ökar stadens produktion (råvara) eller förädlingskapacitet (öl/verktyg):

| Byggnad | Stad (start) | Effekt | Kostnad nivå 1 → 2 → 3 |
|---|---|---|---|
| Gård (spannmål) | valfri | +produktion/tick | 800 → 2000 → 5000 |
| Skogshygge (timmer) | valfri | +produktion/tick | 800 → 2000 → 5000 |
| Bryggeri (öl) | valfri | +förädlingskapacitet | 1200 → 3000 → 7500 |
| Smedja (verktyg) | valfri | +förädlingskapacitet | 1500 → 4000 → 10000 |

- Siffror = startgissningar, tunas i §4. Kostnadskurvan ska vara brant (knapphet i kapital = spelarens riktiga val)
- Effektstorlek per nivå: förslagsvis +50 % av stadens basvärde för varan (konfig)
- Byggtid: N tickar innan effekt (t.ex. 20) — investeringar är åtaganden, inte reflexer
- Städer som saknar basproduktion av varan kan få byggnad, men med lägre effekt (t.ex. 50 %) — geografi ska fortfarande betyda något (designdoc: komparativa fördelar)

### Ägande och avkastning (viktigt — annars är det bara en pengarsänka)
- Spelarens byggnad ger **andel av stadens försäljningsintäkter för den varan** (t.ex. 30 % av värdet av det byggnaden producerar), utbetalt löpande till kassan
- Detta är investerar-loopen: satsa kapital → produktion ändrar marknaden → utdelning + billigare inköpspriser för egna rutter (dubbel effekt!)

### Actions
- `investBuild {cityId, good}` / `investUpgrade {cityId, good}` via `applyAction()` — samma mönster som rutter
- Determinism: får inte konsumera RNG beroende på spelarval (samma regel som tidigare)

## 2. Tester

- **`test:investment-effect`** — bygg gård nivå 1 i stad A: produktionen ökar efter byggtid, priset på spannmål i A sjunker relativt baseline, grannstäders pris påverkas via rutter. Determinism intakt
- **`test:investor` (H1v3)** — `InvestorBot` (rutter + investerar i byggnader där spread/efterfrågan är störst) vs `RouteOnlyBot` (samma rutter, sparar kapitalet). Samma budget/seed. **Krav: InvestorBot vinner signifikant över seeds** — annars är avkastningsandelen/kostnaderna feltunade
- **`test:no-money-printer`** — investering i mättad marknad (redan låg spread, hög produktion) ska ge SÄMRE avkastning än att avstå. Felinvesteringar måste kunna finnas, annars är det ingen investering
- Hela gamla sviten förblir grön (38/38 + nya)

## 3. UI-tillägg (minimalt)

- Klick på stad → panel med byggnader (nivå, kostnad, byggtid, "din andel")
- Byggnad under uppförande syns (progress)
- Utdelningar floatar som `+$` (samma dopaminmönster som leveranser)
- Kassan är nu ett RIKTIGT val: rutt vs byggnad vs spara — visa gärna alternativkostnad subtilt (t.ex. dimma köpknappar man inte har råd med)

## 4. Tuning-mål (M6-pass efter bygge)

- InvestorBot slår RouteOnlyBot med märkbart gap (riktmärke: större än ingripande-gapets 1.10×, gärna mot struktur-klassens 1.5×+)
- En passiv spelare (rutter, inga byggen) går fortfarande plus — golvet består
- Felinvestering ska svida men inte ruinera
- Dokumentera allt i TUNING.md, före/efter-metrics som vanligt

## 5. Definition of done

- Nya tester gröna + gamla sviten grön
- Samuel spelar 20 min: kan han formulera en PLAN ("jag bygger upp bryggeriet i Bryggehamn och öppnar ölrutt till Timmerdal") och genomföra den? Det är agens-testet
- Domen "en runda till?" avläggs igen

## 6. Utanför scope (bygg inte)

Stadsgrundande/kartgenerering (det är 0.4 — den riktiga bossen), vägar, teknologi, fler varor, multiplayer, säsonger som mekanik.

---
*Skapad 2026-07-03. Kedja: speldesign-handelsspel-v0.1.md → prototyp-0.1-handoff → prototyp-0.2-pivot → denna.*
