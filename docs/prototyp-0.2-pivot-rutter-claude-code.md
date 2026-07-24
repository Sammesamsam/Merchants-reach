# The Merchant's Reach — Prototyp 0.2 "Rutter & Struktur"
## Pivot-spec för Claude Code (ersätter delar av prototyp-0.1-handoff)

> **Läs detta först.** Detta dokument ändrar prototypens riktning efter designbeslut i session med Samuel + Claude (Fable 5), 2026-07-02. Kodbasen från M1–M4 behålls — men vad vi testar ändras.

---

## 0. Vad har hänt? (kontext för ny session)

M1–M4 är byggda och gröna (21/21): headless engine (produktion→förädling→konsumtion→decay→pris), lagerbaserad trögrörlig prissättning, telemetri/scenario-runner, frakt med slippage, samt GreedyBot/RandomBot/ForecastBot. Fynd i M4: basmekaniken saknar trade-timing-skill (Forecast ≈ 0.97× Greedy, strukturella spreadar), GreedyBot gjorde 78× (senare regimer ~13×), och säsonger föreslogs (A/B/C-beslut) som sätt att skapa timing-skill.

**Beslutet blev D — omformulera vad som testas.** Fyndet "spreadarna är strukturella och timing-skill saknas" är INTE ett problem. Spelets design (se speldesign-handelsspel-v0.1.md) har aldrig människan som varufraktare/day-trader (det vore Anno). Människan är **strukturbyggare och investerare**: placerar städer, möjliggör rutter, ingriper selektivt. Logistiken är autonom. Strukturella spreadar är precis vad ett sådant spel behöver — belöningen ska komma från att äga strukturen, inte tajma trades.

### Konsekvenser
- **Behåll:** hela engine, prismodell, frakt, slippage, telemetri, stability/shock-tester. Prismotorn är substratet — orörd.
- **Nedprioritera:** ForecastBot och timing-skill-spåret. Ingen säsongstuning för att skapa forecast-edge. `seasonality`-primitiven behålls i koden (default AV) — den återanvänds senare som världspuls/events (designdoc §20), inte som skill-mekanik.
- **Skrota som H1-bevis:** `test:arbitrage` (Greedy vs Random) degraderas från hypotestest till regressionstest av frakt/marknadspåverkan. Multipel-jakten (2–4×) avbryts — bot-multiplar är stresstest, inte spelupplevelse.
- **Nytt H1:** se §2.

## 1. Omformulerade hypoteser

- **H1v2 (Struktur-skill):** En aktör som väljer BRA ruttstruktur slår en som väljer slumpad struktur — och en som dessutom INGRIPER klokt slår båda
- **H2 (Stabilitet):** oförändrad — redan bevisad, ska förbli grön
- **H3 (Kul):** oförändrad, testas i M5-UI — men nu med rätt spelarroll: placera/aktivera/ingripa, inte frakta

## 2. Nytt system: Autonoma handelsrutter (M4.5)

### Rutt-modell
- En **rutt** = (stadA, stadB, vara?) som spelaren/boten **aktiverar** (kostnad: engångsavgift, t.ex. 100 — representerar infrastruktur/etablering)
- Aktiverad rutt körs av **autonoma AI-handlare**: varje tick (eller var N:e) utvärderas om `förväntad marginal > fraktkostnad + tröskel`; om ja skickas en leverans (volym begränsad av ruttkapacitet)
- Rutthandlare använder befintlig frakt/slippage-logik — ingen ny transportkod
- **Ruttkapacitet är knapp:** global eller per-rutt begränsning av samtidiga leveranser (konfig), så prioritering betyder något

### Spelaringripanden (överavkastnings-verktygen)
1. **Prioritera** — ge en rutt företräde till knapp kapacitet
2. **Pausa/återuppta** — stäng en rutt (t.ex. inför förutsedd chock)
3. **Tvinga engångsleverans** — skicka X enheter NU oavsett marginal (spekulation/press)

Allt via `applyAction()` — API-formen finns redan.

### Ekonomisk förväntan (testbar)
Autonoma flöden ska **pressa ihop spreadar över tid**: billig stad dräneras/får efterfrågan, dyr stad fylls → priser konvergerar delvis. Det är självregleringen från designdokumentet, nu emergent.

## 3. Nya tester

