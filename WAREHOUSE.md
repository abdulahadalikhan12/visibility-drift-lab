# SQLite visibility mart

The browser and Node CLI provide interactive views and analysis. This companion command builds the same time comparison in SQL. It stores capture facts and unique citation domains separately and joins snapshots across the same prompt, model, market, and replicate.

```sh
node warehouse.mjs fixtures/sample.jsonl --brand Northstar --baseline 2026-02-01 --candidate 2026-03-01
node warehouse.mjs fixtures/sample.jsonl --brand Northstar --baseline 2026-02-01 --candidate 2026-03-01 --database visibility.sqlite
```

Use Node.js 24 or newer. The first command runs in memory. The second persists observations and accepts a later capture file without overwriting an existing key. Replaying identical records leaves the warehouse unchanged. If an existing identity comes back with different content, the import rolls back. Input validation and quarantine use the same schema as the browser.

The report includes successful counts, failed and missing counts, the intersection of successful observations, pooled and matched changes, and the fraction of observed keys that are matched. It also counts domain citations gained or lost across that same matched subset. An observed key appears on at least one side. The report can't count scheduled captures absent on both sides without a separate sampling manifest.

Read [the SQL mart](sql/temporal-report.sql) for the joins and aggregates. [The parity test](test/warehouse.test.mjs) checks the SQL result against the browser engine on the same data.
