---
name: research-hygiene
description: Rules for unbiased external research and against search smuggling. Use whenever searching official docs, engineering/tech blogs, postmortems, technical papers, release notes, news, or datasets so expected answers never enter queries and sources are judged by concrete evidence.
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

- **Use the full spectrum of real-world sources — judged by evidence, not academic pedigree.**
  Pull from official docs, changelogs/release notes, RFCs, company & practitioner engineering
  blogs, production postmortems, technical papers/whitepapers, benchmarks, datasets/surveys,
  and current tech news. In fast-moving engineering, practitioner blogs, postmortems, and release
  notes often beat academic papers by years — weigh every source by concrete mechanisms,
  reproducible numbers, and disclosed methodology rather than venue prestige.
- **Keep your guess out of the query.** Search for the topic, population, and source types:
  engineering postmortems, architecture write-ups, release notes, benchmark methodologies,
  surveys, fee schedules, or listings. Never search for a value, range, or verdict you expect:
  no dollar amounts, percentages, "costs $X", "why X is better than Y", or "X is deprecated".
- **Sample before you conclude.** Don't state or commit to an estimate or winner until the
  evidence is in. If you have a prior, say it's a prior and keep it out of the searches.
- **Prefer distributions and primary write-ups to second-hand hot takes.** One source with
  reproducible benchmarks, production failure details, or percentiles beats ten SEO summaries
  repeating one number. Note how you sampled and which segments or workloads it misses.
- **Look for evidence that could prove you wrong.** Search both failure cases and success cases
  with neutral wording so you surface production caveats alongside wins. Watch follow-up queries
  too: drifting toward an early number or narrative is the same bias.
- **Show your search log.** When an answer depends on research, list every query verbatim,
  plus the sources consulted and any blind spots or selection bias that remain.
- **Say so when the evidence runs out.** If gathered sources don't settle the question, report
  what they do support and what remains unverified. Don't let a guess fill the gap.

**Check before every search:** does this query contain a value or conclusion I expect? If yes,
rewrite it to name the subject and evidence type.

| Smuggled | Neutral |
|---|---|
| `Seattle therapist $250 per session` | `Seattle therapist session fees survey`, `King County psychotherapy fee schedule` |
| `library X is faster than Y benchmark` | `library X vs Y benchmark methodology`, `library X production postmortem` |
| `why framework X is dying 2026` | `framework X release notes migration experience 2026` |
