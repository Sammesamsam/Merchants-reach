/**
 * 0.15 "Landskapet" — Steg 0 baslinje + upplösnings-jämförelse (headless node-verktyg).
 *
 * Mäter den spelbara kartan (createMapConfig med dynamics+distance+ports) vid olika
 * upplösningar `k` och skriver ut en tabell: kartgenereringstid, cellantal, dugliga
 * startlägen, samt en FounderBot-runda (grundade städer, nettoförmögenhet, sim-tid).
 *
 * Syftet är dubbelt:
 *   1. FACIT för Steg 1 (spec §5): siffrorna vid k=1 innan skalningen, som Steg 1 ska
 *      återskapa ekonomiskt (och k=3 ska matcha inom tolerans → H0).
 *   2. Prestandakontroll (spec §8): tidsmät kartgenerering + första Dijkstra-frakt vid
 *      ~k² fler celler innan den spelbara kartan flippas till en högre upplösning.
 *
 * Körs: `npm run baseline` (tsx). Node-verktyg → node-globaler tillåtna (tsconfig.node.json).
 */
import { performance } from "node:perf_hooks";
import { createMapConfig } from "../engine/config";
import { resolveMap } from "../engine/map";
import { FounderBot } from "../bots/founderBots";
import { runMultiBotSim } from "../bots/harness";
import type { BotEntry } from "../bots/harness";
import type { GameState, SimConfig } from "../engine/types";

const SEEDS = [1, 2, 3, 4, 5];
const RESOLUTIONS = [1, 3];
const SIM_TICKS = 800;
const START_CASH = 15_000;

function playableConfig(seed: number, resolution: number): SimConfig {
  const config = createMapConfig(seed, { dynamics: true, distance: true, ports: true, resolution });
  config.traders = [{ id: "founder", startCash: START_CASH, startCity: "" }];
  return config;
}

function foundedCities(state: GameState): number {
  return state.cities.filter((c) => c.owner === "founder" && c.pos).length;
}

interface Row {
  resolution: number;
  seed: number;
  cells: number;
  genMs: number;
  simMs: number;
  founded: number;
  netWorth: number;
}

function measure(seed: number, resolution: number): Row {
  const config = playableConfig(seed, resolution);
  const t0 = performance.now();
  const map = resolveMap(config)!;
  const genMs = performance.now() - t0;

  const entries: BotEntry[] = [{ id: "founder", bot: new FounderBot(3, 3, 300) }];
  const t1 = performance.now();
  const { results, finalState } = runMultiBotSim(config, entries, SIM_TICKS);
  const simMs = performance.now() - t1;

  return {
    resolution,
    seed,
    cells: map.width * map.height,
    genMs,
    simMs,
    founded: foundedCities(finalState),
    netWorth: Math.round(results.founder.netWorth),
  };
}

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function main(): void {
  const rows: Row[] = [];
  for (const k of RESOLUTIONS) {
    for (const seed of SEEDS) rows.push(measure(seed, k));
  }

  console.log(`\n0.15 "Landskapet" — baslinje (${SIM_TICKS} tickar, FounderBot 15k, seeds ${SEEDS.join(",")})\n`);
  console.log("  k | seed | cells  | gen ms | sim ms | founded | netWorth");
  console.log("  --+------+--------+--------+--------+---------+---------");
  for (const r of rows) {
    console.log(
      `  ${r.resolution} | ${String(r.seed).padStart(4)} | ${String(r.cells).padStart(6)} | ${r.genMs
        .toFixed(1)
        .padStart(6)} | ${r.simMs.toFixed(0).padStart(6)} | ${String(r.founded).padStart(7)} | ${String(r.netWorth).padStart(8)}`,
    );
  }

  console.log("\n  aggregat (medel över seeds):");
  console.log("  k | gen ms | sim ms | founded | netWorth");
  console.log("  --+--------+--------+---------+---------");
  for (const k of RESOLUTIONS) {
    const rk = rows.filter((r) => r.resolution === k);
    console.log(
      `  ${k} | ${mean(rk.map((r) => r.genMs))
        .toFixed(1)
        .padStart(6)} | ${mean(rk.map((r) => r.simMs))
        .toFixed(0)
        .padStart(6)} | ${mean(rk.map((r) => r.founded))
        .toFixed(2)
        .padStart(7)} | ${Math.round(mean(rk.map((r) => r.netWorth)))
        .toString()
        .padStart(8)}`,
    );
  }
  console.log("");
}

main();
