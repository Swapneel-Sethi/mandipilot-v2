# Submission checklist

Check these items against the exact commit and live deployment to be submitted; this file does not claim they have already passed.

- [ ] Confirm production's deployed commit and the repository branch submitted to judges match. The current development branch is `arena/90483448-mandipilot-v2`; do not assume `master` contains it.
- [ ] Run `npm ci`, `npm test`, `npm run typecheck`, `npm run lint`, and `npm run build` in a suitable network environment.
- [ ] Open `/ask`, select an available commodity and variety, quantity and district, and complete a comparison. Check observed date, source and seller net.
- [ ] Confirm a negative net is labelled as an estimated loss and the full Decision Artifact verifies.
- [ ] Verify that `/sources` and `/api/sources` identify the current source and method. Describe a third-party mirror as a mirror, not the official API.
- [ ] Test the live endpoint and the current snapshot; `scripts/audit-guided-options.ts` against the bundled snapshot alone is not a live deployment test.
- [ ] Read `demo-script.md`, `demo-shot-list.md` and `judge-notes.md` before presenting.
- [ ] Refresh and verify the old PPT/PDF and screenshots before submitting them: they currently depict an earlier agent-based UI and historical figures.
- [ ] State that prices are dated observations; geographic distances, costs and net returns are estimates, and candidate rankings do not include all markets.
- [ ] Verify hyperlinks and avoid including credentials or unpublished personal information.
