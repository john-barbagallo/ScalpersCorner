// Offline ledger UNION + stats — PURE CORE (no fs, no process), so it is unit-testable and the CLI
// (union.js) is a thin wrapper. Ingests the CSVs produced by the indicator's ./eXPORT command and
// unions records across reloads so edge verdicts accumulate over more history than one walk retains.
//
// LAW: this tool NEVER alters a grade. On a duplicate key it SELECTS which record survives (later
// export wins); it does not recompute, average, or repair anything. Grades were frozen at export time
// by the indicator's own grader. IN-SAMPLE HINDSIGHT throughout — a longer sample is still one market
// period, still not a track record.

// ---- CSV parsing (RFC4180-ish; matches the indicator's csvCell escaping) ----
// Returns an array of fields for one line, honoring quoted fields with embedded commas/quotes/newlines
// is out of scope (the exporter never emits embedded newlines in a cell), so this is a line-wise parse.
export function parseCsvLine(line) {
  const out = [];
  let cur = "", inQ = false;
  for (let i = 0; i < line.length; ++i) {
    const c = line[i];
    if (inQ) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i += 1; } // escaped quote
        else inQ = false;
      } else cur += c;
    } else {
      if (c === '"') inQ = true;
      else if (c === ",") { out.push(cur); cur = ""; }
      else cur += c;
    }
  }
  out.push(cur);
  return out;
}

// Parse a full export file (text) into { meta, ledger, s5, counters }. Sections are delimited by
// `#SECTION,<name>` lines; each section's first row after the marker is its header.
export function parseExport(text) {
  const lines = String(text).split(/\r?\n/);
  const sections = { meta: [], ledger: [], s5: [], counters: [] };
  let cur = null, header = null;
  for (let i = 0; i < lines.length; ++i) {
    const raw = lines[i];
    if (raw === "" ) continue;
    if (raw.indexOf("#SECTION,") === 0) {
      cur = raw.slice("#SECTION,".length).trim();
      header = null;
      continue;
    }
    if (cur == null || !(cur in sections)) continue; // unknown section -> ignore (forward-compat)
    const fields = parseCsvLine(raw);
    if (header == null) { header = fields; continue; }
    const obj = {};
    for (let k = 0; k < header.length; ++k) obj[header[k]] = fields[k] != null ? fields[k] : "";
    sections[cur].push(obj);
  }
  // meta is key/value pairs -> flatten to an object
  const meta = {};
  for (let i = 0; i < sections.meta.length; ++i) {
    const row = sections.meta[i];
    if (row.key != null) meta[row.key] = row.value;
  }
  return { meta: meta, ledger: sections.ledger, s5: sections.s5, counters: sections.counters };
}

// Numeric coercion: "" -> null, otherwise Number (NaN guarded to null). Grades stay strings.
export function num(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  return isNaN(n) ? null : n;
}

// A record's UNION KEY. The brief specifies (strategy, tier, fireMs). fireMs is the stable
// cross-reload identity the indicator was built to provide.
export function unionKey(rec) {
  return (rec.tier || "") + "|" + (rec.key || "") + "|" + (rec.fireMs != null ? rec.fireMs : "");
}

