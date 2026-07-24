# The Merchant's Reach — Prototyp 0.5 "Rivalen"
## Spec för Claude Code

> **Kontext:** 0.4 klar (78/78, Market-separation, kartvy, geography-matters 5/5). Samuels speltest: "redan kul" — det roliga är strategisk placering + specialiserade städer + lönsam handel. 0.5 förstärker exakt det med det billigaste möjliga tillskottet: **en AI-motståndare som konkurrerar om lägen och handel.** FounderBot finns redan — nu får den spela på riktigt.
>
> **Designprincip oförändrad:** grov balans, ingen tuning-jakt. Vi testar om KONKURRENS gör var-beslutet mer spännande (H3).

---

## 1. AI-motståndaren

- **En (1) AI-spelare** på samma karta, egen kassa/städer/rutter/byggnader — samma regler som människan, inga fusk-rabatter
- **Hjärnan = befintliga botar ihopkopplade:** FounderBot (platsval, med egen-påverkans-principen) + StructureBot-logik (ruttval) + disciplinerad InvestorBot (byggnader). Ingen ny intelligens — orkestrera det som finns
- **Agerar i realtid:** utvärderar med intervall (t.ex. var 25:e tick) + reaktivt vid större kassaöverskott. Deterministiskt givet seed
- **Rationale-logg** (som alltid): "AI grundade stad vid (12,8): 🌾14 🪵6, nära egen smedje-stad" — så Samuel kan läsa dess plan i dev-läget

## 2. Konkurrensregler (nytt i motorn)

- **Ensamrätts-radier gäller mellan spelare** (finns redan — verifiera att de enforceas cross-player)
- **Startskydd:** `startExclusionRadius > cityExclusionRadius` (config) — första städer kan inte sabotage-placeras. Designdoc §12
- **Ingen interplayer-handel än** (avtal/tullar = senare) — konkurrensen är om LÄGEN och om marknadsandelar i prisbilden: AI:ns städer påverkar priser/spreadar som alla andra

## 3. Turordning vid start

- Enkel version nu: kartan visas, människan väljer först ELLER AI väljer först (slumpat per seed, visas tydligt). Snake-draft/budgivning = senare när fler spelare finns
- AI:ns startval använder FounderBot-scoring → den tar ett BRA läge. Känslan "den snodde min plats" är önskad

## 4. Tester

- **`test:ai-plays-fair`** — AI:n bryter aldrig grundningsregler/kassa; determinism per seed
- **`test:ai-is-alive`** — över 3000 tickar: AI grundar ≥2 städer, öppnar rutter, går plus på ≥2 av 3 kartseeds (den ska vara duglig, inte optimal)
- **`test:contested-locations`** — på karta med få toppzoner: människo-proxy (FounderBot #2) och AI:n väljer överlappande topplägen → den som väljer sist tvingas till näst-bäst. Bevisar att konkurrensen om lägen är verklig
- Full gammal svit grön, GreedyBot-vakten orörd

## 5. UI

- AI:ns städer/rutter i egen färg på kartvyn
- Minimal "rival-panel": AI:ns nettoförmögenhet (relativ jämförelse — kapplöpningskänsla) + senaste större händelse ("Rivalen grundade Ekdala")
- Dev-läge: full rationale-logg

## 6. Definition of done

- Tester gröna, determinism intakt
- **Samuels speltest:** samma karta, du mot AI:n. Domen: (a) kändes lägena mer värdefulla när någon annan också vill ha dem? (b) tittade du på rival-panelen? (c) "en runda till?"
- TUNING.md: AI-parametrar + contested-siffror

## 7. Utanför scope

Floder/hex/kust-generering (0.6 — nästa efter detta), interplayer-handel/avtal, flera AI:er, draft/budgivning, submarknader, sjöfart, diplomati.

---
*Skapad 2026-07-03. Kedja: speldesign v0.1 → 0.1 → 0.2 → 0.3 → 0.4 → denna.*
