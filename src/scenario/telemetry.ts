import { GOODS } from "../engine/types";
import type { GameState } from "../engine/types";

/** En telemetri-rad per stad och tick. */
export interface CityFrame {
  id: string;
  prices: Record<string, number>;
  inventory: Record<string, number>;
  shortage: Record<string, number>;
}

/** En telemetri-ram (ett tick). */
export interface Frame {
  tick: number;
  cities: CityFrame[];
}

/**
 * Strukturerad telemetri-logg (§6): priser, lager, brist per tick.
 * Transaktioner/kassor läggs till när spelare/botar finns (M4+).
 */
export class TelemetryLog {
  readonly frames: Frame[] = [];

  record(state: GameState): void {
    this.frames.push({
      tick: state.tick,
      cities: state.cities.map((c) => ({
        id: c.id,
        prices: { ...c.prices },
        inventory: { ...c.inventory },
        shortage: { ...c.shortage },
      })),
    });
  }

  toJSON(): string {
    return JSON.stringify(this.frames);
  }

  /** Long-format CSV: en rad per (tick, stad, vara). */
  toCSV(): string {
    const header = "tick,city,good,price,inventory,shortage";
    const rows: string[] = [header];
    for (const f of this.frames) {
      for (const c of f.cities) {
        for (const g of GOODS) {
          rows.push(
            `${f.tick},${c.id},${g},${c.prices[g]},${c.inventory[g]},${c.shortage[g]}`,
          );
        }
      }
    }
    return rows.join("\n");
  }
}
