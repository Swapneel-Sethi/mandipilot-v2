# MandiPilot v2

Agricultural commerce intelligence. Compare market routes on net realization,
not headline price.

This repository currently contains the product and design-system foundation
only. No market snapshot, economic engine, or agent runtime is wired up yet, so
every price, route, and recommendation surface renders an explicit unavailable
or empty state.

## Stack

- Next.js 16 App Router with React 19
- TypeScript (strict)
- Tailwind CSS 4
- Figtree for interface headings, Roboto for dense content

## Routes

| Route            | Purpose                                                       |
| ---------------- | ------------------------------------------------------------- |
| `/`              | Overview: basis, KPIs, price spread, snapshot, opportunities  |
| `/ask`           | Command bar, agent activity, interpretation, manual analysis  |
| `/markets`       | Filters, comparison bar, observed market price table          |
| `/sources`       | Snapshot provenance, source registry, assumptions, method     |
| `/history`       | Locally stored decisions                                      |
| `/decision/[id]` | Recommendation, route comparison, costs, scenarios, evidence  |

## Scripts

```bash
npm run dev        # development server
npm run build      # production build
npm run start      # serve the production build
npm run lint       # eslint
npm run typecheck  # tsc --noEmit
```

## Data policy

Displayed values must come from a verified snapshot with named provenance.
Missing data is shown as `—`, "Not available", or an empty state. The interface
does not invent prices, markets, distances, or recommendations.
