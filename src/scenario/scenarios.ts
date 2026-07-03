import { createEngine } from "../engine/engine";
import type { Good, SimConfig } from "../engine/types";
import { TelemetryLog } from "./telemetry";

/**
 * En hook körs precis före varje tick och kan modulera kärnan
 * (t.ex. injicera en produktionschock via engine.setProductionScale).
 */
export type ScenarioHook = (engine: ReturnType<typeof createEngine>, tick: number) => void;

/** Kör en headless-simulering och loggar telemetri per tick. */
export function runScenario(
  config: SimConfig,
  ticks: number,
  hook?: ScenarioHook,
): TelemetryLog {
  const engine = createEngine(config);
  const log = new TelemetryLog();
  for (let t = 0; t < ticks; t++) {
    if (hook) hook(engine, t);
    engine.tick();
    log.record(engine.getState());
  }
  return log;
}

/** Specifikation för en produktionschock. */
export interface ShockSpec {
  cityId: string;
  good: Good;
  /** Produktionsskala under chocken (t.ex. 0.5 = halverad, 0 = helt stopp). */
  scale: number;
  startTick: number;
  duration: number;
}

/**
 * Bygger en hook som sätter produktionsskala vid startTick och
 * återställer till 1 när chocken är över.
 */
export function makeShockHook(spec: ShockSpec): ScenarioHook {
  return (engine, tick) => {
    if (tick === spec.startTick) {
      engine.setProductionScale(spec.cityId, spec.good, spec.scale);
    } else if (tick === spec.startTick + spec.duration) {
      engine.setProductionScale(spec.cityId, spec.good, 1);
    }
  };
}
