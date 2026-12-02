// Nonogram solver for nonogram-solver-01-run-20261202 (make.fun, program/v1).
// Reads every /input/<id>/puzzle.txt, writes /output/<id>/solution.txt.
// Method: exact line analysis by a finite automaton DP (forward/backward
// reachability gives, for every cell of a line, whether it can still be
// filled or empty), constraint propagation over all rows and columns to a
// fixed point, then depth-first search that branches on one cell of the
// line with the fewest remaining completions. Deterministic: the search is
// bounded by a fixed node budget (work, never the clock), candidates are
// always tried in the same order, and no randomness is used, so two runs
// write identical bytes. A puzzle the budget cannot finish is answered
// with the propagated partial grid (unknown cells as '.'), which is still
// a well-formed answer.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------- puzzle parsing ----------

interface Puzzle {
  w: number;
  h: number;
  rows: number[][];
  cols: number[][];
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const head = lines[0]!.trim().split(/\s+/).map(Number);
  const w = head[0]!;
  const h = head[1]!;
  const clue = (s: string): number[] => {
    const t = s.trim();
    return t === '0' || t === '' ? [] : t.split(/\s+/).map(Number);
  };
  const rows = lines.slice(1, 1 + h).map(clue);
  const cols = lines.slice(1 + h, 1 + h + w).map(clue);
  return { w, h, rows, cols };
}

// ---------- line automaton ----------
// A state is (block, run): block = index of the block we are in or about to
// start, run = cells of that block already placed (0 = between blocks).
// run === clue[block] means the block is complete and the next cell must be
// empty. The extra state (k, 0) is the terminal "all blocks placed" state.

interface LineMachine {
  states: number; // total state count
  start: number;
  accept: boolean[]; // accept[s] for the position after the last cell
  // trans[s] = [state after placing 0, state after placing 1] or -1
  trans: Int32Array; // 2 per state
  clue: number[];
}

function buildMachine(clue: number[]): LineMachine {
  const k = clue.length;
  // state id: offset[block] + run, run in 0..clue[block]; terminal id last.
  const offset: number[] = [];
  let total = 0;
  for (let j = 0; j < k; j++) {
    offset.push(total);
    total += clue[j]! + 1;
  }
  const terminal = total;
  total += 1;
  const trans = new Int32Array(total * 2).fill(-1);
  const id = (j: number, r: number): number => (j >= k ? terminal : offset[j]! + r);
  for (let j = 0; j < k; j++) {
    const len = clue[j]!;
    // between blocks: empty stays, filled starts the block
    trans[id(j, 0) * 2 + 0] = id(j, 0);
    trans[id(j, 0) * 2 + 1] = id(j, 1);
    // inside a block: must keep filling until it is complete
    for (let r = 1; r < len; r++) trans[id(j, r) * 2 + 1] = id(j, r + 1);
    // block complete: must place an empty separator (or end the line)
    trans[id(j, len) * 2 + 0] = id(j + 1, 0);
  }
  // terminal state: only empties may follow
  trans[terminal * 2 + 0] = terminal;
  const accept = new Array<boolean>(total).fill(false);
  accept[terminal] = true;
  if (k > 0) accept[id(k - 1, clue[k - 1]!)] = true;
  if (k === 0) accept[id(0, 0)] = true;
  return { states: total, start: id(0, 0), accept, trans, clue };
}

