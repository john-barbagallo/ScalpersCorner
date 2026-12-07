// Union tool — Node verification. The core is pure, so these drive it directly (no fs/CLI).
// Proves: dup resolution (LATER export wins), multi-file merge, gap detection, stats vs hand
// fixtures, S5 handled with its distinct schema, and the LAW that grades are never altered.

import { describe, it, expect } from "vitest";
import {
  parseCsvLine, parseExport, unionExports, coverage, unionKey,
  stratNReport, s5Report, renderReport, toUnionCsv, STRAT_N_MIN,
} from "./union-core.js";

// ---- helpers to synthesize export files without the indicator ----
const DAY = 86400000;
function metaBlock(asofMs, firstMs, lastMs) {
  return "#SECTION,meta\nkey,value\n"
    + "export_version,1\n"
    + "asof_ms," + asofMs + "\n"
    + "first_bar_ms," + firstMs + "\n"
    + "last_bar_ms," + lastMs + "\n"
    + "history_bars_cap,5000\n";
}
const LCOLS = "tier,key,dir,fireIdx,fireMs,fireTs,code,grade,r,score,entry,stop,target,rr,capped,atr,regA,regB,regAlignA,regAlignB,stretchQual,coFire,touchIdx,cvdAccel,pullbackExt,barLow,barHigh,slot,price";
// build a ledger row with just the fields the stats care about; rest blank
function lrow(tier, key, fireMs, grade, r) {
  const m = { tier, key, dir: "long", fireIdx: 1, fireMs, fireTs: "", code: "", grade, r };
  return LCOLS.split(",").map((c) => (m[c] != null ? m[c] : "")).join(",");
}
const S5COLS = "tier,key,dir,fireIdx,fireMs,fireTs,grade,r,exitType,exitIdx,crossBar,crossDelta,expanding,entry,stop,stopDist,cvdAccel,regA,regB,regAlignA,regAlignB,stretchQual,weakIdx,barLow,barHigh";
function s5row(fireMs, grade, r) {
  const m = { tier: "S5", key: "S5", dir: "long", fireIdx: 1, fireMs, grade, r };
  return S5COLS.split(",").map((c) => (m[c] != null ? m[c] : "")).join(",");
}
function exportFile(asofMs, firstMs, lastMs, ledgerRows, s5Rows) {
  return metaBlock(asofMs, firstMs, lastMs)
    + "#SECTION,ledger\n" + LCOLS + "\n" + (ledgerRows || []).join("\n") + (ledgerRows && ledgerRows.length ? "\n" : "")
    + "#SECTION,s5\n" + S5COLS + "\n" + (s5Rows || []).join("\n") + (s5Rows && s5Rows.length ? "\n" : "")
    + "#SECTION,counters\nkey,armed,fired,noTrig,rrSupp\nS2,10,2,8,0\n";
}

describe("CSV parsing", () => {
  it("parses plain fields", () => {
    expect(parseCsvLine("a,b,c")).toEqual(["a", "b", "c"]);
  });
  it("honors quoted fields with embedded commas and escaped quotes", () => {
    expect(parseCsvLine('a,"b,c","d""e"')).toEqual(["a", "b,c", 'd"e']);
  });
  it("empty trailing field", () => {
    expect(parseCsvLine("a,b,")).toEqual(["a", "b", ""]);
  });
  it("parseExport splits sections and flattens meta", () => {
    const p = parseExport(exportFile(1000, 500, 900, [lrow("A", "S2", 600, "W", 2)], [s5row(700, "L", -1)]));
    expect(p.meta.asof_ms).toBe("1000");
    expect(p.ledger).toHaveLength(1);
    expect(p.ledger[0].grade).toBe("W");
    expect(p.s5).toHaveLength(1);
    expect(p.s5[0].grade).toBe("L");
  });
});

