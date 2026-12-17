# Market charge coverage: initial research status

This is an **incomplete investigation**, not a source dataset for production rates. It must not be used as evidence that every market or charge has been searched. No statewide low/central/high range was established here and no new charge rate was activated.

## Candidate inventory

Run `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/inventory-guided-markets.ts` for the bundled snapshot, or provide a validated snapshot JSON path as the argument. The script executes the existing guided selection for every available commodity and origin and prints the union of selected markets. `guided-market-inventory.json` records the bundled-snapshot result: 167 distinct candidates over 92 commodities and 33 origins, captured 2026-12-11T14:44:38.907Z. It is not a static master list; a refreshed snapshot can change it. The inventory contains market IDs to distinguish sub-yards and similarly named markets.

## Pages opened in the initial investigation

- [Lasalgaon APMC schedule](https://apmclasalgaon.com/eng/market-size.php): publishes commodity-dependent commission, labour and weighing amounts and market fee. The page is undated and lists market fee as paid by the buyer. The schedule and legislation differ on commission payer; the current planning model does not deduct commission or market fee. This does not establish the charges of a different sub-yard or other categories.
- [Government of India Economic Survey 2014–15, table 8.3](https://www.indiabudget.gov.in/budget2015-2016/es2014-15/echapvol1-08.pdf): historical 2013–14 market fee and broad commission categories for Vashi and Pune. It is not evidence of current tariffs, payer, or all 12 charges.
- [Tasgaon aggregator market information](https://www.bharatkheti.com/mandi/maharashtra/sangli/tasgaon): lists commission, fee, weighing and hamali amounts but does not specify their units or the schedule's date; its visible 2025 price update date must not be treated as the charge date. The amounts cannot safely be activated without confirmation.
- [Pune APMC](https://apmcpune.in/en): market information and prices; the opened page does not establish a complete charge schedule.
- [Mumbai APMC markets](https://www.mumbaiapmc.org/en/market-en): market information and aggregate revenues, not unit charge rates.

These searches are preliminary, not the requested exhaustive English/Marathi/Hindi source audit. One study in one district is not automatically a statewide range. Positive ranges cannot be invented from a single rate. Farm-to-road-head transport, storage use and distance depend on the individual journey and services; the three-input flow cannot verify whether a specific transaction incurs them. Commission and brokerage may overlap. Actual legal payer and applicability require confirmation.

## Current refresh limitation

The existing refresh endpoint updates the verified price snapshot, not the hard-coded charge assumptions or market-charge schedules. The UI now says so. Existing decision artifacts refer to their original snapshot; a new comparison is required to use a newer one. No charge refresh was attempted in this investigation: updated charge lines **0**, checked charge sources **0**. There is no source-by-source failure summary or per-line refresh log yet. The requested changed-prices-and-changed-charges end-to-end mock test and recomputation of all pages have not been implemented.

## Illustrative pre-change references

Historical pre-fix figures using the bundled 2026-12-11 snapshot and the former all-12-seller-pays calculation and 10,000 kg (100 quintals):

| Origin and commodity | Destination | Gross | Existing planning net |
| --- | --- | ---: | ---: |
| APMC Nasik, Onion/Red | APMC Lasalgaon | ₹210,000.00 | ₹175,944.30 |
| APMC Pune, Beans/Other | APMC Pune | ₹500,000.00 | ₹449,022.33 |
| APMC Pune, Beans/Other | APMC Mumbai | ₹240,000.00 | ₹200,885.42 |

The Pune origin and quantity above are explicit illustrative choices, not a claim about an unspecified prior reference case. The 0 km same-market reference gives ₹0 estimated freight even though actual farm travel can be nonzero. These are historical scenario outputs, not farmer receipts; they predate the buyer-fee correction. The requested new sourced charge ranges and refresh are not implemented.
