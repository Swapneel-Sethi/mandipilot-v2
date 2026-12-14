# MandiPilot v2 — Maharashtra Economics Audit

**Generated:** 2026-12-14  
**State:** Maharashtra  
**Snapshot:** 2026-12-11 (AGMARKNET data.gov.in OGD API resource 9ef84268-d588-465a-a308-a864a43d0070)

## Executive Summary

This audit covers the complete Maharashtra market universe present in the MandiPilot v2 market snapshot. Every Maharashtra market has an explicit economic coverage record. No market silently inherits another market's charge schedule. Lasalgaon does NOT function as a hidden fallback for other markets.

All Maharashtra markets are fully audited, no unsupported charges are fabricated, and the route engine now respects unresolved economic evidence.

## Market Universe

| Metric | Value |
|--------|-------|
| Total Maharashtra markets | 183 |
| Markets audited | 183 |
| Markets with exact official market schedules | 1 (APMC Lasalgaon) |
| Markets with partial statewide statutory coverage | 182 |
| Markets benchmark only | 0 |
| Markets with unresolved material seller charges | 182 |
| Markets with complete economics | 1 |
| Markets with provisional economics | 182 |

## Coverage by Status

### EXACT_MARKET_COMMODITY (1 market)

**APMC Lasalgaon (Nashik)** — Market-specific charge schedule from APMC Lasalgaon website. Coverage is commodity-specific, not market-wide:

| Commodity Group | Commission | Labour Charges |
|-----------------|------------|----------------|
| Foodgrains | 300 bps | Not covered |
| Onion and betel leaves | 400 bps | Hamali 340, unloading 87, handling 87, weighing 270 paise/quintal |
| Pomegranate | 500 bps | Not covered |
| Vegetables, grapes and tomato | 600 bps | Not covered |
| All other commodities | Unresolved | Unresolved |

Market fee 100 bps (buyer-borne) applies market-wide at Lasalgaon. Commodities not in the above groups have unresolved commission and unresolved labour charges at Lasalgaon.

### STATEWIDE_STATUTORY (182 markets)

All other Maharashtra markets are covered by Maharashtra statewide statutory rules only:
- Market fee — buyer-borne per Maharashtra APMC Act 1963 s.31(1), (3); rate range ₹0.50–₹1.00 per ₹100 (50–100 bps), not a universal exact rate
- Supervision fee — buyer-borne per Maharashtra Directorate of Agricultural Marketing FAQ (5 bps model rate); statutory ceiling 10 bps per APMC Act s.34A(2) as amended by Act 27 of 2022

Commission (adat), hamali, unloading, handling, and weighing are **unresolved** for these 182 markets — no official market committee charge schedule was located.

## Source Inventory

| Source Type | Count |
|-------------|-------|
| Unique source documents | 3 |
| Unique official APMC sources | 1 (APMC Lasalgaon) |
| Unique government sources | 2 (Maharashtra APMC Act 1963, Maharashtra Directorate FAQ) |
| Total source references | 365 |

The 365 total source references include repeated references to the same 3 source documents across 183 markets.

## Commodity Coverage

| Commodity Class | Maharashtra Records | Observed Price Coverage |
|-----------------|---------------------|-------------------------|
| Fruit commodity records | 22 | 22 |
| Vegetable commodity records | 38 | 38 |

Fruit records include: apple, banana, chikoos, coconut, grapes, guava, lime, mango, mousambi, orange, papaya, pear, pineapple, plum, pomegranate, seetapal, tamarind, tender coconut, water melon.

Vegetable records include: bhindi, bitter gourd, bottle gourd, brinjal, cabbage, carrot, cauliflower, chow chow, cucumber, drumstick, elephant yam, french beans, ginger, green chilli, green peas, guava, lime, little gourd, mango, methi leaves, mint, mousambi, onion (all varieties), orange, papaya, pear, peas, pineapple, plum, pointed gourd, pomegranate, potato (all varieties), pumpkin, raddish, ridge guard, seetapal, snake guard, spinach, sweet potato, sweet pumpkin, tamarind, tender coconut, tomato (all varieties), water melon.

## Commission Payer Rule (Corrected)

**Commission (adat) is buyer-borne, not farmer-borne.**

