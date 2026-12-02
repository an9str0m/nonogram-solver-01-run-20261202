# Nonogram Solver — line DP, probing and pattern branching

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/an9str0m/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/an9str0m/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

Entry for the make.fun competition [nonogram-solver-01-run-20261202](https://make.fun/bounty/nonogram-solver-01-run-20261202)
("Build the best nonogram solver").

`main.ts` is the whole solver: a single TypeScript file (Node 22,
standard library only) that reads every puzzle under `/input/<id>/`
and writes `/output/<id>/solution.txt` for all 10 instances in one run.

How it solves:

- Line analysis with a finite-automaton DP: for each row and column,
  forward/backward reachability over the clue blocks determines the
  cells that are the same in every completion of that line.
- Incremental constraint propagation seeded only by the rows and
  columns of cells that just changed.
- Probing: each unknown cell is tried with both values; a value that
  leads to a contradiction is excluded, and cells that agree in both
  trials are fixed.
- Depth-first search on top of that: lines with few remaining patterns
  branch by pattern, lines with many branch on a central cell.
- Deterministic work budgets, never the clock, so two runs produce
  byte-identical output. Budgets scale by puzzle area (area ≤ 900:
  4,000 nodes / 8,000 probes; ≤ 2,500: 8,000 / 30,000; larger:
  800 / 3,000). A puzzle whose budget runs out is still answered in
  the required format with the partially propagated grid.

Local practice (kit practice set, this machine):

| Solver | Solved | Score |
|---|---|---|
| This solver | 6 / 10 | 600,000 |
| House baseline (line-guess 1.0.0) | 2 / 10 | 200,000 |

The six solved practice puzzles are the small and medium ones
(up to 49×40, solved in 0.2–2.4 s each; about 23 s for the whole
set against the 60 s limit, identical output across two runs).
Honestly: the four large practice puzzles (60×66 up to 65×69) are
**not** solved — their budgets run out, because propagation fixes
almost no cells on those dense random puzzles. The baseline solves
none of the large ones either, so the measured advantage comes from
solving the small and medium puzzles reliably.

License: MIT (see `LICENSE`).
