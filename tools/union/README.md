# Offline ledger union

Unions the CSVs produced by the signals indicator's `./eXPORT` command across reloads, so edge
verdicts accumulate over more history than any single walk retains (`history_bars`).

## Produce exports

In Tradovate, set the indicator param **`export_dump = 1`**. It emits `tc-export_<asof-ISO>.csv`
once per load (Blob download; falls back to a copyable console block if the sandbox blocks
downloads — the header line says which path was used). Collect these files in a folder, e.g.
`exports\`.

## Union them

```powershell
node tools/union/union.js --in exports\*.csv --out unioned.csv --report
```

- `--in <path|glob>`  one or more inputs (repeatable; `*`/`?` globs expanded).
- `--out <path>`      write the unioned CSV.
- `--report`          print the sTRAT-N + S5 stats report.
- `--report-out <p>`  also write the report to a file.

## Rules

- Union key is `(tier, strategy, fireMs)`. On a duplicate, the **later** export (larger `asof_ms`)
  wins. The tool **selects** between duplicates — it never recomputes, averages, or alters a grade.
- Grades were frozen at export time by the indicator's own grader. An `O` can become `W/L` in a
  later export as more bars load; that is why later wins.
- Everything is **IN-SAMPLE HINDSIGHT** — a longer sample is still one market period, not a track
  record.

## Files

- `union-core.js` — pure logic (parse, union, coverage/gaps, stats, render). Unit-tested.
- `union.js` — thin CLI wrapper (fs + glob + args).
- `union-core.test.js` — dup resolution, multi-file merge, gap detection, stats vs hand fixtures,
  S5's distinct schema.
