import type { Bot } from "./types";
import { FounderBot } from "./founderBots";
import { InvestorBot } from "./routeBots";

/**
 * RivalBot (0.5 "Rivalen") — AI-motståndaren.
 *
 * INGEN ny intelligens: den ORKESTRERAR botar som redan bevisats i tidigare
 * prototyper, exakt som specen kräver:
 *   1. Platsval: FounderBot-scoringen (omlandets råvaruvärde × komplementaritet
 *      mot eget nätverk — 0.3-principen "räkna in egen påverkan"). Den tar alltså
 *      ett BRA läge → känslan "den snodde min plats" är avsiktlig.
 *   2. Efter grundandet: den DISCIPLINERADE InvestorBot (0.3/M7) — öppnar sina
 *      mest lönsamma rutter (StructureBot-logik via diversifiedTopRoutes) OCH
 *      investerar återhållsamt i produktionsbyggnader (native-varor, aldrig i
 *      egna importmarknader, tak + reserv). Duglig, inte optimal.
 *
 * Den spelar med SAMMA regler som människan (ingen fusk-rabatt): egen kassa, egna
 * städer/rutter/byggnader, samma frakt/påverkan. Konkurrensen sker via kärnans
 * ensamrätts-/startskyddsradier (lägen) och via delade prisbilder (marknadsandelar).
 *
 * Determinism: ren funktion av state + seed (FounderBot skannar, InvestorBot läser
 * bara publik state). Ingen engine-RNG konsumeras av botens beslut.
 */
export class RivalBot extends FounderBot {
  constructor(targetCities = 3, numRoutes = 3, warmup = 300) {
    super(targetCities, numRoutes, warmup);
  }

  /** Efter grundandet tar den disciplinerade investeraren över (rutter + byggnader). */
  protected override makePostFoundingBot(numRoutes: number, warmup: number): Bot {
    return new InvestorBot(numRoutes, warmup);
  }
}