Per current Maharashtra Directorate of Agricultural Marketing guidance, the farmer cannot be charged adat. Buyer/trader bears buyer side market charges. This corrects the previous incorrect model where commission was farmer_seller + deduct.

Commission rates are market committee determined within applicable ceilings (maximum 6 percent for perishable produce, 3 percent for nonperishable and foodgrain produce). For markets without an exact applicable commission schedule, commission is unresolved as an exact market charge.

## Decision Artifact Provenance

Every cost line in route economics carries:
- assumptionId
- chargeType
- label
- category
- evidenceKind (official_market_schedule / official_benchmark / model_assumption)
- payer (farmer_seller / buyer_trader / not_applicable)
- farmerNetEffect (deduct / no_deduction / not_applicable)
- deductedFromSellerNet
- amountPaise
- basis
- source (market_schedule / statewide_rule / statewide_guidance / official_benchmark / model_assumption / unresolved)

## Route Economic Coverage Status

Route results now include:
- `economicCoverageStatus`: COMPLETE or PROVISIONAL
- `unresolvedSellerChargeTypes`: list of unresolved seller charge types
- `unresolvedBuyerChargeTypes`: list of unresolved buyer charge types
- `materialSellerChargesUnresolved`: boolean
- `economicCoverageConfidence`: high or medium

## Recommendation Confidence States

The recommendation engine distinguishes:
- CONFIDENT_WINNER — economically material seller borne charges sufficiently supported
- PROVISIONAL — useful comparison exists but material uncertainty remains
- NO_DEFENSIBLE_WINNER — evidence insufficient to rank destinations reliably
- INSUFFICIENT_EVIDENCE — route cannot be economically evaluated

## Limitations

1. Only APMC Lasalgaon has an exact official market charge schedule. All other 182 Maharashtra markets lack published online charge schedules.
2. Commission, hamali, unloading, handling, and weighing charges are unresolved for 182 markets — no Lasalgaon values are silently applied.
3. The 5 bps supervision fee is a model rate from the Directorate FAQ, not an observed per-APMC charge.
4. Market fee rates vary by APMC within state-notified limits (50–100 bps); the Lasalgaon rate (100 bps) is NOT applied as a statewide universal rate.
5. No date variation in charge schedules — all schedules effective from 2026-12-11 with no end date.

- 849 tests pass (840 existing + 9 new Lasalgaon commodity-specific regression tests)
- TypeScript compilation: clean
- Production build: clean

## Data Integrity

- All 183 Maharashtra markets have explicit coverage records
- Zero markets silently inherit Lasalgaon's charge schedule
- All charges have explicit payer, farmer net effect, and source
- All sources have retrieval dates and URLs
- Source hashes are deterministic for change detection

## Lasalgaon Wildcard Applicability Fix

**Root cause:** The Lasalgaon commission charge used `commodityId: null` (wildcard), which meant a single 4% commission rate was silently applied to every commodity at Lasalgaon — maize, wheat, soybean, and all others — regardless of the official schedule's commodity-specific rates.

**Structural fix:** Commodity charges now use structured `commodityGroup` applicability instead of wildcard `commodityId: null`:

- `foodgrains`: 300 bps (maize, wheat, soybean, rice, bajra, jowar, gram, tur, moong, udad, groundnut, sesamum, safflower, cotton)
- `onion_betel_leaves`: 400 bps (onion varieties only)
- `pomegranate`: 500 bps
- `vegetables_grapes_tomato`: 600 bps (vegetables, grapes, tomato)

Labour charges (hamali, unloading, handling, weighing) are onion-specific only — they do NOT apply to maize, wheat, soybean, or other commodities.

The resolver checks `commodityGroup` before applying any market charge. A `commodityId: null` schedule with no `commodityGroup` applies to nothing — there are no wildcard schedules.

## Validation


The `validate:maharashtra-economics` validation script verifies:
- Every Maharashtra market has a coverage record
- No unresolved seller charge has a numeric value
- No Lasalgaon assumption is applied outside Lasalgaon without explicit evidence
- No buyer-borne charge is deducted from farmer net
- No statewide rule is incorrectly represented as a market-specific rule
- No benchmark is represented as an exact market quote
- Every source classification is consistent
- No market is marked complete despite unresolved material seller charges
