import assert from "node:assert/strict";
import { mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { analyzeRows, ingestRecords } from "../src/core.js";
import { openWarehouse } from "../warehouse.mjs";

const before = "2026-12-01";
const after = "2026-12-08";
const brand = "Northstar Trail";
const query = { brand, baseline: before, candidate: after };
const capture = (snapshot, model, prompt, present) => ({
  brand, snapshot, model, market: "DE", prompt, replicate: "1",
  status: present === null ? "failed" : "success",
  present, citedDomains: present ? ["example.org"] : [],
});

test("SQL temporal mart separates missing and failed pairs and exposes a mix reversal", () => {
  const warehouse = openWarehouse();
  try {
    const observations = ingestRecords([
      capture(before, "summarizer", "a", true), capture(before, "summarizer", "b", true),
      capture(before, "summarizer", "c", true), capture(before, "research", "a", false),
      capture(before, "research", "b", null),
      capture(after, "summarizer", "a", true), capture(after, "research", "a", true),
      capture(after, "research", "b", false), capture(after, "research", "c", false),
      capture(after, "research", "d", false), capture(after, "research", "e", false),
    ]);
    assert.equal(observations.counts.quarantined, 0);
    warehouse.ingest(observations.rows);
    const report = warehouse.compare(query);
    assert.equal(report.overall.observed_keys, 8);
    assert.equal(report.overall.baseline_failed, 1);
    assert.equal(report.overall.candidate_missing, 2);
    assert.equal(report.overall.matched_success, 2);
    assert.equal(report.overall.paired_delta, 0.5);
    assert.equal(report.overall.pair_coverage, 0.25);
    assert.ok(report.overall.pooled_delta < 0);
    assert.equal(report.reversal, true);
    assert.deepEqual(report.segments.map(({ model }) => model), ["research", "summarizer"]);
    assert.deepEqual(report.pairedCitations.map(({ domain, baseline_citations, candidate_citations, delta }) =>
      [domain, baseline_citations, candidate_citations, delta]), [["example.org", 1, 2, 1]]);

    const browser = analyzeRows(observations.rows, { mode: "period", brand, before, after });
    assert.equal(report.overall.observed_keys, browser.paired.observed);
    assert.equal(report.overall.matched_success, browser.paired.complete);
    assert.equal(report.overall.paired_delta, browser.paired.delta);
    assert.equal(report.overall.pooled_delta, browser.pooledDelta);
    assert.equal(report.reversal, browser.sampleMixReversal);
  } finally {
    warehouse.close();
  }
});

test("persisted captures replay without duplication and conflicting batches roll back", () => {
  const dir = mkdtempSync(join(tmpdir(), "visibility-warehouse-"));
  const path = join(dir, "captures.sqlite");
  const first = capture(before, "research", "a", true);
  let warehouse = openWarehouse(path);
  try {
    assert.deepEqual(warehouse.ingest([first]), { imported: 1, replayed: 0 });
    warehouse.close();
    warehouse = openWarehouse(path);
    const reordered = { ...first, citedDomains: ["example.org", "example.org"] };
    assert.deepEqual(warehouse.ingest([reordered]), { imported: 0, replayed: 1 });
    const newCapture = capture(after, "research", "a", true);
    assert.throws(() => warehouse.ingest([newCapture, { ...first, present: false }]), /Conflicting capture/);
    assert.equal(warehouse.compare(query).overall.candidate_success, 0);
    assert.deepEqual(warehouse.ingest([newCapture]), { imported: 1, replayed: 0 });
    assert.equal(warehouse.compare(query).overall.matched_success, 1);
  } finally {
    warehouse.close();
    rmSync(path, { force: true });
    rmdirSync(dir);
  }
});
