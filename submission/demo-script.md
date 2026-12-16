# MandiPilot — guided demo

Production: https://mandipilot-v2.vercel.app · Source: https://github.com/Swapneel-Sethi/mandipilot-v2/tree/arena/90483448-mandipilot-v2

**Before presenting:** open the live site, check `/sources` for the active observation date and source method, then run the demonstration once. The active snapshot, available commodity varieties, prices and markets change after refresh. Do not read old numerical examples or prior screenshots as current results.

## 1. Problem

A higher reported mandi price does not necessarily mean the seller keeps more after freight and other seller-borne costs. MandiPilot compares estimated seller net rather than the headline price alone.

## 2. Compare markets

Open `/ask`. Select an available commodity and variety (for example Red Onion if present), enter **100 quintals**, and select **Nashik**. Press **Compare markets**. The list includes only commodity varieties with matching dated and graded price observations at two or more mapped markets.

Point to the observation date and the stated source. A source labelled a third-party mirror is not a direct government API response. The app prefers eligible markets in the origin district and otherwise broadens to Maharashtra; it ranks up to four nearby eligible markets, not every market.

## 3. Seller return and evidence

Point out the observed price, estimated seller costs and net for the selected quantity. A negative amount is an **estimated loss**, not an error. Open **View full costs and evidence** to show the Decision Artifact, assumptions and verification. The result is an estimate, not a promise or a live quote; unknown charges and payer uncertainty remain disclosed.

## 4. Limitations and source

Open `/sources`. Read the actual source, method, observation date and coverage shown there. District origins and some destination coordinates are proxies; when road routing is not configured, distance is straight-line. Explain that freight and some costs are estimates. Do not claim pan-India coverage, current/live prices, all-market ranking, or exact farm-to-yard road distance.

The older checked-in PPT/PDF and screenshots reflect a previous agent-based interface and historic data; they must be refreshed and verified before using them as a current-product demo.
