#!/usr/bin/env node
// Offline ledger UNION CLI — a THIN wrapper over union-core.js (all logic + tests live there).
//
// Usage (PowerShell-friendly; the shell expands the glob, and we also expand it ourselves so
// single-quoted patterns work too):
//   node tools/union/union.js --in exports\*.csv --out unioned.csv --report
//   node tools/union/union.js --in a.csv --in b.csv --out unioned.csv --report
//
// Flags:
//   --in <path|glob>   one or more inputs (repeatable; globs expanded). REQUIRED.
//   --out <path>       write the unioned CSV here. Optional (omit to only print the report).
//   --report           print the sTRAT-N + S5 report to stdout.
//   --report-out <p>   also write the report text to a file.
//
// NEVER alters a grade — selects between duplicates, later export wins. IN-SAMPLE HINDSIGHT.

import fs from "node:fs";
import path from "node:path";
import { parseExport, unionExports, coverage, renderReport, toUnionCsv } from "./union-core.js";

function parseArgs(argv) {
  const args = { in: [], out: null, report: false, reportOut: null };
  for (let i = 2; i < argv.length; ++i) {
    const a = argv[i];
    if (a === "--in") args.in.push(argv[++i]);
    else if (a === "--out") args.out = argv[++i];
    else if (a === "--report") args.report = true;
    else if (a === "--report-out") args.reportOut = argv[++i];
    else if (a === "--help" || a === "-h") args.help = true;
    else if (a.indexOf("--in=") === 0) args.in.push(a.slice(5));
    else if (a.indexOf("--out=") === 0) args.out = a.slice(6);
    else { console.error("unknown arg: " + a); args.bad = true; }
  }
  return args;
}

// Minimal glob: supports `*` and `?` in the FINAL path segment only (enough for `exports\*.csv`).
// If the pattern has no wildcard, it is returned as-is (must exist). Windows `\` and POSIX `/` both ok.
function expandGlob(pattern) {
  const norm = pattern.replace(/\\/g, "/");
  if (norm.indexOf("*") < 0 && norm.indexOf("?") < 0) return [pattern];
  const dir = path.dirname(norm), base = path.basename(norm);
  const re = new RegExp("^" + base.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
  let entries = [];
  try { entries = fs.readdirSync(dir || "."); } catch (e) { return []; }
  return entries.filter((f) => re.test(f)).sort().map((f) => path.join(dir || ".", f));
}

function main() {
  const args = parseArgs(process.argv);
  if (args.help || args.in.length === 0) {
    console.log("usage: node tools/union/union.js --in <glob> [--in <glob>...] [--out unioned.csv] [--report] [--report-out report.txt]");
    process.exit(args.in.length === 0 && !args.help ? 1 : 0);
  }
  // expand every --in (dedupe, keep order)
  const files = [], seen = new Set();
  for (let i = 0; i < args.in.length; ++i) {
    const matches = expandGlob(args.in[i]);
    for (let j = 0; j < matches.length; ++j) {
      const abs = path.resolve(matches[j]);
      if (!seen.has(abs)) { seen.add(abs); files.push(matches[j]); }
    }
  }
  if (files.length === 0) { console.error("no input files matched"); process.exit(1); }

  const parsed = [];
  for (let i = 0; i < files.length; ++i) {
    let text;
    try { text = fs.readFileSync(files[i], "utf8"); }
    catch (e) { console.error("cannot read " + files[i] + ": " + e.message); process.exit(1); }
    parsed.push(parseExport(text));
  }

  const unioned = unionExports(parsed);
  const cov = coverage(parsed);

  console.error("ingested " + files.length + " file(s): " + files.join(", "));

  if (args.out) {
    fs.writeFileSync(args.out, toUnionCsv(unioned, cov), "utf8");
    console.error("wrote unioned CSV -> " + args.out + " (" + unioned.ledger.length + " ledger, " + unioned.s5.length + " s5)");
  }
  if (args.report || args.reportOut) {
    const lines = renderReport(unioned, cov);
    const text = lines.join("\n");
    if (args.report) console.log(text);
    if (args.reportOut) { fs.writeFileSync(args.reportOut, text, "utf8"); console.error("wrote report -> " + args.reportOut); }
  }
}

main();
