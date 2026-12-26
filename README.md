# Visibility Drift Lab

[Open the interactive demo](https://abdulahadalikhan12.github.io/visibility-drift-lab/)

Visibility Drift Lab is a small analytics engineering work sample for AI search visibility captures. It makes the denominator and cohort behind a comparison inspectable: compare pooled visibility first, then compare only matched prompt, model, market and replicate identities.

The target role context is Peec AI's [Analytics Engineer Intern posting](https://jobs.ashbyhq.com/peec/69de4fe6-b416-4a78-9310-252d1adbe141), which describes an AI-first governed analytics platform, reliable marts, dashboards and SQL/dbt work across business data. Peec's [product documentation](https://docs.peec.ai/intro-to-peec-ai) describes visibility as how often a brand appears in AI responses, alongside source citations and position/sentiment metrics. The lab intentionally covers only observed presence and cited domains.

Market context: German AI search visibility company [scaile](https://scaile.tech/) recently announced an investment with PREMIUM Group, part of Axel Springer; see [the announcement](https://www.axelspringer.com/en/press-release/visibility-in-the-age-of-ai-premium-group-invests-in-geo-startup-scaile). This project is independent and uses no company or customer captures. It is an analytics work sample, not a statement about hiring eligibility.

## Run locally

Requires Node.js with ES modules and built-in `node:test` support. No package installation or third-party runtime dependency is needed.

```sh
node server.mjs
```

Open `http://127.0.0.1:4173`. The browser app serves the bundled fixture from this project. Imports and exports stay in the browser; there are no model calls, data collection calls, or external font requests. For GitHub Pages, publish this directory as the site root; the app uses relative asset URLs.

Run the built-in tests and regenerate the deterministic fixture with:

```sh
node --test
node fixtures/generate-sample.mjs
```

Run the CLI with its synthetic fixture:

```sh
node cli.js
node cli.js --mode period --brand Northstar --before 2026-02-01 --after 2026-03-01
node cli.js --mode brands --brand-a Northstar --brand-b Rival --snapshot 2026-03-01
node cli.js fixtures/sample.jsonl --json
```

Pass one `.json` or `.jsonl` path as the first CLI argument to analyze a local file. Use `node cli.js --help` for all options. The CLI prints a readable summary or, with `--json`, the full report including quarantined rows.

The [SQLite warehouse](./WAREHOUSE.md) persists captures and calculates temporal comparisons and paired citation changes in SQL. The tests check its results against the browser engine.

## Worked example: a mix reversal

The default fixture is labeled synthetic and contains 160 deterministic records across two brands, two snapshots, two markets and two invented models. It includes one deliberately failed capture.

For Northstar, the pooled snapshot rate moves from 10/40 = **25.0%** to 24/39 = **61.5%**, or **+36.5 percentage points**. But only 15 of 64 observed capture identities have successful rows at both snapshots. Their mean paired change is **−13.3 points**. The high-visibility DE/model segment stays at 75%; the lower-visibility US segment shrinks from 16 to four records and falls from 12.5% to 0%. The population mix changes enough to flip the pooled direction.

That reversal is a fixture designed to make the failure mode visible. It is not evidence about Peec AI, scaile, any search product or any real brand. The coverage ledger shows the side denominators, complete pairs and excluded identity counts by market and model. The source panel reports hostnames supplied by successful fixture rows.

## Data contract

One record is one brand observed for one model / market / prompt / snapshot / replicate combination. Every required field is explicit:

```json
{
  "brand": "Northstar",
  "market": "DE",
  "model": "Model A",
  "prompt": "Which workflow tool fits a small German team?",
  "snapshot": "2026-02-01",
  "replicate": "run-01",
  "status": "success",
  "present": true,
  "citedDomains": ["northstar.example", "press.example"]
}
```

`status` is `success` or `failed`. Successful rows need boolean `present`; failed rows use `present: null` and are excluded from visibility denominators. `citedDomains` is a list of bare hostnames. `snapshot` is an ISO calendar date. A duplicate identity includes brand plus market, model, prompt, snapshot and replicate; if any identity is duplicated, every conflicting record is quarantined.

The portable [JSON Schema](./schema.json) describes one record. JSON imports may be a root array or an object with a `rows` array. JSONL imports have one record per non-empty line. Missing fields, invalid dates/status/presence/domains, unknown fields, malformed JSON and duplicate keys appear in quarantine with their source line when available. A file import replaces the active dataset so identities from separate files are not silently combined.

## Comparison definitions

- **Pooled visibility** is `present: true / successful captures` for each selected side. Failed captures are counted but never treated as visibility misses. Each side can have a different segment mix or denominator.
- **Across snapshots** keeps brand, market, model, prompt and replicate identity fixed; snapshot changes between sides.
- **Between brands** keeps snapshot, market, model, prompt and replicate identity fixed; brand changes between sides.
- **Paired change** is the arithmetic mean of after-minus-before binary presence among complete successful pairs. The report exposes the count of identities observed on either side and the count that could not be paired. Records absent at both selected sides are unknowable and are not imputed.
- **Segment coverage** groups by market and model and reports each side's successful/present counts, complete pairs and excluded union identities.
- **Cited domains** are summarized from successful rows only. This panel counts rows containing a domain, not citations, source authority or causal influence.

## Sample-size and uncertainty limits

The precision guide is 97 successful observations per side for a worst-case ±10 percentage-point margin at 95% confidence, using the normal approximation at p = 0.5. It assumes independent Bernoulli captures. A separate illustrative power plan is 94 per side for 80% power to detect a 20-point difference from a 50% baseline in a two-sided independent-proportions test at alpha 0.05, using a normal approximation without continuity correction. That scenario does not power the paired estimate. Repeated prompts or models may cluster, so both planning guides can be optimistic. The tool calculates no confidence interval, p-value or significance claim. Under 30 complete pairs, it labels the paired direction descriptive. A larger dataset alone does not remove prompt, model or market dependence.

This tool does not scrape platforms, call models/APIs, infer absent rows, score sentiment or establish causality. It does not correct for changing answer engines, prompt drift, capture conditions or selective data collection. Use the metrics as an audit trail for the supplied observations, not as a product-performance promise.

## Engine API

The browser and CLI share `src/core.js`:

```js
import { analyzeRows, ingestRecords, parseJSON, parseJSONL, MIN_STABLE_N } from "./src/core.js";

const ingest = parseJSONL(jsonlText, "captures.jsonl");
const report = analyzeRows(ingest.rows, {
  mode: "period",
  brand: "Northstar",
  before: "2026-02-01",
  after: "2026-03-01"
});
```

`ingestRecords(records, { source, rowNumbers })` accepts parsed rows. All ingestion helpers return `{ rows, quarantine, counts }`. `analyzeRows(rows, options)` returns selected-side pooled summaries, paired outcomes, segment coverage, excluded identities, reversal diagnostics, warnings and the sample precision assumptions. Pass `{ mode: "brands", brandA, brandB, snapshot }` for a same-snapshot brand comparison.