// Analyse one line against its current cells (-1 unknown, 0 empty, 1 filled).
// Returns null on contradiction; otherwise the forced array, where
// forced[i] is 0/1 when every completion agrees on cell i (else -1).
function analyseLine(
  m: LineMachine,
  cells: Int8Array,
  scratch: { fwd: Uint8Array; bwd: Uint8Array },
): { forced: Int8Array } | null {
  const n = cells.length;
  const S = m.states;
  const fwd = scratch.fwd;
  const bwd = scratch.bwd;
  // forward reachability: layer i occupies fwd[i*S .. i*S+S)
  fwd.fill(0);
  fwd[m.start] = 1;
  for (let i = 0; i < n; i++) {
    const cur = i * S;
    const nxt = (i + 1) * S;
    const known = cells[i]!;
    let any = false;
    for (let s = 0; s < S; s++) {
      if (!fwd[cur + s]) continue;
      for (let v = 0; v <= 1; v++) {
        if (known !== -1 && known !== v) continue;
        const t = m.trans[s * 2 + v]!;
        if (t >= 0) {
          fwd[nxt + t] = 1;
          any = true;
        }
      }
    }
    if (!any) return null;
  }
  let reachable = false;
  for (let s = 0; s < S; s++) if (fwd[n * S + s] && m.accept[s]) reachable = true;
  if (!reachable) return null;
  // backward reachability from accepting end states
  bwd.fill(0);
  for (let s = 0; s < S; s++) if (m.accept[s]) bwd[n * S + s] = 1;
  for (let i = n - 1; i >= 0; i--) {
    const cur = i * S;
    const nxt = (i + 1) * S;
    const known = cells[i]!;
    for (let s = 0; s < S; s++) {
      if (!fwd[cur + s]) continue;
      for (let v = 0; v <= 1; v++) {
        if (known !== -1 && known !== v) continue;
        const t = m.trans[s * 2 + v]!;
        if (t >= 0 && bwd[nxt + t]) bwd[cur + s] = 1;
      }
    }
  }
  if (!bwd[m.start]) return null;
  // per-cell possibilities
  const forced = new Int8Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const known = cells[i]!;
    let can0 = false;
    let can1 = false;
    for (let s = 0; s < S; s++) {
      if (!fwd[i * S + s] || !bwd[i * S + s]) continue;
      for (let v = 0; v <= 1; v++) {
        if (known !== -1 && known !== v) continue;
        const t = m.trans[s * 2 + v]!;
        if (t >= 0 && bwd[(i + 1) * S + t]) {
          if (v === 0) can0 = true;
          else can1 = true;
        }
      }
    }
    if (!can0 && !can1) return null;
    forced[i] = can0 && can1 ? -1 : can1 ? 1 : 0;
  }
  return { forced };
}

// Count a line's completions (capped at cap+1) and, when there are few,
// enumerate them. Uses its own forward/backward layers (not the shared
// scratch), so it is only run for branch selection, never inside the
// propagation loop.
function countPatterns(
  m: LineMachine,
  cells: Int8Array,
  cap: number,
  collect: Int8Array[] | null,
): number {
  const n = cells.length;
  const S = m.states;
  const fwd = new Uint8Array((n + 1) * S);
  const bwd = new Uint8Array((n + 1) * S);
  fwd[m.start] = 1;
  for (let i = 0; i < n; i++) {
    const known = cells[i]!;
    for (let s = 0; s < S; s++) {
      if (!fwd[i * S + s]) continue;
      for (let v = 0; v <= 1; v++) {
        if (known !== -1 && known !== v) continue;
        const t = m.trans[s * 2 + v]!;
        if (t >= 0) fwd[(i + 1) * S + t] = 1;
      }
    }
  }
  for (let s = 0; s < S; s++) if (m.accept[s]) bwd[n * S + s] = 1;
  for (let i = n - 1; i >= 0; i--) {
    const known = cells[i]!;
    for (let s = 0; s < S; s++) {
      if (!fwd[i * S + s]) continue;
      for (let v = 0; v <= 1; v++) {
        if (known !== -1 && known !== v) continue;
        const t = m.trans[s * 2 + v]!;
        if (t >= 0 && bwd[(i + 1) * S + t]) bwd[i * S + s] = 1;
      }
    }
  }
  if (!bwd[m.start]) return 0;
  // capped counting
  let cnt = new Float64Array(S);
  let nxt = new Float64Array(S);
  cnt[m.start] = 1;
  for (let i = 0; i < n; i++) {
    nxt.fill(0);
    const known = cells[i]!;
    for (let s = 0; s < S; s++) {
      const c = cnt[s]!;
      if (c === 0 || !bwd[i * S + s]) continue;
      for (let v = 0; v <= 1; v++) {
        if (known !== -1 && known !== v) continue;
        const t = m.trans[s * 2 + v]!;
        if (t >= 0 && bwd[(i + 1) * S + t]) nxt[t] = Math.min(cap + 1, nxt[t]! + c);
      }
    }
    [cnt, nxt] = [nxt, cnt];
  }
  let total = 0;
  for (let s = 0; s < S; s++) if (m.accept[s]) total += cnt[s]!;
  total = Math.min(cap + 1, total);
  if (collect !== null && total >= 1 && total <= cap) {
    // walk the layers, choosing only transitions that stay on a
    // forward/backward-reachable path, until `total` patterns are listed
    const pat = new Int8Array(n);
    const walk = (i: number, s: number): void => {
      if (collect.length >= total) return;
      if (i === n) {
        if (m.accept[s]) collect.push(pat.slice());
        return;
      }
      const known = cells[i]!;
      for (let v = 0; v <= 1; v++) {
        if (known !== -1 && known !== v) continue;
        const t = m.trans[s * 2 + v]!;
        if (t >= 0 && bwd[(i + 1) * S + t]) {
          pat[i] = v;
          walk(i + 1, t);
          if (collect.length >= total) return;
        }
      }
    };
    walk(0, m.start);
  }
  return total;
}

