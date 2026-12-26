export const MIN_STABLE_N = Math.ceil((1.96 ** 2 * 0.25) / (0.1 ** 2));
const Z_ALPHA = 1.96;
const Z_POWER = 0.8416212336;
const POWER_BASELINE = 0.5;
const POWER_ALTERNATIVE = 0.7;
const POWER_AVERAGE = (POWER_BASELINE + POWER_ALTERNATIVE) / 2;
export const POWERED_N = Math.ceil(((Z_ALPHA * Math.sqrt(2 * POWER_AVERAGE * (1 - POWER_AVERAGE)) + Z_POWER * Math.sqrt(POWER_BASELINE * (1 - POWER_BASELINE) + POWER_ALTERNATIVE * (1 - POWER_ALTERNATIVE))) ** 2) / ((POWER_ALTERNATIVE - POWER_BASELINE) ** 2));

const REQUIRED = ["brand", "market", "model", "prompt", "snapshot", "replicate", "status", "present", "citedDomains"];
const ALLOWED = new Set(REQUIRED);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

function issue(code, message, field = null) { return { code, message, field }; }

function validDate(value) {
  if (!DATE_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function recordKey(row) {
  return JSON.stringify([row.brand, row.market, row.model, row.prompt, row.snapshot, row.replicate]);
}

function validateRecord(input) {
  const issues = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { record: null, issues: [issue("not_object", "Row must be a JSON object.")] };
  }
  for (const key of Object.keys(input)) {
    if (!ALLOWED.has(key)) issues.push(issue("unknown_field", `Unknown field “${key}”.`, key));
  }
  for (const key of REQUIRED) {
    if (!Object.hasOwn(input, key)) issues.push(issue("missing_field", `Missing required field “${key}”.`, key));
  }

  const record = {};
  for (const key of ["brand", "market", "model", "prompt", "replicate"]) {
    if (typeof input[key] !== "string" || !input[key].trim()) {
      if (Object.hasOwn(input, key)) issues.push(issue("invalid_text", `“${key}” must be a non-empty string.`, key));
    } else record[key] = input[key].trim();
  }

  if (typeof input.snapshot !== "string" || !validDate(input.snapshot)) {
    if (Object.hasOwn(input, "snapshot")) issues.push(issue("invalid_snapshot", "“snapshot” must be a real ISO date (YYYY-MM-DD).", "snapshot"));
  } else record.snapshot = input.snapshot;

  if (input.status !== "success" && input.status !== "failed") {
    if (Object.hasOwn(input, "status")) issues.push(issue("invalid_status", "“status” must be “success” or “failed”.", "status"));
  } else record.status = input.status;

  if (input.status === "success" && typeof input.present !== "boolean") {
    if (Object.hasOwn(input, "present")) issues.push(issue("invalid_presence", "A successful capture needs true or false in “present”.", "present"));
  } else if (input.status === "failed" && input.present !== null) {
    if (Object.hasOwn(input, "present")) issues.push(issue("failed_presence", "A failed capture must use null in “present”.", "present"));
  } else if (input.status === "success" || input.status === "failed") record.present = input.present;

  if (!Array.isArray(input.citedDomains)) {
    if (Object.hasOwn(input, "citedDomains")) issues.push(issue("invalid_domains", "“citedDomains” must be an array of hostnames.", "citedDomains"));
  } else {
    const domains = [];
    for (const candidate of input.citedDomains) {
      if (typeof candidate !== "string" || !DOMAIN_RE.test(candidate.trim())) {
        issues.push(issue("invalid_domain", `“${String(candidate)}” is not a bare domain name.`, "citedDomains"));
      } else domains.push(candidate.trim().toLowerCase());
    }
    if (new Set(domains).size !== domains.length) issues.push(issue("duplicate_domain", "A cited domain may appear only once in a row.", "citedDomains"));
    record.citedDomains = [...new Set(domains)];
  }

  return { record: issues.length === 0 ? record : null, issues };
}

export function ingestRecords(records, { source = "input", rowNumbers = [] } = {}) {
  const acceptedCandidates = [];
  const quarantine = [];
  const inputRows = Array.isArray(records) ? records : [];

  inputRows.forEach((raw, index) => {
    const line = rowNumbers[index] ?? index + 1;
    const checked = validateRecord(raw);
    if (checked.issues.length) quarantine.push({ source, line, raw, issues: checked.issues });
    else acceptedCandidates.push({ source, line, record: checked.record });
  });

  const keys = new Map();
  for (const item of acceptedCandidates) {
    const key = recordKey(item.record);
    if (!keys.has(key)) keys.set(key, []);
    keys.get(key).push(item);
  }
  const accepted = [];
  let duplicateKeys = 0;
  for (const group of keys.values()) {
    if (group.length > 1) {
      duplicateKeys += 1;
      for (const item of group) quarantine.push({
        source: item.source,
        line: item.line,
        raw: item.record,
        issues: [issue("duplicate_key", "This identity occurs more than once; every conflicting row was quarantined.")]
      });
    } else accepted.push(group[0].record);
  }
  accepted.sort((a, b) => a.snapshot.localeCompare(b.snapshot) || a.market.localeCompare(b.market) || a.model.localeCompare(b.model) || a.brand.localeCompare(b.brand) || a.prompt.localeCompare(b.prompt) || a.replicate.localeCompare(b.replicate));
  quarantine.sort((a, b) => String(a.source).localeCompare(String(b.source)) || (a.line ?? 0) - (b.line ?? 0));
  return {
    rows: accepted,
    quarantine,
    counts: { received: inputRows.length, accepted: accepted.length, quarantined: quarantine.length, duplicateKeys }
  };
}

export function parseJSONL(text, source = "upload.jsonl") {
  const rows = [];
  const rowNumbers = [];
  const parseQuarantine = [];
  String(text).split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    try {
      rows.push(JSON.parse(line));
      rowNumbers.push(index + 1);
    } catch (error) {
      parseQuarantine.push({ source, line: index + 1, raw: line, issues: [issue("invalid_json", `Invalid JSON: ${error.message}`)] });
    }
  });
  const result = ingestRecords(rows, { source, rowNumbers });
  result.quarantine.push(...parseQuarantine);
  result.quarantine.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  result.counts.received += parseQuarantine.length;
  result.counts.quarantined += parseQuarantine.length;
  return result;
}