describe("union — dup resolution (LATER export wins)", () => {
  it("same key across two files: the later asof's grade wins", () => {
    const early = parseExport(exportFile(1000, 0, 1000, [lrow("A", "S2", 500, "O", 0.3)]));
    const late = parseExport(exportFile(5000, 0, 5000, [lrow("A", "S2", 500, "W", 2.0)]));
    // ingest in BOTH orders -> same winner (sorted by asof, not argument order)
    for (const list of [[early, late], [late, early]]) {
      const u = unionExports(list);
      expect(u.ledger).toHaveLength(1);
      expect(u.ledger[0].grade).toBe("W"); // later asof
      expect(u.ledger[0].r).toBe("2");
      expect(u.stats.dupesLedger).toBe(1);
      expect(u.stats.gradeChanges).toBe(1);
      expect(u.stats.rowsOutLedger).toBe(1);
    }
  });

  it("records the grade flip (from/to) for transparency", () => {
    const early = parseExport(exportFile(1000, 0, 1000, [lrow("A", "S2", 500, "O", 0)]));
    const late = parseExport(exportFile(5000, 0, 5000, [lrow("A", "S2", 500, "L", -1)]));
    const u = unionExports([early, late]);
    expect(u.stats.gradeFlips).toHaveLength(1);
    expect(u.stats.gradeFlips[0].from).toBe("O");
    expect(u.stats.gradeFlips[0].to).toBe("L");
  });

  it("distinct keys are NOT merged (different fireMs, tier, or strategy)", () => {
    const f = parseExport(exportFile(1000, 0, 1000, [
      lrow("A", "S2", 500, "W", 2),
      lrow("A", "S2", 600, "L", -1), // different fireMs
      lrow("B", "S2", 500, "W", 2),  // different tier, same fireMs
      lrow("A", "S3", 500, "W", 2),  // different strategy
    ]));
    const u = unionExports([f]);
    expect(u.ledger).toHaveLength(4);
    expect(u.stats.dupesLedger).toBe(0);
  });

  it("the LAW: a dup with the SAME grade is still selected, never merged or recomputed", () => {
    const a = parseExport(exportFile(1000, 0, 1000, [lrow("A", "S2", 500, "W", 2.0)]));
    const b = parseExport(exportFile(5000, 0, 5000, [lrow("A", "S2", 500, "W", 2.0)]));
    const u = unionExports([a, b]);
    expect(u.ledger).toHaveLength(1);
    expect(u.stats.gradeChanges).toBe(0); // no change, but still counted as a dupe
    expect(u.stats.dupesLedger).toBe(1);
  });
});

describe("union — multi-file merge", () => {
  it("three files union into the distinct-key set, fireMs-sorted", () => {
    const f1 = parseExport(exportFile(100, 0, 100, [lrow("A", "S2", 90, "W", 2)]));
    const f2 = parseExport(exportFile(200, 100, 200, [lrow("A", "S2", 150, "L", -1)]));
    const f3 = parseExport(exportFile(300, 200, 300, [lrow("A", "S2", 250, "O", 0.5)]));
    const u = unionExports([f2, f3, f1]); // out of order
    expect(u.ledger.map((r) => r.fireMs)).toEqual(["90", "150", "250"]); // sorted ascending
    expect(u.stats.rowsInLedger).toBe(3);
    expect(u.stats.rowsOutLedger).toBe(3);
  });
});

describe("union — coverage + gap detection", () => {
  it("contiguous/overlapping windows have NO gaps", () => {
    const a = parseExport(exportFile(1, 0, 5 * DAY, []));
    const b = parseExport(exportFile(2, 4 * DAY, 9 * DAY, [])); // overlaps a
    const cov = coverage([a, b]);
    expect(cov.gaps).toHaveLength(0);
    expect(cov.first).toBe(0);
    expect(cov.last).toBe(9 * DAY);
  });

  it("a missing stretch between windows is reported as a gap with its span", () => {
    const a = parseExport(exportFile(1, 0, 5 * DAY, []));
    const b = parseExport(exportFile(2, 12 * DAY, 15 * DAY, [])); // 7-day gap after a ends
    const cov = coverage([a, b]);
    expect(cov.gaps).toHaveLength(1);
    expect(cov.gaps[0].from).toBe(5 * DAY);
    expect(cov.gaps[0].to).toBe(12 * DAY);
    expect(cov.gaps[0].ms).toBe(7 * DAY);
  });

  it("multiple gaps across three disjoint windows", () => {
    const a = parseExport(exportFile(1, 0, 1 * DAY, []));
    const b = parseExport(exportFile(2, 3 * DAY, 4 * DAY, []));
    const c = parseExport(exportFile(3, 10 * DAY, 11 * DAY, []));
    const cov = coverage([a, b, c]);
    expect(cov.gaps).toHaveLength(2);
    expect(cov.gaps.map((g) => g.ms)).toEqual([2 * DAY, 6 * DAY]);
  });
});