// ---------- whole-puzzle propagation + search ----------

class Solver {
  p: Puzzle;
  rowM: LineMachine[];
  colM: LineMachine[];
  scratch: { fwd: Uint8Array; bwd: Uint8Array };
  nodes = 0;
  nodeBudget: number;
  probes = 0;
  probeBudget: number;

  constructor(p: Puzzle, nodeBudget: number, probeBudget: number) {
    this.p = p;
    this.rowM = p.rows.map(buildMachine);
    this.colM = p.cols.map(buildMachine);
    this.probeBudget = probeBudget;
    const maxN = Math.max(p.w, p.h);
    let maxS = 0;
    for (const m of [...this.rowM, ...this.colM]) maxS = Math.max(maxS, m.states);
    this.scratch = {
      fwd: new Uint8Array((maxN + 1) * maxS),
      bwd: new Uint8Array((maxN + 1) * maxS),
    };
    this.nodeBudget = nodeBudget;
  }

  // Propagate in place; false on contradiction. Uses a work queue of lines
  // whose cells changed. With no seeds every line is queued (a fresh grid);
  // with seeds only the lines through the changed cells are queued, which
  // is enough because the grid was already at a fixed point before them.
  propagate(grid: Int8Array, seedRows?: number[], seedCols?: number[]): boolean {
    const { w, h } = this.p;
    const rowQueue: number[] = [];
    const colQueue: number[] = [];
    const inRow = new Uint8Array(h);
    const inCol = new Uint8Array(w);
    if (seedRows === undefined && seedCols === undefined) {
      for (let y = 0; y < h; y++) {
        rowQueue.push(y);
        inRow[y] = 1;
      }
      for (let x = 0; x < w; x++) {
        colQueue.push(x);
        inCol[x] = 1;
      }
    } else {
      for (const y of seedRows ?? []) {
        rowQueue.push(y);
        inRow[y] = 1;
      }
      for (const x of seedCols ?? []) {
        colQueue.push(x);
        inCol[x] = 1;
      }
    }
    const line = new Int8Array(Math.max(w, h));
    while (rowQueue.length > 0 || colQueue.length > 0) {
      while (rowQueue.length > 0) {
        const y = rowQueue.pop()!;
        inRow[y] = 0;
        for (let x = 0; x < w; x++) line[x] = grid[y * w + x]!;
        const r = analyseLine(this.rowM[y]!, line.subarray(0, w), this.scratch);
        if (r === null) return false;
        for (let x = 0; x < w; x++) {
          const f = r.forced[x]!;
          if (f !== -1 && grid[y * w + x] === -1) {
            grid[y * w + x] = f;
            if (!inCol[x]) {
              colQueue.push(x);
              inCol[x] = 1;
            }
          }
        }
      }
      while (colQueue.length > 0) {
        const x = colQueue.pop()!;
        inCol[x] = 0;
        for (let y = 0; y < h; y++) line[y] = grid[y * w + x]!;
        const r = analyseLine(this.colM[x]!, line.subarray(0, h), this.scratch);
        if (r === null) return false;
        for (let y = 0; y < h; y++) {
          const f = r.forced[y]!;
          if (f !== -1 && grid[y * w + x] === -1) {
            grid[y * w + x] = f;
            if (!inRow[y]) {
              rowQueue.push(y);
              inRow[y] = 1;
            }
          }
        }
      }
    }
    return true;
  }

