/**
 * Official charge schedules that are already cited by the assumption registry.
 *
 * Every entry here must be a URL that the registry itself uses as the source for
 * a charge rate, so this map can never introduce a source the economics do not
 * already rely on. It exists so a reader can open the published schedule for a
 * market whose own rates are in use, without depending on a web index that may
 * not carry the page.
 *
 * Keep this list small and verified. A guessed URL is worse than no URL.
 */

export type KnownChargeSchedule = {
  title: string;
  url: string;
  /** The assumption ids whose rates come from this schedule. */
  assumptionIds: string[];
};

export const KNOWN_CHARGE_SCHEDULES: Record<string, KnownChargeSchedule> = {
  "mkt-maharashtra-nashik-apmc-lasalgaon-e829d4cf5b": {
    title: "APMC Lasalgaon: Market charges",
    url: "https://apmclasalgaon.com/eng/market-size.php",
    assumptionIds: [
      "commission-adati-maharashtra",
      "market-fee-maharashtra-apmc",
      "loading-hamali-lasalgaon",
      "unloading-utarai-lasalgaon",
      "handling-warai-lasalgaon",
      "weighing-tolai-lasalgaon",
    ],
  },
};

export function knownChargeSchedule(
  marketId: string,
): KnownChargeSchedule | undefined {
  return KNOWN_CHARGE_SCHEDULES[marketId];
}
