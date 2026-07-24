# The Merchant's Reach — Prototyp 0.1 "Marknaden"
## Handoff-spec för Claude Code

> **Syfte:** Bevisa att spelets prissättningsmekanik är kul att spela mot och stabil att simulera.
> Detta är INTE spelet — det är ett experiment. Allt som inte testar prissättningen ska bort.
> Fullständig speldesign finns i `speldesign-handelsspel-v0.1.md` (referens, bygg inte allt!).

---

## 1. Hypoteser som prototypen ska testa

- **H1 (Skill):** En spelare som *läser* marknaden (trender, target-priser) tjänar mer än en som handlar slumpmässigt
- **H2 (Stabilitet):** Priserna självstabiliserar — inga dödsspiraler, ingen okontrollerad oscillation, inga priser fastnätade i tak/golv
- **H3 (Kul):** "En runda till"-känsla efter 20 min spel (manuell bedömning)

## 2. Scope

### Ingår
- 3 städer med fasta befolkningar som producerar/konsumerar
- 4 varor: **spannmål, timmer, öl, verktyg**
- 2 förädlingskedjor: spannmål→öl, timmer→verktyg (sker autonomt i städer med kapacitet)
- Lagerbaserad prissättning med target-pris, trögrörlighet, pristak/golv
- Spelaren: kassa, köp/sälj, transport mellan städer (fast tid + kostnad)
- UI: priser, trendpilar/target-indikator, lager, kassa
- 0–1 dum brus-bot som slumphandlar
- **Loggning/telemetri för självtest** (se §6)

### Ingår INTE (bygg ej, fråga ej)
Stadstillväxt, klasser, byggande, teknologi, kronan, gilden, kompanier, kartor/terräng, multiplayer, sparfiler, snygg grafik.

## 3. Teknikval

- **TypeScript**, strikt läge
- **Arkitektur: headless simuleringskärna** (`/src/engine`) helt separerad från UI (`/src/ui`)
  - Engine: ren, deterministisk (seedbar RNG), tick-baserad, noll DOM-beroenden
  - UI: React + enkel canvas/HTML — fult är fint, funktion före form
- **Vitest** för tester
- **Scenario-runner** (CLI/Node): kör engine headless N tickar, dumpar metrics som JSON/CSV
- Vite som byggverktyg

**Motivering:** headless kärna → Claude Code kan köra simuleringar, läsa loggar och själv verifiera hypoteserna utan mänsklig speltest av varje ändring.

## 4. Prissättningsmodell (kärnan — implementera exakt så här först)

För varje vara i varje stad:

```
targetPrice = basePrice * f(desiredStock / currentStock)
```

- `f` clampas: pris rör sig inom `[basePrice * 0.25, basePrice * 4]` (tak/golv)
- **Trögrörlighet:** `price += (targetPrice - price) * convergenceRate` per tick
  - Startvärde `convergenceRate = 0.05`, gör konfigurerbar — detta är huvudbalansknappen
- `desiredStock` = befolkning × konsumtionsbehov × bufferfaktor
- Städer producerar basvaror per tick (olika profil per stad → arbitrage uppstår)
- Förädling: stad omvandlar input→output om input finns i lager och marginal är positiv

**Startvärden** (justera fritt vid tuning, logga alla ändringar i `TUNING.md`):

| Vara | basePrice | Producent |
|---|---|---|
| Spannmål | 10 | Stad A (mycket), Stad B (lite) |
| Timmer | 15 | Stad C (mycket) |
| Öl | 30 | Stad B (bryggeri) |
| Verktyg | 50 | Stad C (smedja) |

Alla städer konsumerar spannmål + öl; verktyg konsumeras långsamt överallt; timmer konsumeras av förädling.

## 5. Spelarens loop

1. Se priser + trend i alla 3 städer
2. Köp i billig stad → frakta (t.ex. 5 tickar, kostnad per enhet) → sälj i dyr stad
3. Spelarens köp/sälj påverkar lagret → påverkar priset (stora köp trycker upp priset mot dig — viktigt!)
4. Mål i prototypen: dubbla startkassan på X tickar

## 6. Självtest & telemetri (VIKTIGT)

### Loggning
Engine loggar per tick till strukturerad JSON: priser, lager, transaktioner, kassor.

### Automatiska stabilitetstester (Vitest, kör mot headless-simulering)
- **`test:stability`** — kör 5 000 tickar utan spelare:
  - Inget pris fastnar i tak/golv > 500 tickar i sträck
  - Standardavvikelse på pris (senaste 1 000 tickarna) under tröskelvärde → ingen vild oscillation
  - Inget lager växer obegränsat (läckage/sänkor funkar)
- **`test:shock`** — injicera chock (halvera en stads spannmålsproduktion i 200 tickar) → priser ska stiga, sedan återhämta sig inom Y tickar efter chockens slut
- **`test:arbitrage` (H1)** — kör två botar 2 000 tickar:
  - `RandomBot`: slumpmässiga köp/sälj
  - `GreedyBot`: köper billigast, säljer dyrast, väger in frakt
  - **Kriterium: GreedyBot slutar med signifikant mer kassa än RandomBot** (annars finns ingen skill att uttrycka → H1 falsifierad)
- **`test:playerimpact`** — en bot som dumpar stort lager i en stad → priset ska falla märkbart och återhämta sig

### Arbetssätt för Claude Code
Efter varje ändring i prismodellen: kör testsviten + scenario-runnern, läs metrics, och rapportera i klartext om H1/H2 håller. Tuning-ändringar dokumenteras i `TUNING.md` med före/efter-metrics.

## 7. Milstolpar (bygg i denna ordning)

1. **M1 — Engine-skelett:** städer, varor, lager, produktion/konsumtion, tick-loop, seedbar RNG. Test: lager förändras deterministiskt
2. **M2 — Prismodell:** enligt §4. Test: `test:stability` grönt
3. **M3 — Scenario-runner + telemetri:** CLI som dumpar metrics. Test: `test:shock` grönt
4. **M4 — Botar + H1-test:** `test:arbitrage` grönt (tuna tills det är det)
5. **M5 — UI:** priser, trender, köp/sälj, frakt, kassa. Manuellt speltest av människa (H3)
6. **M6 — Tuning-pass:** convergenceRate, bufferfaktorer, fraktkostnad. Målet: H3 känns bra

## 8. Definition of done

- Alla automatiska tester gröna
- README med `npm run dev` / `npm run test` / `npm run scenario`
- `TUNING.md` med slutgiltiga parametrar och varför
- En människa (Samuel) har spelat 20 min och avlagt dom över H3

## 9. Framtidssäkring (gör, men bygg inte)

- Håll engine-API:t rent: `engine.tick()`, `engine.getState()`, `engine.applyAction(action)` — förbereder för AI-motståndare och multiplayer senare utan att bygga det nu
- Ingen speldata hårdkodad i UI — allt från engine-state

---

*Skapad 2026-07-02 tillsammans med Claude (Fable 5) i designsession. Källdokument: speldesign-handelsspel-v0.1.md*
