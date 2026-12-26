#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, dirname } from "node:path";
import { analyzeRows, parseJSON, parseJSONL } from "./src/core.js";

const here = dirname(fileURLToPath(import.meta.url));
const HELP = `Visibility Drift Lab — local capture comparison

Usage:
  node cli.js [file.json|file.jsonl] [options]

Options:
  --mode period|brands       Compare one brand across two snapshots (default: period)
  --brand NAME               Brand for period mode
  --before YYYY-MM-DD        Earlier snapshot
  --after YYYY-MM-DD         Later snapshot
  --brand-a NAME             First brand in brands mode
  --brand-b NAME             Second brand in brands mode
  --snapshot YYYY-MM-DD      Snapshot for brands mode
  --json                     Write the complete report as JSON
  --help                     Show this help

Without a file, the bundled synthetic fixture is used. No network calls are made.`;

function parseArgs(argv) {
  const options = { mode: "period", json: false, file: null };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--help" || token === "-h") options.help = true;
    else if (token === "--json") options.json = true;
    else if (["--mode", "--brand", "--before", "--after", "--brand-a", "--brand-b", "--snapshot"].includes(token)) {
      const value = argv[++i];
      if (!value || value.startsWith("--")) throw new Error(`Missing value after ${token}`);
      const key = { "--brand-a": "brandA", "--brand-b": "brandB" }[token] ?? token.slice(2);
      options[key] = value;
    } else if (token.startsWith("-")) throw new Error(`Unknown option: ${token}`);
    else if (options.file) throw new Error("Provide one input file at a time.");
    else options.file = token;
  }
  if (options.mode !== "period" && options.mode !== "brands") throw new Error("--mode must be period or brands.");
  return options;
}

function percent(value) { return value === null ? "—" : `${(value * 100).toFixed(1)}%`; }
function signed(value) { return value === null ? "—" : `${value > 0 ? "+" : ""}${(value * 100).toFixed(1)} pp`; }

try {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) { process.stdout.write(`${HELP}\n`); process.exit(0); }
  const file = resolve(options.file ?? resolve(here, "fixtures/sample.jsonl"));
  const text = await readFile(file, "utf8");
  const ingest = file.toLowerCase().endsWith(".jsonl") ? parseJSONL(text, file) : parseJSON(text, file);
  if (!ingest.rows.length) throw new Error("No valid rows were accepted. See quarantined input below.");

  let analysisOptions;
  if (options.mode === "brands") {
    const snapshots = [...new Set(ingest.rows.map(row => row.snapshot))].sort();
    const brands = [...new Set(ingest.rows.map(row => row.brand))].sort();
    analysisOptions = { mode: "brands", brandA: options.brandA ?? brands[0], brandB: options.brandB ?? brands[1], snapshot: options.snapshot ?? snapshots.at(-1) };
  } else {
    const brands = [...new Set(ingest.rows.map(row => row.brand))].sort();
    const snapshots = [...new Set(ingest.rows.map(row => row.snapshot))].sort();
    analysisOptions = { mode: "period", brand: options.brand ?? brands[0], before: options.before ?? snapshots[0], after: options.after ?? snapshots.at(-1) };
  }
  const report = analyzeRows(ingest.rows, analysisOptions);
  const result = { source: file, ingest: ingest.counts, quarantine: ingest.quarantine, report };
  if (options.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else {
    process.stdout.write(`Visibility Drift Lab\n${file}\n\n`);
    process.stdout.write(`Pooled visibility\n  ${report.sides[0].label}: ${percent(report.sides[0].visibility)} (${report.sides[0].present}/${report.sides[0].successful} successful)\n`);
    process.stdout.write(`  ${report.sides[1].label}: ${percent(report.sides[1].visibility)} (${report.sides[1].present}/${report.sides[1].successful} successful)\n`);
    process.stdout.write(`  pooled shift: ${signed(report.pooledDelta)}\n`);
    process.stdout.write(`Paired complete cases: ${report.paired.complete}/${report.paired.observed}; paired shift: ${signed(report.paired.delta)}\n`);
    if (report.sampleMixReversal) process.stdout.write("Sample-mix reversal detected: pooled and paired directions differ. Inspect segment coverage.\n");
    process.stdout.write(`\nSegment coverage\n`);
    for (const segment of report.segments) process.stdout.write(`  ${segment.market} · ${segment.model}: ${segment.paired} pairs; ${percent(segment.left.visibility)} → ${percent(segment.right.visibility)}\n`);
    if (report.warnings.length) process.stdout.write(`\nWarnings\n${report.warnings.map(warning => `  • ${warning}`).join("\n")}\n`);
    process.stdout.write(`\nIngest: ${ingest.counts.accepted} accepted, ${ingest.counts.quarantined} quarantined.\n`);
    if (ingest.quarantine.length) for (const item of ingest.quarantine) process.stdout.write(`  ${item.source}:${item.line ?? "?"}: ${item.issues.map(entry => entry.message).join("; ")}\n`);
    process.stdout.write("\nInterpretation is descriptive. No causal, significance or product-performance claim is made.\n");
  }
} catch (error) {
  process.stderr.write(`${error.message}\n\n${HELP}\n`);
  process.exitCode = 2;
}
