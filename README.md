# The Merchant's Reach

Prototyp av ett handels-/ekonomispel. En deterministisk simuleringskärna driver en
marknads- och stadsekonomi; ett vanilla-TS-UI spelar upp den; botar och scenarier
verifierar speldesignen via tester.

## Kom igång

```bash
npm install
npm run dev      # Vite dev-server — spela UI:t i webbläsaren
npm test         # Kör hela testsviten (vitest)
npm run typecheck  # Typkontroll (app + node-verktyg)
```

## Riktning

Den överenskomna visionen och utvecklingsordningen finns i
[`docs/vision-och-roadmap.md`](docs/vision-och-roadmap.md). Kort sagt: placera strategiska städer,
skapa resursmonopol, kontrollera handelsrutter och växla från lokal handel till ekonomisk dominans.

## Struktur

| Mapp | Innehåll |
| --- | --- |
| `src/engine` | Ren, deterministisk simuleringskärna (ingen DOM). Speldata i `config.ts`. |
| `src/bots` | AI-motståndare och testbotar. |
| `src/scenario` | Scenariokörning, metrik, telemetri. |
| `src/ui` | Vanilla-TS-gränssnitt (hex-karta, paneler, loop). |
| `docs/` | Vision, roadmap samt milstolps- och designdokument. |
| `TUNING.md` | Balans-/tuningnoteringar per milstolpe. |

## För AI-agenter

Läs [`AGENTS.md`](AGENTS.md) först — den beskriver arkitektur, determinism-invarianter
(t.ex. GreedyBot netWorth = 78691) och konventioner (svenska kommentarer, engelska
identifierare, speldata i `config.ts`).

## Kommandon

- `npm run dev` — dev-server
- `npm test` — hela sviten · `npm run test:<namn>` — enskilda hypoteser (se `package.json`)
- `npm run typecheck` — `tsc` för app + node-verktyg
- `npm run build` — typkontroll + produktionsbygge
- `npm run scenario` / `tune` / `analyze` — headless node-verktyg
