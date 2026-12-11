---
name: research-hygiene
description: Rules against search smuggling. Use whenever you search the web, docs, or any corpus to estimate, compute, or benchmark a value (rates, prices, salaries, percentiles, adoption, counts) or to settle a factual question, so your expected answer never enters the queries.
---

Source: Dan Shapiro, [Search Smuggling](https://www.danshapiro.com/blog/2026/12/search-smuggling/)
(2026-12-08). Across 11 models, more than half of the research runs put a guessed answer into the
search box ("Seattle therapist $250 per session"). The search engine then returned only pages
that agreed with the guess. The cited sources were real, but the sample was rigged, and the
estimates came out well below the true figure. More thinking made it worse: higher-effort runs
searched more, so more of them picked up at least one smuggled query.

**Why it matters.** A search engine filters for whatever the query contains. A query that
carries a value or a conclusion returns only matching evidence, so it can't tell you whether
the value is low, typical, or high. Checking citations won't catch this; only the queries
show it.

**Rules**

- **Keep your guess out of the query.** Search for the population and its sources: surveys,
  fee schedules, rate cards, official or claims datasets, directories, listings. Never search
  for a value, range, or verdict you expect: no dollar amounts, percentages, "costs $X", "is X
  faster than Y", or "X is deprecated".
- **Sample before you conclude.** Don't state or commit to an estimate until the data is in.
  If you have a prior, say it's a prior and keep it out of the searches.
- **Prefer distributions to anecdotes.** One source that publishes percentiles or a full
  listing beats many pages that each quote one number. When you build a sample yourself, say
  how you picked it and which segments it misses (for example, cash-only or enterprise tiers).
- **Look for evidence that could prove you wrong.** Search the high end and the low end, and
  look for sources that would contradict an early lead, with neutral wording. Watch your
  follow-up queries too: drift toward a number you have already seen is the same bias.
- **Show your search log.** When an answer depends on research, list every query verbatim,
  plus the sample size, the sources, and the selection bias that remains. A reader should be
  able to check the queries as well as the links.
- **Say so when the data runs out.** If the gathered data can't support the requested
  statistic, report the range it does support and what is missing. Don't let a guess fill the
  gap.

**Check before every search:** does this query contain a value or conclusion I expect? If yes,
rewrite it to name the population or data source.

| Smuggled | Neutral |
|---|---|
| `Seattle therapist $250 per session` | `Seattle therapist session fees survey`, `King County psychotherapy fee schedule` |
| `senior Android engineer salary 200k Bangalore` | `Bangalore Android engineer salary distribution by level` |
| `library X is faster than Y benchmark` | `library X vs Y benchmark methodology` |
