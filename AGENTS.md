# AGENTS.md — The Merchant's Reach

Instruktioner för AI-agenter (Claude Code, GitHub Copilot m.fl.) som arbetar i detta repo.
Läs denna fil först. Den fångar konventioner, arkitektur och fallgropar som inte syns i koden.

## Vad projektet är

En prototyp av ett handels-/ekonomispel. En **deterministisk, DOM-fri simuleringskärna**
(`src/engine`) driver en marknads-/stadsekonomi; ett tunt vanilla-TS-UI (`src/ui`) spelar upp
den; botar (`src/bots`) och scenarier (`src/scenario`) verifierar speldesign-hypoteser via tester.

Spelaren är **strukturbyggare** (pivot 0.2): placerar och specialiserar städer, bygger nätverk,
aktiverar rutter och ingriper (pausa/återuppta/prioritera/tvinga leverans). INTE manuell köp/sälj
som huvudloop.

Den aktuella visionen och prioriteringen finns i [`docs/vision-och-roadmap.md`](docs/vision-och-roadmap.md).
Design och milstolpshistorik finns i [`docs/`](docs/) och [`TUNING.md`](TUNING.md).

Den överordnade spelidén är att spelaren placerar strategiska städer, skapar resursmonopol,
kontrollerar handelsrutter och påverkar priser genom ett nätverk av ömsesidigt beroende städer.
Nya funktioner ska förstärka stadsplanering, specialisering, nätverkskontroll eller ett begripligt
dominansmål. Militär och andra sena system får inte ersätta den ekonomiska kärnloopen.

## Kommandon

| Kommando | Vad |
| --- | --- |
| `npm run dev` | Vite dev-server — spela UI:t. |
| `npm test` | Vitest, hela sviten (kör detta som primär verifiering). |
| `npm run typecheck` | `tsc` för app + node-verktyg. Ska vara grön. |
| `npm run build` | `typecheck` + `vite build`. |
| `npm run scenario` / `tune` / `analyze` | Headless node-verktyg (tsx). |

Enskilda tester har egna skript i `package.json` (t.ex. `npm run test:arbitrage`), eller
`npx vitest run <mönster>`.

## Arkitektur

- **`src/engine`** — ren kärna. `Engine` (tick/getState/applyAction/setProductionScale),
  deterministisk. Ingen DOM, ingen RNG-läcka från spelarval. `engine.ts` är stor (~1400 rader)
  och blandar trade/market/growth/tiers/labor/migration — läs riktat, ändra försiktigt.
- **`src/bots`** — AI-motståndare och testbotar. Kör i egna engines eller delad via `harness.ts`.
- **`src/scenario`** — scenariokörning, metrik, telemetri.
- **`src/ui`** — vanilla TS. `game.ts`/`mapGame.ts` (tunna adaptrar) + `main.ts` (DOM+loop) +
  `mapView.ts` (hex-rendering) + `styles.css`. Inga nya beroenden utan skäl.
- **Speldata bor i `src/engine/config.ts`** (`createDefaultConfig`/`createMapConfig`), inte i
  UI eller logik.

## Determinism — regressionsvakter (RÖR EJ i onödan)

Determinism är en hård invariant. Följande får inte ändras oavsiktligt:

- **GreedyBot netWorth = exakt 78691** (arbitrage-testet). Rör inte tickordningen.
- **Classic-läge** (`createDefaultConfig`, 4 varor) ska förbli bit-identiskt. Nya varor/dynamik
  är inerta där.
- `createMapConfig(seed)` ger `testMode:true` (statisk karta, gamla kart-tester orörda).
  `{dynamics:true}` slår på tillväxt/tiers/labor. `{sizing:false}` = fast 44×34-karta.
- Botar seedar egna `Rng` och konsumerar aldrig engine-RNG.

Bryter en ändring en determinismvakt: det är nästan alltid ett fel i ändringen, inte i testet.

## Konventioner

- **Kommentarer på svenska, identifierare på engelska.**
- TypeScript strict, `noUnusedLocals`/`noUnusedParameters`. Håll `npm run typecheck` grön.
- Node-globaler (`process`, `node:fs`) får bara förekomma i de tre verktygen
  (`src/bots/tune.ts`, `src/scenario/runner.ts`, `src/telemetry/analyze.ts`), som type-checkas
  via `tsconfig.node.json`. Kärna/UI ska förbli node-fria.
- Varor definieras centralt i `GOODS`/`Good`/`GoodMap` (`src/engine/types.ts`). Bygg
  varu-mappningar från `GOODS` (inte hårdkodade literaler) så nya varor inte glöms.
- En commit per milstolpe. Verifiera `npm test` + `npm run typecheck` före commit.

## Arbetssätt

1. Läs relevant milstolpsdok i `docs/` och `TUNING.md` innan du ändrar mekanik.
2. Kör `npm test` före och efter — jämför att inga tester regredierar.
3. Lägg speldata i `config.ts`, inte inbäddat i logik.
4. Var vaksam på oavslutad, ostagad arbetskopia (kör `git status`) innan du bygger vidare —
   pågående milstolpar kan ligga ocommittade och med röda tester.
