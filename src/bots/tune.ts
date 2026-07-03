import { createDefaultConfig } from "../engine/config";
import type { SimConfig } from "../engine/types";
import { RandomBot } from "./randomBot";
import { GreedyBot } from "./greedyBot";
import { ForecastBot } from "./forecastBot";
import { runBotSim } from "./harness";
import type { BotResult } from "./harness";

/**
 * Tuning-CLI (M6): kör Random/Greedy/Forecast över flera seeds och skriver ut
 * förmögenhets-MULTIPLAR relativt startkassan. Målbild:
 *   - GreedyBot  ~2–4×   (spread finns men frakt/påverkan tar en stor bit)
 *   - ForecastBot tydligt > GreedyBot (att läsa marknaden lönar sig → H1)
 *   - RandomBot  < 1×    (ren slump ska förlora)
 *
 * Detta är ett MÄTVERKTYG för att vrida rattar (frakt, spread, brus, slippage),
 * inte ett test. Kör: npm run tune  [-- --ticks N --cash C --seeds 1,2,7,99]
 */

const START_CASH_DEFAULT = 1000;
const TICKS_DEFAULT = 2000;
const SEEDS_DEFAULT = [1, 2, 7, 99];

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function num(name: string): number | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1]) return parseFloat(process.argv[i + 1]);
  return undefined;
}

/**
 * Drar varje stads produktion av varje vara mot dess EGNA konsumtion med faktor
 * `k` (0 = orörd, 1 = exakt självförsörjande = inga spreadar). Låter mig komprimera
 * prisspreadar mellan städer utan att handreda varje siffra.
 */
function compressSpreads(config: SimConfig, k: number): void {
  if (k <= 0) return;
  for (const city of config.cities) {
    for (const g of Object.keys(config.consumptionPerCapita) as (keyof typeof config.consumptionPerCapita)[]) {
      const cur = city.production[g];
      if (cur === undefined) continue;
      const selfSufficient = city.population * config.consumptionPerCapita[g];
      city.production[g] = cur + (selfSufficient - cur) * k;
    }
  }
}

function buildConfig(seed: number, startCash: number): SimConfig {
  const config = createDefaultConfig(seed);
  config.traders = [{ id: "t1", startCash, startCity: "A" }];

  // Ratt-overrides för snabb svepning (bakas in i config.ts när de duger).
  const fixed = num("fixed");
  const perunit = num("perunit");
  const travel = num("travel");
  const impact = num("impact");
  const noise = num("noise");
  const conv = num("conv");
  const spread = num("spread");
  if (fixed !== undefined) config.freight.fixedFee = fixed;
  if (perunit !== undefined) config.freight.perUnitFee = perunit;
  if (travel !== undefined) config.freight.travelTime = travel;
  if (impact !== undefined) config.marketImpactCoeff = impact;
  if (noise !== undefined) config.productionNoise = noise;
  if (conv !== undefined) config.convergenceRate = conv;
  if (spread !== undefined) compressSpreads(config, spread);

  const season = num("season");
  const period = num("period");
  if (config.seasonality) {
    if (season !== undefined) config.seasonality.amplitude = season;
    if (period !== undefined) config.seasonality.period = period;
  }

  return config;
}

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function fmtRow(label: string, mult: number[], startCash: number): string {
  const avg = mean(mult);
  const per = mult.map((m) => `${m.toFixed(2)}×`).join("  ");
  return `${label.padEnd(11)} avg ${avg.toFixed(2)}×  (${(avg * startCash).toFixed(0)} kr)   [${per}]`;
}

function main(): void {
  const ticks = parseInt(arg("ticks", String(TICKS_DEFAULT)), 10);
  const startCash = parseInt(arg("cash", String(START_CASH_DEFAULT)), 10);
  const seeds = arg("seeds", SEEDS_DEFAULT.join(",")).split(",").map((s) => parseInt(s, 10));

  const cfg0 = buildConfig(seeds[0], startCash);
  const f = cfg0.freight;
  console.log(`\n=== TUNING: ${ticks} tickar, start ${startCash} kr, seeds ${seeds.join(",")} ===`);
  console.log(
    `frakt fixed=${f.fixedFee} perUnit=${f.perUnitFee} travelTime=${f.travelTime} | ` +
      `impact=${cfg0.marketImpactCoeff} | noise=${cfg0.productionNoise} | conv=${cfg0.convergenceRate} | ` +
      `säsong=${cfg0.seasonality?.amplitude ?? 0}/period=${cfg0.seasonality?.period ?? 0}`,
  );

  const rnd: number[] = [];
  const grd: number[] = [];
  const fcs: number[] = [];
  const samples: { greedy: BotResult; forecast: BotResult } = { greedy: null!, forecast: null! };

  for (const s of seeds) {
    const cfg = buildConfig(s, startCash);
    const r = runBotSim(cfg, new RandomBot(s * 3 + 1), "t1", ticks);
    const g = runBotSim(cfg, new GreedyBot(), "t1", ticks);
    const fc = runBotSim(cfg, new ForecastBot(), "t1", ticks);
    rnd.push(r.netWorth / startCash);
    grd.push(g.netWorth / startCash);
    fcs.push(fc.netWorth / startCash);
    if (s === seeds[0]) {
      samples.greedy = g;
      samples.forecast = fc;
    }
  }

  console.log("\n" + fmtRow("RandomBot", rnd, startCash));
  console.log(fmtRow("GreedyBot", grd, startCash));
  console.log(fmtRow("ForecastBot", fcs, startCash));

  const edge = mean(fcs) / mean(grd);
  console.log(`\nForecast-edge (forecast / greedy): ${edge.toFixed(2)}×`);
  console.log(
    `Greedy trades/travels: ${samples.greedy.trades}/${samples.greedy.travels} | ` +
      `Forecast: ${samples.forecast.trades}/${samples.forecast.travels}`,
  );

  console.log("\n— Forecast top-motiveringar —");
  const top = Object.entries(samples.forecast.rationaleCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);
  for (const [k, n] of top) console.log(`   ${n}×  ${k}`);
}

main();