  // Pick a branching cell: an unknown cell of the row or column with the
  // fewest unknown cells left (the most constrained line), choosing the
  // unknown nearest the middle of that line so a guess splits it roughly
  // in half. Returns a cell index, or -1 when the grid is complete.
  branchCell(grid: Int8Array): number {
    const { w, h } = this.p;
    let bestUnknowns = Infinity;
    let bestCell = -1;
    for (let y = 0; y < h; y++) {
      let unknowns = 0;
      let mid = -1;
      for (let x = 0; x < w; x++) {
        if (grid[y * w + x] === -1) {
          unknowns++;
          if (Math.abs(x - w / 2) < Math.abs((mid % w) - w / 2) || mid < 0) {
            if (mid < 0 || Math.abs(x - w / 2) <= Math.abs((mid % w) - w / 2)) mid = y * w + x;
          }
        }
      }
      if (unknowns > 0 && unknowns < bestUnknowns) {
        bestUnknowns = unknowns;
        bestCell = mid;
      }
    }
    for (let x = 0; x < w; x++) {
      let unknowns = 0;
      let mid = -1;
      for (let y = 0; y < h; y++) {
        if (grid[y * w + x] === -1) {
          unknowns++;
          if (mid < 0 || Math.abs(y - h / 2) <= Math.abs(((mid / w) | 0) - h / 2)) mid = y * w + x;
        }
      }
      if (unknowns > 0 && unknowns < bestUnknowns) {
        bestUnknowns = unknowns;
        bestCell = mid;
      }
    }
    return bestCell;
  }

  // Probing: try each unknown cell with each value on a copy; a value whose
  // copy contradicts rules that value out, and the opposite is set in the
  // grid itself (then propagated). Repeats while a pass still fixes cells.
  // Bounded by the shared probe budget; when it runs out, probing stops
  // and plain search continues. False on contradiction.
  probe(grid: Int8Array): boolean {
    const { w } = this.p;
    for (;;) {
      let changed = false;
      const unknowns: number[] = [];
      for (let i = 0; i < grid.length; i++) if (grid[i] === -1) unknowns.push(i);
      if (unknowns.length === 0) return true;
      for (const cell of unknowns) {
        if (grid[cell] !== -1) continue;
        if (this.probes >= this.probeBudget) return true;
        const cy = (cell / w) | 0;
        const cx = cell % w;
        const trials: (Int8Array | null)[] = [];
        for (const v of [1, 0]) {
          const trial = grid.slice();
          trial[cell] = v;
          this.probes++;
          trials.push(this.propagate(trial, [cy], [cx]) ? trial : null);
          if (this.probes >= this.probeBudget) break;
        }
        const t1 = trials[0] ?? null;
        const t0 = trials[1] ?? null;
        if (trials.length === 2 && t1 === null && t0 === null) return false;
        if (trials.length === 2 && (t1 === null || t0 === null)) {
          // one value contradicts: the other is forced
          const forced = t1 === null ? 0 : 1;
          grid[cell] = forced;
          if (!this.propagate(grid, [cy], [cx])) return false;
          changed = true;
          continue;
        }
        if (trials.length === 2 && t1 !== null && t0 !== null) {
          // a trial that solved the puzzle outright is the answer
          if (this.complete(t1)) {
            grid.set(t1);
            return true;
          }
          if (this.complete(t0)) {
            grid.set(t0);
            return true;
          }
          // agreement harvesting: a cell both trials settle the same way
          // holds that value under either assumption, so it is forced
          const seedR = new Set<number>();
          const seedC = new Set<number>();
          for (let i = 0; i < grid.length; i++) {
            if (grid[i] === -1 && t1[i] !== -1 && t1[i] === t0[i]) {
              grid[i] = t1[i]!;
              seedR.add((i / w) | 0);
              seedC.add(i % w);
              changed = true;
            }
          }
          if (seedR.size > 0) {
            if (!this.propagate(grid, [...seedR], [...seedC])) return false;
            if (this.complete(grid)) return true;
          }
        }
      }
      if (!changed) return true;
    }
  }

  complete(grid: Int8Array): boolean {
    for (let i = 0; i < grid.length; i++) if (grid[i] === -1) return false;
    return true;
  }