- **`test:convergence`** — aktivera rutter mellan alla stadspar, kör 3 000 tickar: spreadar (relativt baseline utan rutter) ska minska signifikant men INTE gå till noll (frakt + tröghet ska lämna kvarvarande spread). Bevisar självreglering
- **`test:structure` (H1v2 del 1)** — `StructureBot` (aktiverar de X mest lönsamma rutterna, mätt på spread minus frakt) vs `RandomRouteBot` (aktiverar X slumpade rutter), samma budget/kapacitet/seed. Krav: StructureBot signifikant högre netWorth över seeds
- **`test:intervention` (H1v2 del 2)** — `PassiveBot` (bra rutter, rör aldrig något) vs `ActiveBot` (samma rutter + pausar före/under chocker och prioriterar högst-marginal-rutt). Kör med shock-hooks. Krav: **ActiveBot > PassiveBot, men PassiveBot ska fortfarande gå plus.** Detta är automationsparadox-lösningen i mätbar form: automation duger (golv), ingripande ger alfa (tak)
- Befintliga tester: `test:stability`, `test:shock` orörda och gröna. `test:arbitrage` behålls som regressionstest (döp gärna om till `test:transport-regression`)

## 4. Milstolpar (uppdaterade)

1. **M4.5a** — ruttmodell + autonoma handlare + `test:convergence` grönt
2. **M4.5b** — ingripande-actions + de tre botarna + `test:structure` och `test:intervention` gröna
3. **M5 — UI (omdefinierat):** spelarens vy = karta (3 städer räcker, abstrakt layout ok), aktivera rutter, prioritera/pausa/tvinga, se priser+trender+flöden. INTE manuell köp/sälj/frakta som primär loop (kan finnas kvar som debug). 20-min-mänskligt test av H3
4. **M6 — Tuning:** ruttkostnad, kapacitet, tröskel, ingripandenas storlek. Mål: PassiveBot ~stabil svag tillväxt, ActiveBot märkbart bättre, chocker känns som möjligheter

### UI-designkrav (H3, från M4.5b-fyndet)

- **Mätt fynd:** struktur-skill 2.21× (var-frågan: rutter/städer dominerar), ingripande-alfa 1.10× (handpåläggning är krydda). Rätt form — men **1.10× är smalt.**
- **Krav: ingripanden ska KÄNNAS större än de är.** 10 % i siffrorna får inte kännas som 10 % i handen. Detta är en UI/feedback-fråga (H3), INTE en balansratt — rör inte kapacitet/tröskel för att blåsa upp alfan.
- Verktyg: tydlig feedback när spelaren ingriper (prioritera/tvinga/pausa), siffror som *tickar* upp mot slutvärdet i stället för att hoppa, +$ som flyter upp vid leverans, pulseffekt på nettoförmögenhet, chocker som visuellt "larmar" så ingripandet känns som räddning. Dopamin på rätt handling.
- Golvet (passiv drift går plus) ska synas lika tydligt så automationsparadoxen känns: "jag KAN luta mig tillbaka, men när jag lutar mig fram belönas jag."

## 5. Definition of done (uppdaterad)

- `test:stability`, `test:shock`, `test:convergence`, `test:structure`, `test:intervention` gröna
- TUNING.md uppdaterad: notera att multipel-jakten (2–4×) och forecast-edge-spåret avslutats med motivering (designpivot, ej misslyckande)
- Samuel spelar 20 min i M5-UI:t och dömer H3 — nu i rätt roll: strukturbyggare, inte fraktare

## 6. Vägledning till Claude Code

- Ändra i befintliga filer, kasta inte om arkitekturen — engine-API:t (`tick/getState/applyAction`) var byggt för detta
- Rutthandlarnas beslut ska loggas (rationale) precis som GreedyBot — vi vill kunna läsa VARFÖR flöden uppstår
- Determinism bevaras: rutt-utvärdering får inte konsumera RNG olika beroende på spelarval (samma mönster som setProductionScale)
- En milstolpe i taget, visa testsiffror innan nästa — samma arbetssätt som M1–M4

---
*Skapad 2026-07-02. Källdokument: speldesign-handelsspel-v0.1.md + prototyp-0.1-handoff-claude-code.md (M1–M4-delarna gäller fortfarande som byggd historik).*