// ---- UNION ----
// Ingest parsed exports (each { meta, ledger, s5, counters }), union by key, LATER export wins on a
// duplicate. "Later" = larger meta.asof_ms; ties broken by ingest order (later argument wins), which
// keeps it deterministic. Returns the unioned ledger + s5 + a stats object describing the merge.
export function unionExports(parsedList) {
  const stamped = parsedList.map((p, i) => ({
    p: p,
    asof: num(p.meta.asof_ms),
    order: i,
  }));
  // Process oldest-first so the newest legitimately overwrites. Unknown asof sorts oldest (least
  // trusted to win), then by ingest order.
  stamped.sort((a, b) => {
    const aa = a.asof == null ? -Infinity : a.asof;
    const bb = b.asof == null ? -Infinity : b.asof;
    if (aa !== bb) return aa - bb;
    return a.order - b.order;
  });

  const ledgerMap = new Map(), s5Map = new Map();
  let rowsInLedger = 0, rowsInS5 = 0, dupesLedger = 0, dupesS5 = 0, gradeChanges = 0;
  const gradeFlips = [];

  for (let i = 0; i < stamped.length; ++i) {
    const { p, asof, order } = stamped[i];
    for (let r = 0; r < p.ledger.length; ++r) {
      const rec = p.ledger[r];
      rowsInLedger += 1;
      const k = unionKey(rec);
      const prev = ledgerMap.get(k);
      if (prev) {
        dupesLedger += 1;
        if ((prev.grade || "") !== (rec.grade || "")) {
          gradeChanges += 1;
          gradeFlips.push({ key: k, from: prev.grade || "", to: rec.grade || "", fromAsof: prev._asof, toAsof: asof });
        }
      }
      rec._asof = asof; rec._order = order;
      ledgerMap.set(k, rec); // later (or tie -> later ingest) wins
    }
    for (let r = 0; r < p.s5.length; ++r) {
      const rec = p.s5[r];
      rowsInS5 += 1;
      const k = unionKey(rec);
      if (s5Map.has(k)) dupesS5 += 1;
      rec._asof = asof; rec._order = order;
      s5Map.set(k, rec);
    }
  }

  const ledger = Array.from(ledgerMap.values()).sort((a, b) => (num(a.fireMs) || 0) - (num(b.fireMs) || 0));
  const s5 = Array.from(s5Map.values()).sort((a, b) => (num(a.fireMs) || 0) - (num(b.fireMs) || 0));

  return {
    ledger: ledger, s5: s5,
    stats: {
      files: parsedList.length,
      rowsInLedger: rowsInLedger, rowsInS5: rowsInS5,
      dupesLedger: dupesLedger, dupesS5: dupesS5,
      rowsOutLedger: ledger.length, rowsOutS5: s5.length,
      gradeChanges: gradeChanges, gradeFlips: gradeFlips,
    },
  };
}

// ---- COVERAGE + GAPS ----
// Each export covers a bar window [first_bar_ms, last_bar_ms]. Combined coverage is the min/max across
// files; GAPS are windows NOT covered by any export (a reload that skipped a stretch of days). We
// report gaps between the SORTED, MERGED intervals -- an uncovered span between one export's end and
// the next's start. Overlaps are merged, not double-counted.
export function coverage(parsedList) {
  const iv = [];
  for (let i = 0; i < parsedList.length; ++i) {
    const m = parsedList[i].meta;
    const a = num(m.first_bar_ms), b = num(m.last_bar_ms);
    if (a != null && b != null) iv.push([Math.min(a, b), Math.max(a, b)]);
  }
  if (iv.length === 0) return { first: null, last: null, gaps: [], intervals: [] };
  iv.sort((x, y) => x[0] - y[0]);
  const merged = [iv[0].slice()];
  const gaps = [];
  for (let i = 1; i < iv.length; ++i) {
    const last = merged[merged.length - 1];
    if (iv[i][0] <= last[1]) { // overlap or touch -> extend
      if (iv[i][1] > last[1]) last[1] = iv[i][1];
    } else {
      gaps.push({ from: last[1], to: iv[i][0], ms: iv[i][0] - last[1] });
      merged.push(iv[i].slice());
    }
  }
  return { first: merged[0][0], last: merged[merged.length - 1][1], gaps: gaps, intervals: merged };
}

// ---- STATS (reproduces the sTRAT-N battery on the UNIONED data) ----
// Deliberately mirrors tradovate/ccReadsT2B-signals.js subsetStats / outlierStats / splitHalves so the
// unioned report reads identically to the in-browser dump. IN-SAMPLE HINDSIGHT.
export const STRAT_KEYS = ["S1", "S2", "S3", "S4"];
export const STRAT_N_MIN = 50;

// A ledger row's grade is a string ("W"/"L"/"O"/""), r is a number-or-null string. An empty grade =
// ungradeable (right-edge at export time) -> EXCLUDED from N, exactly as planOutcome returning null is.
function decidedStats(rows) {
  let w = 0, l = 0, o = 0, netR = 0, winSum = 0, lossSum = 0, decidedR = 0, n = 0;
  for (let i = 0; i < rows.length; ++i) {
    const g = rows[i].grade;
    if (g !== "W" && g !== "L" && g !== "O") continue; // "" / missing -> ungradeable, not counted
    const r = num(rows[i].r) || 0;
    n += 1; netR += r;
    if (g === "W") { w += 1; winSum += r; decidedR += r; }
    else if (g === "L") { l += 1; lossSum += r; decidedR += r; }
    else o += 1;
  }
  const decided = w + l;
  return {
    n: n, w: w, l: l, o: o, decided: decided,
    winPct: decided > 0 ? (100 * w / decided) : 0,
    netR: netR,
    avgWin: w > 0 ? (winSum / w) : 0,
    avgLoss: l > 0 ? (lossSum / l) : 0,
    expectancy: decided > 0 ? (decidedR / decided) : 0,
  };
}

