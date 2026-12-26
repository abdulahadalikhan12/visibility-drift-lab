import test from "node:test";
import assert from "node:assert/strict";
import { analyzeRows, ingestRecords, MIN_STABLE_N, POWERED_N, parseJSON, parseJSONL } from "../src/core.js";

const row = (overrides = {}) => ({ brand: "A", market: "DE", model: "M1", prompt: "p1", snapshot: "2026-01-01", replicate: "r1", status: "success", present: true, citedDomains: ["example.org"], ...overrides });

test("ingestion accepts canonical records and quarantines missing or malformed fields", () => {
  const result = ingestRecords([row(), { ...row(), market: "" }, { ...row(), snapshot: "2026-02-30" }, { ...row(), status: "ok" }]);
  assert.equal(result.counts.accepted, 1);
  assert.equal(result.counts.quarantined, 3);
  assert.deepEqual(result.quarantine.map(item => item.issues[0].code), ["invalid_text", "invalid_snapshot", "invalid_status"]);
});

test("all members of an exact duplicate identity are quarantined", () => {
  const result = ingestRecords([row(), row()]);
  assert.equal(result.rows.length, 0);
  assert.equal(result.counts.duplicateKeys, 1);
  assert.equal(result.quarantine.length, 2);
  assert.ok(result.quarantine.every(item => item.issues[0].code === "duplicate_key"));
});

test("failed captures require null presence and are not counted as visibility misses", () => {
  const result = ingestRecords([row({ status: "failed", present: null })]);
  assert.equal(result.rows.length, 1);
  const wrong = ingestRecords([row({ status: "failed", present: false })]);
  assert.equal(wrong.quarantine[0].issues[0].code, "failed_presence");
});

test("JSONL parse errors retain their physical line and valid rows remain inspectable", () => {
  const result = parseJSONL(`${JSON.stringify(row())}\n{bad json}\n${JSON.stringify(row({ replicate: "r2" }))}\n`);
  assert.equal(result.rows.length, 2);
  assert.equal(result.quarantine.length, 1);
  assert.equal(result.quarantine[0].line, 2);
  assert.equal(result.counts.received, 3);
});

test("JSON accepts either a root array or a rows envelope", () => {
  assert.equal(parseJSON(JSON.stringify([row()])).rows.length, 1);
  assert.equal(parseJSON(JSON.stringify({ rows: [row()] })).rows.length, 1);
});

test("period comparison pairs by prompt/model/market/replicate and exposes incomplete rows", () => {
  const data = [
    row({ snapshot: "2026-01-01", replicate: "r1", present: true }),
    row({ snapshot: "2026-02-01", replicate: "r1", present: false }),
    row({ snapshot: "2026-01-01", replicate: "r2", present: true }),
    row({ snapshot: "2026-02-01", replicate: "r3", present: true }),
    row({ snapshot: "2026-01-01", replicate: "r4", status: "failed", present: null })
  ];
  const report = analyzeRows(data, { mode: "period", brand: "A", before: "2026-01-01", after: "2026-02-01" });
  assert.equal(report.paired.complete, 1);
  assert.equal(report.paired.observed, 4);
  assert.equal(report.paired.excluded, 3);
  assert.equal(report.paired.delta, -1);
  assert.equal(report.sides[0].visibility, 1);
  assert.equal(report.sides[1].visibility, 0.5);
  assert.equal(report.segments[0].paired, 1);
});

test("segment exclusions use the union of identities when the two sides are disjoint", () => {
  const data = [
    row({ snapshot: "2026-01-01", replicate: "left-only" }),
    row({ snapshot: "2026-02-01", replicate: "right-only" })
  ];
  const report = analyzeRows(data, { mode: "period", brand: "A", before: "2026-01-01", after: "2026-02-01" });
  assert.equal(report.paired.observed, 2);
  assert.equal(report.paired.complete, 0);
  assert.equal(report.segments[0].excluded, 2);
});

test("brand mode pairs on the same snapshot and retains cited-domain coverage", () => {
  const data = [row({ brand: "A", present: true }), row({ brand: "B", present: false, citedDomains: ["news.example"] })];
  const report = analyzeRows(data, { mode: "brands", brandA: "A", brandB: "B", snapshot: "2026-01-01" });
  assert.equal(report.paired.complete, 1);
  assert.equal(report.pooledDelta, -1);
  assert.equal(report.sides[0].topDomains[0].domain, "example.org");
});

test("bundled fixture demonstrates a pooled versus paired sample-mix reversal", async () => {
  const { readFile } = await import("node:fs/promises");
  const fixture = new URL("../fixtures/sample.jsonl", import.meta.url);
  const parsed = parseJSONL(await readFile(fixture, "utf8"), "sample.jsonl");
  assert.equal(parsed.quarantine.length, 0);
  const report = analyzeRows(parsed.rows, { mode: "period", brand: "Northstar", before: "2026-02-01", after: "2026-03-01" });
  assert.ok(report.pooledDelta > 0);
  assert.ok(report.paired.delta < 0);
  assert.equal(report.paired.complete, 15);
  assert.ok(Math.abs(report.paired.delta - (-2 / 15)) < 1e-12);
  assert.equal(report.sampleMixReversal, true);
  assert.ok(report.paired.excluded > 0);
  assert.equal(MIN_STABLE_N, 97);
  assert.equal(POWERED_N, 94);
  assert.equal(report.powerGuide.power, 0.8);
});
