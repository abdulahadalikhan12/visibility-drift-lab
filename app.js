import { analyzeRows, parseJSON, parseJSONL } from "./src/core.js";

const state = { rows: [], quarantine: [], counts: { received: 0, accepted: 0, quarantined: 0, duplicateKeys: 0 }, source: "" };
const $ = (selector) => document.querySelector(selector);
const els = {
  file: $("#file-input"), fixture: $("#fixture-button"), exportRows: $("#export-rows"), exportReport: $("#export-report"),
  datasetName: $("#dataset-name"), datasetCount: $("#dataset-count"), status: $("#live-status"),
  periodControls: $("#period-controls"), brandControls: $("#brand-controls"),
  controlFootnote: $("#control-footnote"),
  brand: $("#brand-select"), before: $("#before-select"), after: $("#after-select"), brandA: $("#brand-a-select"), brandB: $("#brand-b-select"), snapshot: $("#snapshot-select"),
  reversal: $("#reversal-callout"), reversalCopy: $("#reversal-copy"), warningList: $("#warning-list"), pooledRates: $("#pooled-rates"), pooledDelta: $("#pooled-delta"), pairedPlot: $("#paired-plot"), pairedDelta: $("#paired-delta"), pairedCount: $("#paired-count"), pairOutcomes: $("#pair-outcomes"),
  sideA: $("#side-a-heading"), sideB: $("#side-b-heading"), coverage: $("#coverage-body"), coverageEmpty: $("#coverage-empty"), sources: $("#source-columns"),
  qualityCount: $("#quality-count"), qualitySummary: $("#quality-summary"), quarantineDetails: $("#quarantine-details"), quarantine: $("#quarantine-body")
};

let mode = "period";

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}
function pct(value) { return value === null ? "—" : `${(value * 100).toFixed(1)}%`; }
function pp(value) { return value === null ? "—" : `${value > 0 ? "+" : ""}${(value * 100).toFixed(1)} pp`; }
function setStatus(message) { els.status.textContent = message; }
function download(name, contents, type) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([contents], { type }));
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
function selectedMode() { return document.querySelector('input[name="mode"]:checked')?.value ?? "period"; }

function setOptions(select, values, selected) {
  const current = selected ?? select.value;
  select.replaceChildren(...values.map(value => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = value;
    return option;
  }));
  if (values.includes(current)) select.value = current;
  else if (values.length) select.value = values[0];
}

function syncSelectors(preferred = {}) {
  const brands = [...new Set(state.rows.map(row => row.brand))].sort();
  const snapshots = [...new Set(state.rows.map(row => row.snapshot))].sort();
  const choose = (select, requested, values, fallback) => {
    const value = requested && values.includes(requested) ? requested : (values.includes(select.value) ? select.value : fallback);
    setOptions(select, values, value);
  };
  choose(els.brand, preferred.brand, brands, brands[0]);
  choose(els.brandA, preferred.brandA, brands, brands[0]);
  choose(els.brandB, preferred.brandB, brands, brands[1] ?? brands[0]);
  choose(els.before, preferred.before, snapshots, snapshots[0]);
  choose(els.after, preferred.after, snapshots, snapshots.at(-1));
  choose(els.snapshot, preferred.snapshot, snapshots, snapshots.at(-1));
}

function setDataset(result, name, announce = true) {
  state.rows = result.rows;
  state.quarantine = result.quarantine;
  state.counts = result.counts;
  state.source = name;
  els.datasetName.textContent = name;
  els.datasetCount.textContent = `${result.counts.accepted} valid · ${result.counts.quarantined} quarantined · ${result.counts.received} rows read`;
  syncSelectors();
  render();
  if (announce) setStatus(`Loaded ${result.counts.accepted} valid rows from ${name}; ${result.counts.quarantined} quarantined.`);
}

