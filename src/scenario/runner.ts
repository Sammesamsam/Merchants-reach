import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createDefaultConfig } from "../engine/config";
import { GOODS } from "../engine/types";
import type { Good } from "../engine/types";
import { makeShockHook, runScenario } from "./scenarios";
import { cv, longestPegRun, priceSeries, shortageSeries } from "./metrics";

/**
 * CLI scenario-runner (§6): kör engine headless och dumpar metrics som JSON/CSV.
 *
 * Exempel:
 *   npm run scenario -- --scenario baseline --ticks 5000
 *   npm run scenario -- --scenario shock --ticks 3000 --out csv
 *   npm run scenario -- --scenario breathe --noise 0.15
 */

interface Args {
  scenario: "baseline" | "shock" | "breathe";
  ticks: number;
  seed: number;
  out: "json" | "csv" | "none";
  noise?: number;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { scenario: "baseline", ticks: 5000, seed: 1, out: "json" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = argv[i + 1];
    switch (a) {
      case "--scenario":
        args.scenario = next as Args["scenario"];
        i++;
        break;
      case "--ticks":
        args.ticks = Number(next);
        i++;
        break;
      case "--seed":
        args.seed = Number(next);
        i++;
        break;
      case "--out":
        args.out = next as Args["out"];
        i++;
        break;
      case "--noise":
        args.noise = Number(next);
        i++;
        break;
    }
  }
  return args;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const config = createDefaultConfig(args.seed);
  if (args.noise !== undefined) config.productionNoise = args.noise;

  let hookDesc = "ingen";
  const hook =
    args.scenario === "shock"
      ? (() => {
          const spec = {
            cityId: "A",
            good: "grain" as Good,
            scale: 0.5,
            startTick: Math.floor(args.ticks * 0.4),
            duration: 200,
          };
          hookDesc = `chock A/grain ×${spec.scale} @tick ${spec.startTick} i ${spec.duration} tickar`;
          return makeShockHook(spec);
        })()
      : undefined;

  const log = runScenario(config, args.ticks, hook);

  // Sammanfattande metrics per stad/vara.
  console.log(
    `\n=== scenario: ${args.scenario} | ${args.ticks} tickar | seed ${args.seed} ` +
      `| brus ±${(config.productionNoise * 100).toFixed(0)}% | ${hookDesc} ===\n`,
  );
  console.log("stad  vara     slutpris   CV(1000)  maxPeg  maxBrist");
  console.log("----  -------  --------  --------  ------  --------");
  const window = Math.min(1000, args.ticks);
  for (const c of config.cities) {
    for (const g of GOODS) {
      const base = config.basePrices[g];
      const prices = priceSeries(log, c.id, g);
      const tail = prices.slice(-window);
      const run = longestPegRun(prices, base * config.priceFloorFactor, base * config.priceCeilFactor);
      const maxShort = Math.max(...shortageSeries(log, c.id, g));
      console.log(
        `${c.id.padEnd(4)}  ${g.padEnd(7)}  ${prices[prices.length - 1].toFixed(2).padStart(8)}  ` +
          `${cv(tail).toFixed(4).padStart(8)}  ${String(run).padStart(6)}  ${maxShort.toFixed(2).padStart(8)}`,
      );
    }
  }
  console.log("");

  if (args.out !== "none") {
    const dir = resolve(process.cwd(), "scenario-out");
    mkdirSync(dir, { recursive: true });
    const file = resolve(dir, `${args.scenario}-${args.seed}.${args.out}`);
    writeFileSync(file, args.out === "csv" ? log.toCSV() : log.toJSON());
    console.log(`Metrics skrivna till ${file}\n`);
  }
}

main();
