# Shadow Ledger — rules of the paper exam

The Shadow Ledger records **paper calls only**: pre-committed paper trades (entry, stop, plan) graded honestly against
their own logged prices. No real money and no trading connectivity are involved. The point is to find out, not to
feel good.

This document describes the rules the Shadow Ledger code enforces in the Community Edition. The numbers below are the
**example defaults** built into `src/shadow/`. They are not recommendations; change the code if you want different
ones, and keep the tests green.

---

## Sample and verdict

- Any interim read needs a minimum number of graded calls; the final verdict needs a larger, fixed sample or a hard
  deadline, whichever comes first. There is no minimum pace: forcing calls is itself a failure mode.
- A call passes or fails only on its own logged prices, net of a fixed cost model (commission and slippage per side).
- A cumulative-loss kill switch ends the exam early, as a final fail.

## Integrity rules

- Every call is logged **before** its outcome, with a server timestamp: direction, entry, stop (= 1R), planned exit,
  setup tag and reason.
- Calls are **append-only**: the Firestore rules permit create only. An exit is a separate event linked to its call.
  A correction is a later linked event that is shown but does not change the grade: **the first logged exit grades.**
- **Every call grades**, including abandoned ones: a call with no logged exit is graded at its stop (−1R gross).
- When bar data covers a call's day, an exit price outside that day's range is **flagged** for review, never blocked.
- The rules are decided **before** the first call and are not changed by the view that shows the results.
- Paper calls outside the exam (other instruments, ad-hoc practice) are kept apart and never counted in the exam.

## What the outcome means

Decide before the first call what a pass and a fail will mean for you, and write it down. A pass is not permission to
size up; a fail is an answer, not a reason to re-run the same test.
