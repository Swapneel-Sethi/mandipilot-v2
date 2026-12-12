# MandiPilot v2 — three minute demo script

Rack It Up 2026 · Production: https://mandipilot-v2.vercel.app

Total: 3:00. Every number in this script was read from the live production API on
2026-12-13 and is reproducible with the request in `judge-notes.md`.

---

## 0:00 — 0:20 · The problem

**Say:**

> A farmer with ten tonnes of onions sees one number per market: the modal price.
> That is not what they keep. Freight, commission, market charges, labour and
> handling are deducted after the sale, and they grow with distance.
>
> So the question is not "which mandi shows the highest price". It is "where do I
> actually keep the most money". MandiPilot answers that second question, and it
> refuses to guess.

**Show:** production home page. Do not scroll.

---

## 0:20 — 0:40 · Open the Ask surface

**Do:** open `https://mandipilot-v2.vercel.app/ask`

**Say:**

> This is the Ask surface. It is an agent, but the agent is not the source of
> truth. It can only call deterministic tools, and it is forbidden from producing
> a monetary value itself.

**Point at:** the prompt field.

---

## 0:40 — 1:15 · The golden question

**Do:** type exactly:

```text
I have 10 tonnes of onions in Nashik. Where should I sell?
```

**Press enter. Let the run complete.**

**Say while it runs:**

> Watch the tool calls. First it resolves canonical market and commodity IDs from
> the official snapshot. Then it calls the comparison engine.

**When the answer lands, point at the tool result, not the prose:**

> The agent's sentences are explanation. Every numeric literal in model prose is
> stripped before it reaches the browser and replaced with "the deterministic
> value". The figures you can trust come from the tool result panel and from the
> Decision Artifact.

---

## 1:15 — 1:45 · Why the winner wins

**Do:** open the decision page linked from the answer, or use the deterministic
comparison in `/markets` with these two destinations:

```text
Origin:      APMC Nasik
Commodity:   Onion, Red · Local grade · modal price
Quantity:    10,000 kg
Destinations: Amrawati (Frui & Veg. Market) and APMC Manmad
```

**Say:**

> Here is the whole argument in two rows.
>
> Amrawati quotes 2,100 rupees per quintal. Manmad quotes 2,000. Amrawati looks
> better by 100 rupees a quintal.
>
> Amrawati is 425.9 km away, so the seller borne cost is 25,282 rupees and 42
> paise. Manmad is 72.9 km away, so the cost is 11,537 rupees and 81 paise.
>
> Net realization: Manmad 188,462 rupees 19 paise. Amrawati 184,717 rupees 58
> paise.
>
> The higher price loses by 3,744 rupees 61 paise. That is the product.

**Point at:** gross sale value, seller borne cost, net realization, distance.

---

## 1:45 — 2:05 · Verification and the Decision Artifact

**Do:** scroll to the verification panel on the decision page.

**Say:**

> This is not a chat transcript. It is a Decision Artifact, version 1.1.0. Its ID
> is content addressed with SHA-256, so tampering breaks verification.
>
> Eighteen deterministic checks ran: schema, price evidence, route arithmetic,
> buyer borne exclusion, coordinate provenance, ranking consistency, artifact ID
> recomputation. All eighteen passed. Evidence level: medium, because the
> coordinates are town centroids and the distance is Haversine, not road
> distance.

**Do:** click **Copy JSON** next to the Verified badge.

**Say:**

> Copy JSON copies the exact verified artifact object, through one serializer.
> It does not rebuild the artifact from the model's prose, and it does not
> recompute a single paisa.

**Point at:** the small "Copied" status.

---

## 2:05 — 2:35 · Provenance, in one screen

**Do:** open `https://mandipilot-v2.vercel.app/sources`

**Say:**

> Provenance is a product surface, not a paragraph in the README.
>
> The snapshot is 17,357 observations across 1,851 markets and 854 commodities,
> captured from the Ministry of Agriculture's Agmarknet daily mandi dataset. The
> snapshot hash is verified when the repository loads. It is a captured snapshot,
> not a live feed, and the product says so.
>
> Coordinates cover 173 markets, from OpenStreetMap, with the licence recorded.
> 1,678 markets remain unresolved, and the system refuses to guess them.
>
> Twelve versioned assumptions, each with payer, scope and evidence kind.

---

## 2:35 — 3:00 · Close

**Say:**

> MandiPilot does not show the highest mandi price. It determines where a farmer
> achieves the best seller net realization after the costs that apply, using
> official market data, deterministic economics, explicit provenance,
> verification, and an agent that explains the result without ever becoming the
> source of truth.
>
> Live at mandipilot-v2.vercel.app. Source on GitHub. Thank you.

**Show:** home page or the decision artifact page. Stop talking.

---

## If the agent is slow or unavailable

Do not improvise numbers and do not wait silently past 2:15.

1. Say: "The agent is a network call. The economics are not."
2. Go straight to `/markets`, run the same comparison manually.
3. Everything after 1:15 in this script is unchanged, because the comparison,
   the Decision Artifact, the verification and Copy JSON are all deterministic
   and do not depend on the model.

## If Copy JSON is blocked by the browser

Say: "Clipboard permission is a browser control." Then open the artifact ID on
the decision page and continue. Do not claim the copy succeeded.
