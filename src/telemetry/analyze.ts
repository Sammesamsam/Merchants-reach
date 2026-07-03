import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createEngine } from "../engine/engine";
import { createDefaultConfig } from "../engine/config";
import { InvestorBot, RouteOnlyBot } from "../bots/routeBots";
import { buildBotContext } from "../bots/harness";
import type { Bot } from "../bots/types";
import { BuildingLedger } from "./buildingLedger";

/**
 * `npm run analyze` — headless balansinstrument (0.3).
 *
 * Kör en investerar-bot mot kärnan och matar byggnads-ROI-huvudboken, dumpar
 * sedan per-byggnad-CSV (insats/utdelning/netto/payback) till scenario-out/.
 * Öppna i Excel/Power BI för att se om en byggnadstyp är över-/underpowered —
 * samma mätinstrument som live-UI:ts debug-läge, men reproducerbart per seed.
 *
 * Exempel:
 *   npm run analyze
 *   npm run analyze -- --seed 7 --ticks 4000 --bot investor
 */

interface Args {
  seed: number;
  ticks: number;
  bot: "investor" | "routeonly";
}

function parseArgs(argv: string[]): Args {
  const args: Args = { seed: 1, ticks: 3000, bot: "investor" };
  for (let i = 0; i < argv.length; i++) {
    const next = argv[i + 1];
    switch (argv[i]) {
      case "--seed":
        args.seed = Number(next);
        i++;
        break;
      case "--ticks":
        args.ticks = Number(next);
        i++;
        break;
      case "--bot":
        args.bot = next as Args["bot"];
        i++;
        break;
    }
  }
  return args;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const OWNER = "bot";
  const config = createDefaultConfig(args.seed);
  config.traders = [{ id: OWNER, startCash: 50_000, startCity: "A" }];

  const engine = createEngine(config);
  const ctx = buildBotContext(config, OWNER);
  const bot: Bot = args.bot === "routeonly" ? new RouteOnlyBot(2, 300) : new InvestorBot(2, 300);
  const ledger = new BuildingLedger(config, OWNER);

  const events: string[] = [];
  for (let t = 0; t < args.ticks; t++) {
    const state = engine.getState();
    const decision = bot.decide(state, ctx);
    for (const action of decision.actions) engine.applyAction(action);
    engine.tick();
    const evs = ledger.record(engine.getState(), engine.getLastDividends());
    for (const e of evs) events.push(`d${e.day} [${e.kind}] ${e.text}`);
  }

  const finalState = engine.getState();
  const csv = ledger.toCSV(finalState);
  const rows = ledger.rows(finalState);

  const outDir = resolve("scenario-out");
  mkdirSync(outDir, { recursive: true });
  const file = resolve(outDir, `buildings-${args.bot}-seed${args.seed}-day${args.ticks}.csv`);
  writeFileSync(file, csv, "utf-8");

  // Konsolsammanfattning (snabb balansblick utan Excel).
  const me = finalState.traders.find((tr) => tr.id === OWNER)!;
  console.log(`\n=== analyze: ${args.bot}, seed ${args.seed}, ${args.ticks} dagar ===`);
  console.log(`Kassa: ${me.cash.toFixed(0)}   Byggnader: ${rows.length}\n`);
  console.log(
    ["stad", "byggnad", "nivå", "insats", "utdeln.", "netto", "utd/dag", "payback"].join("\t"),
  );
  for (const s of rows) {
    console.log(
      [
        s.cityName,
        s.buildingLabel,
        s.level,
        s.invested.toFixed(0),
        s.cumulativeDividends.toFixed(0),
        s.net.toFixed(0),
        s.dividendPerDay.toFixed(1),
        s.net >= 0 ? "✓" : s.paybackDays === null ? "∞" : `≈${Math.round(s.paybackDays)}d`,
      ].join("\t"),
    );
  }
  console.log(`\nMilstolpar/orsak (${events.length}):`);
  for (const e of events.slice(0, 20)) console.log("  " + e);
  console.log(`\nCSV: ${file}`);
}

main();