// Outlier sensitivity: netR with the biggest 2 / 3 WINNERS removed (is the edge just a few lucky trades?).
function outlier(rows) {
  let netR = 0;
  const winsR = [];
  for (let i = 0; i < rows.length; ++i) {
    const g = rows[i].grade;
    if (g !== "W" && g !== "L" && g !== "O") continue;
    const r = num(rows[i].r) || 0;
    netR += r;
    if (g === "W") winsR.push(r);
  }
  winsR.sort((a, b) => b - a);
  let top2 = 0, top3 = 0;
  for (let i = 0; i < winsR.length && i < 3; ++i) { if (i < 2) top2 += winsR[i]; top3 += winsR[i]; }
  return { netRminusTop2: netR - top2, netRminusTop3: netR - top3, winners: winsR.length,
    biggestWinR: winsR.length ? winsR[0] : 0 };
}

// Chronological halves (rows already fireMs-sorted). Odd count -> extra row to the FIRST half.
function halves(rows) {
  const mid = Math.ceil(rows.length / 2);
  return [rows.slice(0, mid), rows.slice(mid)];
}

// Full per-strategy battery over the unioned ledger. Tier-A only (matches the sTRAT-N scope).
export function stratNReport(ledger) {
  const out = { strategies: {}, notMeaningfulUnder: STRAT_N_MIN };
  for (let z = 0; z < STRAT_KEYS.length; ++z) {
    const X = STRAT_KEYS[z];
    const rows = ledger.filter((r) => r.tier === "A" && r.key === X);
    const st = decidedStats(rows);
    const [h1, h2] = halves(rows);
    out.strategies[X] = {
      overall: st,
      notMeaningful: st.n < STRAT_N_MIN,
      firstHalf: decidedStats(h1),
      secondHalf: decidedStats(h2),
      outlier: outlier(rows),
    };
  }
  return out;
}

// S5's own battery (its schema freezes grade/r; O rows have r=null -> treated as 0 in netR, like the
// indicator's S5 ledger). Same halves + outlier treatment.
export function s5Report(s5) {
  const rows = s5.slice(); // already fireMs-sorted by unionExports
  const st = decidedStats(rows);
  const [h1, h2] = halves(rows);
  return {
    overall: st, notMeaningful: st.n < STRAT_N_MIN,
    firstHalf: decidedStats(h1), secondHalf: decidedStats(h2),
    outlier: outlier(rows),
  };
}

// ---- REPORT RENDERING (text) ----
function fmtR(x) { return (x >= 0 ? "+" : "") + x.toFixed(1) + "R"; }
function fmtMsIso(ms) {
  if (ms == null) return "n/a";
  try { return new Date(ms).toISOString().replace(".000Z", "Z"); } catch (e) { return "n/a"; }
}