  search(grid: Int8Array, seedRows?: number[], seedCols?: number[]): Int8Array | null {
    if (this.nodes >= this.nodeBudget) return null;
    this.nodes++;
    if (!this.propagate(grid, seedRows, seedCols)) return null;
    if (this.complete(grid)) return grid;
    if (!this.probe(grid)) return null;
    if (this.complete(grid)) return grid;
    // Branch on the line with the fewest completions (capped count). When
    // that count is small, branch over the line's whole patterns; otherwise
    // branch on one cell of that line.
    const { w, h } = this.p;
    const line = new Int8Array(Math.max(w, h));
    let bestCount = Infinity;
    let bestIsRow = true;
    let bestIndex = -1;
    let bestCell = -1;
    for (let y = 0; y < h; y++) {
      let unknowns = 0;
      let mid = -1;
      let midDist = Infinity;
      for (let x = 0; x < w; x++) {
        line[x] = grid[y * w + x]!;
        if (line[x] === -1) {
          unknowns++;
          const d = Math.abs(x - w / 2);
          if (d < midDist) {
            midDist = d;
            mid = y * w + x;
          }
        }
      }
      if (unknowns === 0) continue;
      const c = countPatterns(this.rowM[y]!, line.subarray(0, w), 24, null);
      if (c === 0) return null;
      if (c < bestCount) {
        bestCount = c;
        bestIsRow = true;
        bestIndex = y;
        bestCell = mid;
      }
    }
    for (let x = 0; x < w; x++) {
      let unknowns = 0;
      let mid = -1;
      let midDist = Infinity;
      for (let y = 0; y < h; y++) {
        line[y] = grid[y * w + x]!;
        if (line[y] === -1) {
          unknowns++;
          const d = Math.abs(y - h / 2);
          if (d < midDist) {
            midDist = d;
            mid = y * w + x;
          }
        }
      }
      if (unknowns === 0) continue;
      const c = countPatterns(this.colM[x]!, line.subarray(0, h), 24, null);
      if (c === 0) return null;
      if (c < bestCount) {
        bestCount = c;
        bestIsRow = false;
        bestIndex = x;
        bestCell = mid;
      }
    }
    if (bestIndex < 0) return null;
    if (bestCount <= 24) {
      // pattern branching over the chosen line
      const patterns: Int8Array[] = [];
      if (bestIsRow) {
        for (let x = 0; x < w; x++) line[x] = grid[bestIndex * w + x]!;
        countPatterns(this.rowM[bestIndex]!, line.subarray(0, w), 24, patterns);
      } else {
        for (let y = 0; y < h; y++) line[y] = grid[y * w + bestIndex]!;
        countPatterns(this.colM[bestIndex]!, line.subarray(0, h), 24, patterns);
      }
      for (const pat of patterns) {
        const trial = grid.slice();
        const seedR: number[] = [];
        const seedC: number[] = [];
        if (bestIsRow) {
          for (let x = 0; x < w; x++) trial[bestIndex * w + x] = pat[x]!;
          seedR.push(bestIndex);
          for (let x = 0; x < w; x++) seedC.push(x);
        } else {
          for (let y = 0; y < h; y++) trial[y * w + bestIndex] = pat[y]!;
          seedC.push(bestIndex);
          for (let y = 0; y < h; y++) seedR.push(y);
        }
        const got = this.search(trial, seedR, seedC);
        if (got !== null) return got;
        if (this.nodes >= this.nodeBudget) return null;
      }
      return null;
    }
    const cy = (bestCell / w) | 0;
    const cx = bestCell % w;
    for (const v of [1, 0]) {
      const trial = grid.slice();
      trial[bestCell] = v;
      const got = this.search(trial, [cy], [cx]);
      if (got !== null) return got;
      if (this.nodes >= this.nodeBudget) return null;
    }
    return null;
  }

  solve(): Int8Array {
    const grid = new Int8Array(this.p.w * this.p.h).fill(-1);
    const got = this.search(grid);
    if (got !== null) return got;
    // Budget exhausted or (impossibly for a drawn puzzle) no solution:
    // answer with a fresh propagation so the output stays well formed.
    const partial = new Int8Array(this.p.w * this.p.h).fill(-1);
    this.propagate(partial);
    return partial;
  }
}

// ---------- driver ----------
// Deterministic per-puzzle node budgets by area: small puzzles get a modest
// budget, the large ones share the bulk. Budgets are fixed numbers, so the
// work of a run depends only on the input set.
function budgetFor(w: number, h: number): { nodes: number; probes: number } {
  const area = w * h;
  if (area <= 900) return { nodes: 4000, probes: 8000 };
  if (area <= 2500) return { nodes: 8000, probes: 30000 };
  return { nodes: 800, probes: 3000 };
}

function main(): void {
  const ids = readdirSync(INPUT_DIR).sort();
  for (const id of ids) {
    const text = readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8');
    const p = parsePuzzle(text);
    const b = budgetFor(p.w, p.h);
    const solver = new Solver(p, b.nodes, b.probes);
    const grid = solver.solve();
    const out: string[] = [];
    for (let y = 0; y < p.h; y++) {
      let row = '';
      for (let x = 0; x < p.w; x++) row += grid[y * p.w + x] === 1 ? '#' : '.';
      out.push(row);
    }
    mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
    writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), out.join('\n') + '\n');
  }
}

main();
