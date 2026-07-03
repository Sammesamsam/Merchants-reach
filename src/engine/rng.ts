/**
 * Seedbar deterministisk RNG (mulberry32).
 * Samma seed → exakt samma sekvens, på alla plattformar.
 */
export class Rng {
  private state: number;

  constructor(seed: number) {
    // Säkerställ ett 32-bitars heltalstillstånd.
    this.state = seed >>> 0;
  }

  /** Nästa flyttal i [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Flyttal i [min, max). */
  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }
}
