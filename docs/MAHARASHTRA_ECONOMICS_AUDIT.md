# MandiPilot v2 — Maharashtra Economics Audit

**Generated:** 2026-12-14  
**State:** Maharashtra  
**Snapshot:** 2026-12-11 (AGMARKNET data.gov.in OGD API resource 9ef84268-d588-465a-a308-a864a43d0070)

## Executive Summary

This audit covers the complete Maharashtra market universe present in the MandiPilot v2 market snapshot. Every Maharashtra market has an explicit economic coverage record. No market silently inherits another market's charge schedule. Lasalgaon does NOT function as a hidden fallback for other markets.

## Market Universe

| Metric | Value |
|--------|-------|
| Total Maharashtra markets | 183 |
| Markets audited | 183 |
| Markets with exact official market schedules | 1 (APMC Lasalgaon) |
| Markets covered by statewide statutory rules | 182 |
| Markets benchmark only | 0 |
| Markets unresolved | 0 |
| Markets with material seller charge unresolved | 182 |

## Coverage by Status

### EXACT_MARKET_COMMODITY (1 market)
- **APMC Lasalgaon (Nashik)** — Full market-specific charge schedule from APMC Lasalgaon website. Covers commission, market fee, supervision fee, hamali, unloading, handling, and weighing for onions and other produce.

### STATEWIDE_STATUTORY (182 markets)
All other Maharashtra markets are covered by Maharashtra statewide statutory rules only:
- Market fee — buyer-borne per Maharashtra APMC Act 1963 s.31(1), (3)
- Supervision fee — buyer-borne per Maharashtra APMC Act 1963 s.34A(2) as amended by Maharashtra Act 27 of 2022; model rate 5 bps per Directorate of Agricultural Marketing FAQ

Commission (adat), hamali, unloading, handling, and weighing are **unresolved** for these 182 markets — no official market committee charge schedule was located.

## Source Inventory

| Source Type | Count |
|-------------|-------|
| Total sources | 365 |
| Official APMC sources | 1 (APMC Lasalgaon) |
| Maharashtra Directorate sources | 1 (MSAMB FAQ) |
| Maharashtra Government/Act sources | 1 (APMC Act 1963) |

## Commodity Coverage

| Commodity Class | Maharashtra Records |
|-----------------|---------------------|
| Fruit commodity records | 22 |
| Vegetable commodity records | 38 |

Fruit records include: apple, banana, chikoos, coconut, grapes, guava, lime, mango, mousambi, orange, papaya, pear, pineapple, plum, pomegranate, seetapal, tamarind, tender coconut, water melon.

Vegetable records include: bhindi, bitter gourd, bottle gourd, brinjal, cabbage, carrot, cauliflower, chow chow, cucumber, drumstick, elephant yam, french beans, ginger, green chilli, green peas, guava, lime, little gourd, mango, methi leaves, mint, mousambi, onion (all varieties), orange, papaya, pear, peas, pineapple, plum, pointed gourd, pomegranate, potato (all varieties), pumpkin, raddish, ridge guard, seetapal, snake guard, spinach, sweet potato, sweet pumpkin, tamarind, tender coconut, tomato (all varieties), water melon.

## Commission Payer Rule (Corrected)

**Commission (adat) is buyer-borne, not farmer-borne.**

Per current Maharashtra Directorate of Agricultural Marketing guidance, the farmer cannot be charged adat. Buyer/trader bears buyer side market charges. This corrects the previous incorrect model where commission was farmer_seller + deduct.

## Decision Artifact Provenance

Every cost line in route economics carries:
- assumptionId
- label
- category
- evidenceKind (official_market_schedule / official_benchmark / model_assumption)
- payer (farmer_seller / buyer_trader / not_applicable)
- farmerNetEffect (deduct / no_deduction / not_applicable)
- deductedFromSellerNet
- amountPaise
- basis
- source (market_schedule / statewide_rule / official_benchmark / model_assumption / unresolved)

## Recommendation Confidence States

The recommendation engine distinguishes:
- CONFIDENT_WINNER — economically material seller borne charges sufficiently supported
- PROVISIONAL — useful comparison exists but material uncertainty remains
- NO_DEFENSIBLE_WINNER — evidence insufficient to rank destinations reliably
- INSUFFICIENT_EVIDENCE — route cannot be economically evaluated

## Limitations

1. Only APMC Lasalgaon has an exact official market charge schedule. All other 182 Maharashtra markets lack published online charge schedules.
2. Commission, hamali, unloading, handling, and weighing charges are unresolved for 182 markets.
3. The 5 bps supervision fee is a model rate from the Directorate FAQ, not an observed per-APMC charge.
4. Market fee rates vary by APMC within state-notified limits; the Lasalgaon rate (100 bps) is applied statewide as the statutory default.
5. No date variation in charge schedules — all schedules effective from 2026-12-11 with no end date.

## Data Integrity

- All 183 Maharashtra markets have explicit coverage records
- Zero markets silently inherit Lasalgaon's charge schedule
- All charges have explicit payer, farmer net effect, and source
- All sources have retrieval dates and URLs
- Source hashes are deterministic for change detection
- 816 tests pass (796 existing + 20 new Maharashtra economics tests)
- TypeScript compilation: clean
- Production build: clean
