import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const schema = readFileSync(new URL("./sql/schema.sql", import.meta.url), "utf8");
const reportSql = readFileSync(new URL("./sql/temporal-report.sql", import.meta.url), "utf8");
const citationsSql = readFileSync(new URL("./sql/paired-citations.sql", import.meta.url), "utf8");
const keyPredicate = "brand = ? AND snapshot = ? AND model = ? AND market = ? AND prompt = ? AND replicate = ?";
const usage = "node warehouse.mjs <captures.json|captures.jsonl> --brand NAME --baseline YYYY-MM-DD --candidate YYYY-MM-DD [--database observations.sqlite]";

function canonicalKey(row) {
  return [row.brand, row.snapshot, row.model, row.market, row.prompt, String(row.replicate)];
}

function isoDate(value) {
  if (!/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function validateComparison({ brand, baseline, candidate }) {
  if (!brand?.trim() || !isoDate(baseline) || !isoDate(candidate) || baseline >= candidate) {
    throw new Error("Provide a brand and two ordered ISO snapshot dates.");
  }
}

export function openWarehouse(path = ":memory:") {
  const database = new DatabaseSync(path);
  try {
    database.exec(schema);
  } catch (error) {
    database.close();
    throw error;
  }
  const appendObservation = database.prepare(`
    INSERT INTO observation (brand, snapshot, model, market, prompt, replicate, status, present)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (brand, snapshot, model, market, prompt, replicate) DO NOTHING
  `);
  const appendCitation = database.prepare(`
    INSERT INTO citation (brand, snapshot, model, market, prompt, replicate, domain)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const existingObservation = database.prepare("SELECT status, present FROM observation WHERE " + keyPredicate);
  const existingCitations = database.prepare("SELECT domain FROM citation WHERE " + keyPredicate + " ORDER BY domain");
  const temporal = database.prepare(reportSql);
  const citations = database.prepare(citationsSql);

  return {
    ingest(validatedRows) {
      let imported = 0;
      let replayed = 0;
      database.exec("BEGIN IMMEDIATE");
      try {
        for (const row of validatedRows) {
          const key = canonicalKey(row);
          const presence = row.present === null ? null : Number(row.present);
          const domains = [...new Set(row.citedDomains)].sort();
          if (appendObservation.run(...key, row.status, presence).changes === 1) {
            for (const domain of domains) appendCitation.run(...key, domain);
            imported++;
            continue;
          }

          const previous = existingObservation.get(...key);
          const previousDomains = existingCitations.all(...key).map(({ domain }) => domain);
          if (previous.status !== row.status || previous.present !== presence
              || JSON.stringify(previousDomains) !== JSON.stringify(domains)) {
            throw new Error("Conflicting capture for " + JSON.stringify(key) + ". Use a new capture key or a clean warehouse.");
          }
          replayed++;
        }
        database.exec("COMMIT");
        return { imported, replayed };
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
    compare({ brand, baseline, candidate }) {
      validateComparison({ brand, baseline, candidate });
      const params = { brand, baseline, candidate };
      database.exec("BEGIN");
      try {
        const rows = temporal.all(params);
        const overall = rows.find(({ scope }) => scope === "overall") ?? null;
        const reversal = overall?.pooled_delta != null && overall.paired_delta != null
          && overall.pooled_delta * overall.paired_delta < 0;
        const pairedCitations = citations.all(params);
        database.exec("COMMIT");
        return {
          ...params, overall, segments: rows.filter(({ scope }) => scope === "segment"),
          reversal, pairedCitations,
        };
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
    close() {
      database.close();
    },
  };
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      brand: { type: "string" },
      baseline: { type: "string" },
      candidate: { type: "string" },
      database: { type: "string", default: ":memory:" },
      help: { type: "boolean" },
    },
    allowPositionals: true,
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (positionals.length !== 1) throw new Error("Provide one capture file.");
  validateComparison(values);

  const { parseJSON, parseJSONL } = await import("./src/core.js");
  const [input] = positionals;
  const source = readFileSync(input, "utf8").replace(/^\uFEFF/, "");
  const parser = input.toLowerCase().endsWith(".jsonl") ? parseJSONL : parseJSON;
  const parsed = parser(source, input);
  const warehouse = openWarehouse(values.database);
  try {
    const ingestion = warehouse.ingest(parsed.rows);
    const report = warehouse.compare(values);
    console.log(JSON.stringify({
      ingestion: { ...ingestion, counts: parsed.counts },
      quarantine: parsed.quarantine,
      ...report,
    }, null, 2));
  } finally {
    warehouse.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    console.error(error.message + "\n" + usage);
    process.exitCode = 2;
  }
}
