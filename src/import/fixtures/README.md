# V2.3 import fixtures — SYNTHETIC values in AUTHENTIC formats

Every file here is invented (account `SimSynthetic1`, synthetic ids, synthetic prices). The FORMAT of each — header
line verbatim, column order, trailing comma, money/time notation — copies an authentic export documented in
`docs/cockpit2/V2_3_IMPORT_RESEARCH.md` (sources and dates there). No real or third-party trading data is committed.

All three files describe the SAME activity (MES Dec 2026, Nov 2 2026, New York time):
- 10:00 buy 1 @ 6000.00, 10:01 buy 2 @ 6001.00, 10:05 sell 3 @ 6004.00 (scale-in, one exit)
- 11:00 sell 1 @ 6010.00, 11:02 buy 1 @ 6008.00 (short)
- 13:00 buy 1 @ 6012.00, 13:03 sell 1 @ 6011.00 (a loss)
Commission $0.62 per contract per side (10 contract-sides). Gross $55.00 (= 20 + 30 + 10 - 5), commissions $6.20,
net $48.80 (the Trades file's final Cum. net profit).