async function loadFixture(announce = false) {
  setStatus("Loading the bundled synthetic fixture…");
  try {
    const response = await fetch("./fixtures/sample.jsonl", { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const result = parseJSONL(await response.text(), "sample.jsonl");
    setDataset(result, "Synthetic reversal fixture", announce);
    if (!announce) setStatus("Synthetic fixture loaded. Choose two snapshots or compare brands.");
  } catch (error) {
    els.datasetName.textContent = "Fixture could not be loaded";
    setStatus(`Could not load the sample fixture: ${error.message}. Start the local server or import a file.`);
  }
}

function currentOptions() {
  if (mode === "brands") return { mode, brandA: els.brandA.value, brandB: els.brandB.value, snapshot: els.snapshot.value };
  return { mode, brand: els.brand.value, before: els.before.value, after: els.after.value };
}

function rateMarkup(side) {
  const width = side.visibility === null ? 0 : Math.min(100, Math.max(0, side.visibility * 100));
  return `<div class="rate-row"><span class="rate-label" title="${escapeHTML(side.label)}">${escapeHTML(side.label)}</span><div class="rate-track" role="img" aria-label="${escapeHTML(side.label)} visibility ${pct(side.visibility)}"><div class="rate-fill" style="width:${width}%"></div></div><span class="rate-value">${pct(side.visibility)}</span><span class="rate-count">${side.present} present / ${side.successful} successful · ${side.failed} failed</span></div>`;
}

function renderPairPlot(delta) {
  const clamped = delta === null ? 0 : Math.max(-1, Math.min(1, delta));
  const x = 50 + clamped * 50;
  const left = Math.min(50, x);
  const width = Math.abs(x - 50);
  const negative = delta !== null && delta < 0;
  els.pairedPlot.innerHTML = `<div class="paired-axis"></div><div class="paired-zero"></div>${delta === null ? "" : `<div class="paired-span${negative ? " negative" : ""}" style="left:${left}%;width:${width}%"></div><div class="paired-point${negative ? " negative" : ""}" style="left:${x}%"></div>`}<div class="paired-ticks"><span>−100 pp</span><span>0</span><span>+100 pp</span></div>`;
}

function renderSegments(report) {
  els.sideA.textContent = report.sides[0].label;
  els.sideB.textContent = report.sides[1].label;
  els.coverage.replaceChildren();
  els.coverageEmpty.hidden = report.segments.length > 0;
  for (const segment of report.segments) {
    const row = document.createElement("tr");
    row.innerHTML = `<td class="market-cell">${escapeHTML(segment.market)}</td><td class="model-cell">${escapeHTML(segment.model)}</td><td><span class="coverage-rate">${pct(segment.left.visibility)}</span><span class="coverage-count">${segment.left.present}/${segment.left.successful} ok · ${segment.left.failed} failed</span></td><td><span class="coverage-rate">${pct(segment.right.visibility)}</span><span class="coverage-count">${segment.right.present}/${segment.right.successful} ok · ${segment.right.failed} failed</span></td><td>${segment.paired}</td><td>${segment.excluded}</td>`;
    els.coverage.append(row);
  }
}

function renderSources(report) {
  els.sources.replaceChildren();
  report.sides.forEach(side => {
    const section = document.createElement("section");
    section.className = "source-side";
    const domains = side.topDomains.length
      ? `<ul class="source-list">${side.topDomains.map(item => `<li><span>${escapeHTML(item.domain)}</span><span>${item.mentions} capture${item.mentions === 1 ? "" : "s"}</span></li>`).join("")}</ul>`
      : `<p class="source-empty">No successful cited-domain rows for this side.</p>`;
    section.innerHTML = `<h3>${escapeHTML(side.label)}</h3>${domains}`;
    els.sources.append(section);
  });
}

function renderQuarantine() {
  const counts = state.counts;
  els.qualityCount.textContent = `${counts.quarantined} quarantined`;
  const duplicateChip = counts.duplicateKeys ? `<span class="quality-chip warn"><b>${counts.duplicateKeys}</b> duplicate identity${counts.duplicateKeys === 1 ? "" : "ies"}</span>` : "";
  els.qualitySummary.innerHTML = `<span class="quality-chip"><b>${counts.received}</b> rows read</span><span class="quality-chip"><b>${counts.accepted}</b> accepted</span><span class="quality-chip${counts.quarantined ? " warn" : ""}"><b>${counts.quarantined}</b> quarantined</span>${duplicateChip}`;
  els.quarantineDetails.hidden = state.quarantine.length === 0;
  els.quarantine.replaceChildren();
  for (const item of state.quarantine) {
    const tr = document.createElement("tr");
    const problems = item.issues.map(issue => issue.message).join("; ");
    let raw;
    try { raw = typeof item.raw === "string" ? item.raw : JSON.stringify(item.raw); } catch { raw = String(item.raw); }
    tr.innerHTML = `<td>${escapeHTML(item.source)}</td><td>${item.line ?? "—"}</td><td>${escapeHTML(problems)}</td><td class="raw-cell">${escapeHTML(raw)}</td>`;
    els.quarantine.append(tr);
  }
}

function render() {
  mode = selectedMode();
  els.periodControls.hidden = mode !== "period";
  els.brandControls.hidden = mode !== "brands";
  els.controlFootnote.textContent = mode === "period"
    ? "Paired cases use the same brand, market, model, prompt and replicate in both selected snapshots. A failed or absent capture is excluded from that pair and shown in coverage."
    : "Paired cases use the same selected snapshot, market, model, prompt and replicate for both brands. A failed or absent capture is excluded from that pair and shown in coverage.";
  if (!state.rows.length) {
    els.pooledRates.innerHTML = `<p class="source-empty">No valid rows available. Import a JSON or JSONL file, or restore the fixture.</p>`;
    els.pooledDelta.textContent = "—";
    els.pairedDelta.textContent = "—";
    els.pairedCount.textContent = "0 complete pairs";
    els.reversal.hidden = true;
    els.warningList.hidden = true;
    els.coverage.replaceChildren();
    els.coverageEmpty.hidden = false;
    els.sources.replaceChildren();
    renderQuarantine();
    return;
  }
  const report = analyzeRows(state.rows, currentOptions());
  els.pooledRates.innerHTML = report.sides.map(rateMarkup).join("");
  els.pooledDelta.textContent = pp(report.pooledDelta);
  els.pooledDelta.style.color = report.pooledDelta < 0 ? "var(--rust)" : "var(--green)";
  els.pairedDelta.textContent = pp(report.paired.delta);
  els.pairedDelta.style.color = report.paired.delta < 0 ? "var(--rust)" : "var(--green)";
  els.pairedCount.textContent = `${report.paired.complete} complete / ${report.paired.observed} observed identities`;
  els.pairOutcomes.innerHTML = `<span><b>${report.paired.improved}</b> up</span><span><b>${report.paired.unchanged}</b> unchanged</span><span><b>${report.paired.declined}</b> down</span>`;
  renderPairPlot(report.paired.delta);
  els.reversal.hidden = !report.sampleMixReversal;
  if (report.sampleMixReversal) {
    els.reversalCopy.textContent = `The pooled shift is ${pp(report.pooledDelta)}, while the matched change is ${pp(report.paired.delta)}. Segment sizes or capture coverage changed between sides; inspect the ledger before interpreting the headline.`;
  }
  els.warningList.hidden = report.warnings.length === 0;
  els.warningList.replaceChildren();
  if (report.warnings.length) {
    const list = document.createElement("ul");
    for (const warning of report.warnings) {
      const item = document.createElement("li");
      item.textContent = warning;
      list.append(item);
    }
    els.warningList.append(list);
  }
  renderSegments(report);
  renderSources(report);
  renderQuarantine();
}

document.querySelectorAll('input[name="mode"]').forEach(input => input.addEventListener("change", render));
[els.brand, els.before, els.after, els.brandA, els.brandB, els.snapshot].forEach(select => select.addEventListener("change", render));
els.fixture.addEventListener("click", () => loadFixture(true));
els.file.addEventListener("change", async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const content = await file.text();
    const result = file.name.toLowerCase().endsWith(".jsonl") ? parseJSONL(content, file.name) : parseJSON(content, file.name);
    setDataset(result, file.name);
    if (!result.rows.length) setStatus(`No valid rows in ${file.name}; inspect the quarantine section.`);
  } catch (error) {
    setStatus(`Could not read ${file.name}: ${error.message}`);
  } finally { event.target.value = ""; }
});
els.exportRows.addEventListener("click", () => {
  const lines = state.rows.map(row => JSON.stringify(row)).join("\n");
  download("visibility-captures.jsonl", `${lines}${lines ? "\n" : ""}`, "application/x-ndjson;charset=utf-8");
  setStatus(`Exported ${state.rows.length} accepted rows as JSONL.`);
});
els.exportReport.addEventListener("click", () => {
  const report = analyzeRows(state.rows, currentOptions());
  download("visibility-report.json", `${JSON.stringify({ source: state.source, ingest: state.counts, quarantine: state.quarantine, report }, null, 2)}\n`, "application/json;charset=utf-8");
  setStatus("Exported the selected comparison and its ingest notes as JSON.");
});

await loadFixture();