export function parseJSON(text, source = "upload.json") {
  let parsed;
  try { parsed = JSON.parse(String(text)); }
  catch (error) {
    return { rows: [], quarantine: [{ source, line: null, raw: String(text).slice(0, 500), issues: [issue("invalid_json", `Invalid JSON: ${error.message}`)] }], counts: { received: 1, accepted: 0, quarantined: 1, duplicateKeys: 0 } };
  }
  const rows = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.rows) ? parsed.rows : null);
  if (!rows) return { rows: [], quarantine: [{ source, line: null, raw: parsed, issues: [issue("invalid_document", "JSON must contain an array, or an object with a “rows” array.")] }], counts: { received: 1, accepted: 0, quarantined: 1, duplicateKeys: 0 } };
  return ingestRecords(rows, { source });
}

function sideSummary(label, rows) {
  const successful = rows.filter(row => row.status === "success");
  const failed = rows.length - successful.length;
  const present = successful.filter(row => row.present).length;
  const domains = new Map();
  for (const row of successful) for (const domain of row.citedDomains) domains.set(domain, (domains.get(domain) ?? 0) + 1);
  return {
    label,
    totalRows: rows.length,
    successful: successful.length,
    failed,
    present,
    visibility: successful.length ? present / successful.length : null,
    topDomains: [...domains].map(([domain, mentions]) => ({ domain, mentions })).sort((a, b) => b.mentions - a.mentions || a.domain.localeCompare(b.domain)).slice(0, 6)
  };
}

function groupedRows(rows, side, mode) {
  const map = new Map();
  for (const row of rows) {
    const key = mode === "period"
      ? JSON.stringify([row.market, row.model, row.prompt, row.replicate])
      : JSON.stringify([row.market, row.model, row.prompt, row.snapshot, row.replicate]);
    if (!map.has(key)) map.set(key, {});
    map.get(key)[side] = row;
  }
  return map;
}

function countCoverage(rows) {
  const successful = rows.filter(row => row?.status === "success");
  return { rows: rows.length, successful: successful.length, failed: rows.length - successful.length, present: successful.filter(row => row.present).length };
}

function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null; }

