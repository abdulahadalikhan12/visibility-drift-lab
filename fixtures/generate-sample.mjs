import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const models = ["Model A", "Model B"];
const before = "2026-02-01";
const after = "2026-03-01";
const rows = [];

function capture(brand, model, market, snapshot, replicate, present, citedDomains, status = "success") {
  rows.push({
    brand,
    market,
    model,
    prompt: market === "DE" ? "Which workflow tool fits a small German team?" : "Which workflow tool fits a small US team?",
    snapshot,
    replicate: `run-${String(replicate).padStart(2, "0")}`,
    status,
    present: status === "success" ? present : null,
    citedDomains
  });
}

for (const model of models) {
  for (const brand of ["Northstar", "Rival"]) {
    for (const snapshot of [before, after]) {
      const isNorthstar = brand === "Northstar";
      const isBefore = snapshot === before;

      const deCount = isBefore ? 4 : 16;
      for (let n = 1; n <= deCount; n += 1) {
        let present;
        if (isNorthstar) present = n <= (isBefore ? 3 : 12);
        else present = n <= (isBefore ? 2 : 8);
        const domains = present
          ? [isNorthstar ? "northstar.example" : "rival.example", n % 2 ? "press.example" : "docs.example"]
          : ["press.example"];
        capture(brand, model, "DE", snapshot, n, present, domains);
      }

      const usCount = isBefore ? 16 : 4;
      for (let n = 1; n <= usCount; n += 1) {
        let present;
        if (isNorthstar) present = isBefore && n <= 2;
        else present = isBefore ? n === 1 || (n >= 5 && n <= 9) : n === 1;
        const domains = present
          ? [isNorthstar ? "northstar.example" : "rival.example", "review.example"]
          : ["review.example"];
        const shouldFail = isNorthstar && model === "Model B" && snapshot === after && n === 4;
        capture(brand, model, "US", snapshot, n, present, domains, shouldFail ? "failed" : "success");
      }
    }
  }
}

const destination = resolve(here, "sample.jsonl");
await writeFile(destination, `${rows.map(row => JSON.stringify(row)).join("\n")}\n`, "utf8");
process.stdout.write(`Wrote ${rows.length} synthetic rows to ${destination}\n`);