export function renderReport(unioned, cov) {
  const L = [];
  const sep = " | ";
  L.push("=== TC UNION REPORT" + sep + "IN-SAMPLE HINDSIGHT, one market period, not a track record ===");
  const st = unioned.stats;
  L.push("union" + sep + "files " + st.files + sep + "ledger rows in " + st.rowsInLedger + " -> out " + st.rowsOutLedger
    + " (dupes resolved " + st.dupesLedger + ")" + sep + "s5 rows in " + st.rowsInS5 + " -> out " + st.rowsOutS5
    + " (dupes " + st.dupesS5 + ")" + sep + "grade changes on dupes: " + st.gradeChanges);
  L.push("coverage" + sep + fmtMsIso(cov.first) + " .. " + fmtMsIso(cov.last) + sep + "merged windows " + cov.intervals.length);
  if (cov.gaps.length === 0) L.push("gaps" + sep + "none (windows are contiguous or overlapping)");
  else {
    L.push("gaps" + sep + cov.gaps.length + " uncovered span(s):");
    for (let i = 0; i < cov.gaps.length; ++i) {
      const g = cov.gaps[i];
      const days = (g.ms / 86400000);
      L.push("  GAP " + (i + 1) + sep + fmtMsIso(g.from) + " .. " + fmtMsIso(g.to) + sep + "~" + days.toFixed(1) + " days uncovered");
    }
  }

  const rep = stratNReport(unioned.ledger);
  L.push("=== sTRAT-N on UNIONED data (Tier-A)" + sep + "IN-SAMPLE HINDSIGHT ===");
  const line = (label, s) => label + sep + "N=" + s.n + sep + "decided=" + s.decided + " (" + s.w + "W-" + s.l + "L-" + s.o + "O)"
    + sep + "totalR " + fmtR(s.netR) + sep + "exp " + fmtR(s.expectancy) + sep + "win% " + Math.round(s.winPct) + "%"
    + sep + "avgWin " + fmtR(s.avgWin) + sep + "avgLoss " + fmtR(s.avgLoss);
  for (let z = 0; z < STRAT_KEYS.length; ++z) {
    const X = STRAT_KEYS[z], r = rep.strategies[X];
    const flag = r.notMeaningful ? sep + "[NOT-MEANINGFUL - n<" + STRAT_N_MIN + "]" : "";
    L.push(line(X, r.overall) + flag);
    L.push("  " + X + " halves" + sep + "1st " + line("", r.firstHalf).slice(sep.length) );
    L.push("  " + X + " halves" + sep + "2nd " + line("", r.secondHalf).slice(sep.length) );
    L.push("  " + X + " outlier" + sep + "netR-top2win " + fmtR(r.outlier.netRminusTop2) + sep + "netR-top3win " + fmtR(r.outlier.netRminusTop3)
      + sep + "winners " + r.outlier.winners + sep + "biggest " + fmtR(r.outlier.biggestWinR));
  }

  const s5 = s5Report(unioned.s5);
  L.push("=== S5 formal stats on UNIONED data" + sep + "IN-SAMPLE HINDSIGHT ===");
  L.push(line("S5", s5.overall) + (s5.notMeaningful ? sep + "[NOT-MEANINGFUL - n<" + STRAT_N_MIN + "]" : ""));
  L.push("  S5 halves" + sep + "1st " + line("", s5.firstHalf).slice(sep.length));
  L.push("  S5 halves" + sep + "2nd " + line("", s5.secondHalf).slice(sep.length));
  L.push("  S5 outlier" + sep + "netR-top2win " + fmtR(s5.outlier.netRminusTop2) + sep + "netR-top3win " + fmtR(s5.outlier.netRminusTop3)
    + sep + "winners " + s5.outlier.winners + sep + "biggest " + fmtR(s5.outlier.biggestWinR));
  return L;
}

// ---- UNIONED CSV emission (round-trips to the same section format, meta = union summary) ----
export function toUnionCsv(unioned, cov) {
  const lines = [];
  const esc = (v) => {
    if (v == null) return "";
    let s = String(v);
    if (s.indexOf('"') >= 0) s = s.replace(/"/g, '""');
    return /[",\r\n]/.test(s) ? '"' + s + '"' : s;
  };
  const row = (cells) => cells.map(esc).join(",");
  lines.push("#SECTION,meta");
  lines.push(row(["key", "value"]));
  lines.push(row(["union_tool_version", 1]));
  lines.push(row(["files", unioned.stats.files]));
  lines.push(row(["coverage_first_ms", cov.first]));
  lines.push(row(["coverage_last_ms", cov.last]));
  lines.push(row(["rows_ledger", unioned.ledger.length]));
  lines.push(row(["rows_s5", unioned.s5.length]));
  lines.push(row(["dupes_ledger_resolved", unioned.stats.dupesLedger]));

  // Emit ledger with a stable column set derived from the union (drops the internal _asof/_order).
  const ledgerCols = ["tier", "key", "dir", "fireIdx", "fireMs", "fireTs", "code", "grade", "r",
    "score", "entry", "stop", "target", "rr", "capped", "atr", "regA", "regB", "regAlignA", "regAlignB",
    "stretchQual", "coFire", "touchIdx", "cvdAccel", "pullbackExt", "barLow", "barHigh", "slot", "price"];
  lines.push("#SECTION,ledger");
  lines.push(row(ledgerCols));
  for (let i = 0; i < unioned.ledger.length; ++i) {
    lines.push(row(ledgerCols.map((c) => unioned.ledger[i][c])));
  }
  const s5Cols = ["tier", "key", "dir", "fireIdx", "fireMs", "fireTs", "grade", "r", "exitType",
    "exitIdx", "crossBar", "crossDelta", "expanding", "entry", "stop", "stopDist", "cvdAccel",
    "regA", "regB", "regAlignA", "regAlignB", "stretchQual", "weakIdx", "barLow", "barHigh"];
  lines.push("#SECTION,s5");
  lines.push(row(s5Cols));
  for (let i = 0; i < unioned.s5.length; ++i) {
    lines.push(row(s5Cols.map((c) => unioned.s5[i][c])));
  }
  return lines.join("\n");
}