describe("stats — hand-computed fixtures (Tier-A)", () => {
  // S2: 3W (+2,+2,+2), 2L (-1,-1), 1O (+0.5). decided=5, win%=60, netR = 6-2+0.5 = 4.5,
  // avgWin=+2, avgLoss=-1, expectancy = (6-2)/5 = 0.8. n=6.
  const rows = [
    lrow("A", "S2", 10, "W", 2), lrow("A", "S2", 20, "W", 2), lrow("A", "S2", 30, "W", 2),
    lrow("A", "S2", 40, "L", -1), lrow("A", "S2", 50, "L", -1), lrow("A", "S2", 60, "O", 0.5),
  ];
  const f = parseExport(exportFile(1000, 0, 100, rows));
  const u = unionExports([f]);
  const rep = stratNReport(u.ledger);

  it("N, decided, win%, netR, avgWin, avgLoss, expectancy match by hand", () => {
    const s = rep.strategies.S2.overall;
    expect(s.n).toBe(6);
    expect(s.decided).toBe(5);
    expect(s.w).toBe(3); expect(s.l).toBe(2); expect(s.o).toBe(1);
    expect(s.winPct).toBe(60);
    expect(s.netR).toBeCloseTo(4.5, 10);
    expect(s.avgWin).toBeCloseTo(2, 10);
    expect(s.avgLoss).toBeCloseTo(-1, 10);
    expect(s.expectancy).toBeCloseTo(0.8, 10);
  });

  it("an empty grade ('' = ungradeable at export) is EXCLUDED from N", () => {
    const withEdge = parseExport(exportFile(1000, 0, 100, rows.concat([lrow("A", "S2", 70, "", "")])));
    const s = stratNReport(unionExports([withEdge]).ledger).strategies.S2.overall;
    expect(s.n).toBe(6); // the ungradeable row does not count
  });

  it("NOT-MEANINGFUL flags under n=50", () => {
    expect(rep.strategies.S2.notMeaningful).toBe(true); // n=6
    expect(STRAT_N_MIN).toBe(50);
  });

  it("halves split chronologically (odd count -> extra to first half)", () => {
    // 6 rows -> first 3 (all W), second 3 (L,L,O)
    expect(rep.strategies.S2.firstHalf.w).toBe(3);
    expect(rep.strategies.S2.firstHalf.n).toBe(3);
    expect(rep.strategies.S2.secondHalf.l).toBe(2);
    expect(rep.strategies.S2.secondHalf.o).toBe(1);
  });

  it("outlier sensitivity strips the biggest winners", () => {
    // netR 4.5; wins sorted [2,2,2]; -top2 = 4.5-4 = 0.5; -top3 = 4.5-6 = -1.5
    const o = rep.strategies.S2.outlier;
    expect(o.netRminusTop2).toBeCloseTo(0.5, 10);
    expect(o.netRminusTop3).toBeCloseTo(-1.5, 10);
    expect(o.winners).toBe(3);
    expect(o.biggestWinR).toBe(2);
  });
});

describe("S5 — distinct schema handled formally", () => {
  it("S5 rows union on their own key set and produce their own stats", () => {
    // S5: 2W(+2.1,+1.5), 1L(-1), 1O(r=null->0). decided=3, win%=67, netR=2.1+1.5-1+0=2.6
    const s5 = [s5row(10, "W", 2.1), s5row(20, "W", 1.5), s5row(30, "L", -1), s5row(40, "O", "")];
    const f = parseExport(exportFile(1000, 0, 100, [], s5));
    const u = unionExports([f]);
    expect(u.s5).toHaveLength(4);
    const r = s5Report(u.s5);
    expect(r.overall.n).toBe(4);
    expect(r.overall.decided).toBe(3);
    expect(r.overall.w).toBe(2);
    expect(r.overall.winPct).toBeCloseTo(66.667, 2);
    expect(r.overall.netR).toBeCloseTo(2.6, 10);
  });

  it("S5 dupes resolve later-wins independently of the main ledger", () => {
    const early = parseExport(exportFile(1000, 0, 1000, [], [s5row(500, "O", "")]));
    const late = parseExport(exportFile(5000, 0, 5000, [], [s5row(500, "W", 2.0)]));
    const u = unionExports([early, late]);
    expect(u.s5).toHaveLength(1);
    expect(u.s5[0].grade).toBe("W");
    expect(u.stats.dupesS5).toBe(1);
  });

  it("a ledger row and an S5 row with the same fireMs never collide (S5 key is tier=S5)", () => {
    expect(unionKey({ tier: "A", key: "S2", fireMs: 500 })).not.toBe(unionKey({ tier: "S5", key: "S5", fireMs: 500 }));
  });
});

describe("report + round-trip", () => {
  it("renderReport carries IN-SAMPLE HINDSIGHT, union stats, and gap lines", () => {
    const a = parseExport(exportFile(1, 0, 1 * DAY, [lrow("A", "S2", 100, "W", 2)]));
    const b = parseExport(exportFile(2, 10 * DAY, 11 * DAY, [lrow("A", "S2", 10 * DAY + 5, "L", -1)]));
    const u = unionExports([a, b]);
    const cov = coverage([a, b]);
    const text = renderReport(u, cov).join("\n");
    expect(text).toContain("IN-SAMPLE HINDSIGHT");
    expect(text).toContain("GAP 1");
    expect(text).toContain("S5 formal stats");
    expect(text).toMatch(/sTRAT-N on UNIONED data/);
  });

  it("toUnionCsv round-trips: emitted CSV re-parses to the same union", () => {
    const a = parseExport(exportFile(1000, 0, 1000, [lrow("A", "S2", 500, "O", 0)], [s5row(600, "W", 2)]));
    const b = parseExport(exportFile(5000, 0, 5000, [lrow("A", "S2", 500, "W", 2)])); // resolves the O->W
    const u = unionExports([a, b]);
    const cov = coverage([a, b]);
    const csv = toUnionCsv(u, cov);
    const re = parseExport(csv);
    expect(re.ledger).toHaveLength(1);
    expect(re.ledger[0].grade).toBe("W"); // the resolved winner survived the round-trip
    expect(re.s5).toHaveLength(1);
    expect(re.s5[0].grade).toBe("W");
  });
});
