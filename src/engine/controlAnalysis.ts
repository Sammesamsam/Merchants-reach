import { GOODS } from "./types";
import type { GameState, GoodMap, SimConfig } from "./types";

export interface OwnerResourceControl {
  ownerId: string;
  amountByGood: GoodMap;
  shareByGood: GoodMap;
}

export interface ResourceControlAnalysis {
  byOwner: OwnerResourceControl[];
  totalByGood: GoodMap;
  basis: "configured-production-and-investments";
}

export interface CityImportDependence {
  cityId: string;
  ownerId: string;
  shortageByGood: GoodMap;
  dependenceRatio: number;
}

function emptyGoods(): GoodMap {
  return Object.fromEntries(GOODS.map((good) => [good, 0])) as GoodMap;
}

function ownerId(owner: string | undefined): string {
  return owner ?? "unowned";
}

/** Beräknar strukturell produktionskontroll utan att återskapa motorns ticklogik. */
export function analyzeResourceControl(state: GameState, config: SimConfig): ResourceControlAnalysis {
  const amounts = new Map<string, GoodMap>();
  const totalByGood = emptyGoods();
  const ensureOwner = (id: string): GoodMap => {
    let amount = amounts.get(id);
    if (!amount) {
      amount = emptyGoods();
      amounts.set(id, amount);
    }
    return amount;
  };

  for (const city of state.cities) {
    const cityConfig = config.cities.find((candidate) => candidate.id === city.id);
    if (!cityConfig) continue;
    const amount = ensureOwner(ownerId(city.owner));
    for (const good of GOODS) {
      amount[good] += cityConfig.production[good] ?? 0;
    }
  }

  for (const building of state.buildings) {
    const amount = ensureOwner(building.ownerId);
    if (building.level <= 0) continue;
    const effect = config.investment.effectPerLevel[building.good] ?? 0;
    amount[building.good] += effect * building.level;
  }

  for (const amount of amounts.values()) {
    for (const good of GOODS) totalByGood[good] += amount[good];
  }

  const byOwner = [...amounts.entries()].map(([id, amount]) => {
    const shareByGood = emptyGoods();
    for (const good of GOODS) {
      shareByGood[good] = totalByGood[good] > 0 ? amount[good] / totalByGood[good] : 0;
    }
    return { ownerId: id, amountByGood: amount, shareByGood };
  });
  return { byOwner, totalByGood, basis: "configured-production-and-investments" };
}

/** Visar bristbaserat importtryck; det är inte en exakt historisk importvolym. */
export function analyzeImportDependence(state: GameState, config: SimConfig): CityImportDependence[] {
  return state.cities.map((city) => {
    const shortageByGood = emptyGoods();
    let demand = 0;
    let shortage = 0;
    for (const good of GOODS) {
      const desired = city.population * config.consumptionPerCapita[good];
      shortageByGood[good] = city.shortage[good];
      demand += desired;
      shortage += city.shortage[good];
    }
    return {
      cityId: city.id,
      ownerId: ownerId(city.owner),
      shortageByGood,
      dependenceRatio: demand > 0 ? Math.min(1, shortage / demand) : 0,
    };
  });
}

export function analyzeStrategicControl(state: GameState, config: SimConfig) {
  return {
    resources: analyzeResourceControl(state, config),
    imports: analyzeImportDependence(state, config),
  };
}