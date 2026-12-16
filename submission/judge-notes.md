# MandiPilot judge notes

- Live product: https://mandipilot-v2.vercel.app
- Current production development branch: https://github.com/Swapneel-Sethi/mandipilot-v2/tree/arena/90483448-mandipilot-v2. The repository's default branch can differ from the deployment; verify the commit before submission.
- `/ask` is the guided comparison form, not the old agent console. There is no `/markets` page.
- Pick a commodity/variety, quantity in quintals and origin district. Options require at least two mapped markets with same-date, same-grade observations. The engine prefers the district and falls back to Maharashtra; it ranks up to four closest eligible markets, not the entire state.
- Gross is the observed modal price times the quantity. The estimated seller net is gross minus estimated seller-borne costs. A negative net is a projected loss and remains part of the verified comparison. Buyer-borne charges are not subtracted from seller net; commission-payer uncertainty and unknown charges are disclosed.
- Prices and dates are snapshot observations, not live quotes. Check `/sources` or `/api/sources` for the active source and method. The refresh can use a third-party mirror when the government API is unavailable; a mirror is not a direct government API response.
- District references and market coordinates can be geographic proxies. Without configured road routing, distances are Haversine straight-line estimates. Freight, seller costs and net are model estimates, not guaranteed actual proceeds.
- The snapshot schema, references and canonical SHA-256 are checked at load. A source hash is recorded, but the original source payload is not retained for independent re-verification at load. The Decision Artifact is verified on the server and stored locally in the browser for the decision page.
- Scope and counts vary as the snapshot refreshes. Read current metrics from `/api/sources`, not a historical total in a previous slide.

## Verification

Run `npm test`, `npm run typecheck`, `npm run lint`, and `npm run build`. Run `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/audit-guided-options.ts` for the bundled snapshot; pass a verified snapshot file to audit another snapshot. Test the actual production deployment separately.

The checked-in PPT/PDF and `assets/` were created for an older agent UI and historical data. They are not a reliable representation of the current guided product; refresh them before using them for judging.