export function analyzeRows(rows, options = {}) {
  const mode = options.mode === "brands" ? "brands" : "period";
  const cleanRows = Array.isArray(rows) ? rows : [];
  let leftRows;
  let rightRows;
  let leftLabel;
  let rightLabel;
  let selected = {};

  if (mode === "period") {
    const brand = options.brand ?? "";
    const before = options.before ?? "";
    const after = options.after ?? "";
    leftRows = cleanRows.filter(row => row.brand === brand && row.snapshot === before);
    rightRows = cleanRows.filter(row => row.brand === brand && row.snapshot === after);
    leftLabel = before;
    rightLabel = after;
    selected = { brand, before, after };
  } else {
    const brandA = options.brandA ?? "";
    const brandB = options.brandB ?? "";
    const snapshot = options.snapshot ?? "";
    leftRows = cleanRows.filter(row => row.brand === brandA && row.snapshot === snapshot);
    rightRows = cleanRows.filter(row => row.brand === brandB && row.snapshot === snapshot);
    leftLabel = brandA;
    rightLabel = brandB;
    selected = { brandA, brandB, snapshot };
  }

  const left = sideSummary(leftLabel || "Earlier", leftRows);
  const right = sideSummary(rightLabel || "Later", rightRows);
  const keyMap = new Map();
  for (const [key, value] of groupedRows(leftRows, "left", mode)) keyMap.set(key, value);
  for (const [key, value] of groupedRows(rightRows, "right", mode)) {
    if (!keyMap.has(key)) keyMap.set(key, {});
    Object.assign(keyMap.get(key), value);
  }

  const pairRows = [];
  const excluded = [];
  for (const [key, sides] of keyMap) {
    const leftRow = sides.left ?? null;
    const rightRow = sides.right ?? null;
    if (leftRow?.status === "success" && rightRow?.status === "success") {
      pairRows.push({ key, left: leftRow, right: rightRow, delta: Number(rightRow.present) - Number(leftRow.present) });
      continue;
    }
    const reasons = [];
    if (!leftRow) reasons.push("missing-left");
    else if (leftRow.status === "failed") reasons.push("failed-left");
    if (!rightRow) reasons.push("missing-right");
    else if (rightRow.status === "failed") reasons.push("failed-right");
    excluded.push({ key, reasons });
  }
  const deltas = pairRows.map(pair => pair.delta);

  const segmentMap = new Map();
  for (const row of [...leftRows.map(row => ({ row, side: "left" })), ...rightRows.map(row => ({ row, side: "right" }))]) {
    const key = JSON.stringify([row.row.market, row.row.model]);
    if (!segmentMap.has(key)) segmentMap.set(key, { market: row.row.market, model: row.row.model, left: [], right: [], observedPairs: 0 });
    segmentMap.get(key)[row.side].push(row.row);
  }
  for (const sides of keyMap.values()) {
    const row = sides.left ?? sides.right;
    const segment = segmentMap.get(JSON.stringify([row.market, row.model]));
    segment.observedPairs += 1;
  }
  for (const pair of pairRows) {
    const key = JSON.stringify([pair.left.market, pair.left.model]);
    const segment = segmentMap.get(key);
    segment.pairs = (segment.pairs ?? 0) + 1;
    segment.pairedDeltas = segment.pairedDeltas ?? [];
    segment.pairedDeltas.push(pair.delta);
  }
  const segments = [...segmentMap.values()].map(segment => {
    const leftCoverage = countCoverage(segment.left);
    const rightCoverage = countCoverage(segment.right);
    const segmentPairedDeltas = segment.pairedDeltas ?? [];
    return {
      market: segment.market,
      model: segment.model,
      left: { ...leftCoverage, visibility: leftCoverage.successful ? leftCoverage.present / leftCoverage.successful : null },
      right: { ...rightCoverage, visibility: rightCoverage.successful ? rightCoverage.present / rightCoverage.successful : null },
      paired: segmentPairedDeltas.length,
      pairedDelta: mean(segmentPairedDeltas),
      excluded: segment.observedPairs - segmentPairedDeltas.length
    };
  }).sort((a, b) => a.market.localeCompare(b.market) || a.model.localeCompare(b.model));

  const pooledDelta = left.visibility === null || right.visibility === null ? null : right.visibility - left.visibility;
  const pairedDelta = mean(deltas);
  const observedPairKeys = keyMap.size;
  const incomplete = excluded.length;
  const warnings = [];
  if (leftRows.length === 0 || rightRows.length === 0) warnings.push("One comparison side has no rows. Choose a different brand or snapshot pair.");
  if (incomplete) warnings.push(`${incomplete} of ${observedPairKeys} observed cohort identities could not be paired because a row was absent or failed.`);
  if (left.successful < MIN_STABLE_N || right.successful < MIN_STABLE_N) warnings.push(`Each pooled visibility rate needs about ${MIN_STABLE_N} successful captures for a ±10 percentage-point, 95% worst-case precision guide under independent Bernoulli sampling. This is a planning guide, not a power analysis; repeated prompts may be clustered.`);
  if (left.successful < POWERED_N || right.successful < POWERED_N) warnings.push(`At least ${POWERED_N} captures per side is the illustrative planning size for about 80% power to detect a 20-point difference from a 50% baseline in a two-sided independent-proportions comparison (alpha 0.05). It does not power the paired estimate and does not account for clustering.`);
  if (pairRows.length < 30) warnings.push(`Only ${pairRows.length} complete pairs are available. The paired direction is descriptive; no confidence interval or significance claim is calculated.`);
  const sampleMixReversal = pooledDelta !== null && pairedDelta !== null && pooledDelta * pairedDelta < 0;

  return {
    mode,
    selected,
    sides: [left, right],
    pooledDelta,
    paired: {
      complete: pairRows.length,
      observed: observedPairKeys,
      excluded: incomplete,
      delta: pairedDelta,
      improved: deltas.filter(delta => delta > 0).length,
      declined: deltas.filter(delta => delta < 0).length,
      unchanged: deltas.filter(delta => delta === 0).length
    },
    segments,
    excluded,
    sampleMixReversal,
    warnings,
    precisionGuide: { targetN: MIN_STABLE_N, method: "normal approximation at p=0.5; 95% confidence; ±10 percentage points; assumes independent Bernoulli captures" },
    powerGuide: { perSideN: POWERED_N, baselineVisibility: POWER_BASELINE, alternativeVisibility: POWER_ALTERNATIVE, detectableDifference: POWER_ALTERNATIVE - POWER_BASELINE, alpha: 0.05, power: 0.8, method: "normal approximation for two independent proportions with equal group sizes; no continuity correction; does not apply to paired or clustered observations" }
  };
}
