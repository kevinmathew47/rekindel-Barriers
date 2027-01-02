/*
 * Rules engine and bot for "Carry the Flame".
 *
 * Everything lives inside one factory function so the page can run it in a Web Worker
 * (its source text is turned into a blob) and Node can require() it for tests.
 *
 * Board: 9x9 cells, index = row * 9 + col, row 0 at the top.
 * Player 0 starts at the bottom (row 8) and must reach row 0. Player 1 starts at the top and must reach row 8.
 * Moves are integers: 0..80 = move the flame to that cell, 100..163 = horizontal barrier, 164..227 = vertical barrier.
 * A barrier slot is row * 8 + col on the 8x8 grid of corner points.
 */
function createEngine() {
  const N = 81, INF = 255;
  const STEP = [-9, 1, 9, -1]; // up, right, down, left
  const GOAL = [0, 8];

  // ---------- position ----------
  const pos = [76, 4], left = [10, 10];
  const slot = new Uint8Array(64);          // 0 empty, 1 horizontal, 2 vertical
  const wall = new Uint8Array(N * 4);       // 1 = this side of the cell is closed
  let turn = 0;

  // hashing
  let seed = 20270126;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed | 0; };
  const table = n => Int32Array.from({ length: n }, rnd);
  const Z1 = table(162 + 128 + 22 + 1), Z2 = table(162 + 128 + 22 + 1);
  let h1 = 0, h2 = 0;
  const flip = i => { h1 ^= Z1[i]; h2 ^= Z2[i]; };

  function closeEdges() {
    wall.fill(0);
    for (let c = 0; c < 9; c++) { wall[c * 4] = 1; wall[(72 + c) * 4 + 2] = 1; }
    for (let r = 0; r < 9; r++) { wall[(r * 9) * 4 + 3] = 1; wall[(r * 9 + 8) * 4 + 1] = 1; }
  }
  function rehash() {
    h1 = h2 = 0;
    flip(pos[0]); flip(81 + pos[1]);
    for (let s = 0; s < 64; s++) if (slot[s]) flip(162 + (slot[s] - 1) * 64 + s);
    flip(290 + left[0]); flip(301 + left[1]);
    if (turn) flip(312);
  }
  function load(state) {
    pos[0] = state.pos[0]; pos[1] = state.pos[1];
    left[0] = state.left[0]; left[1] = state.left[1];
    turn = state.turn; slot.fill(0); closeEdges();
    for (const m of state.walls) setWall(m, 1);
    rehash();
    fillDist(0, D[0][0]); fillDist(1, D[0][1]);
  }

  function setWall(m, on) {
    const v = m >= 164, s = m - (v ? 164 : 100), r = s >> 3, c = s & 7, a = r * 9 + c;
    slot[s] = on ? (v ? 2 : 1) : 0;
    if (v) { wall[a * 4 + 1] = wall[(a + 1) * 4 + 3] = wall[(a + 9) * 4 + 1] = wall[(a + 10) * 4 + 3] = on; }
    else { wall[a * 4 + 2] = wall[(a + 9) * 4] = wall[(a + 1) * 4 + 2] = wall[(a + 10) * 4] = on; }
  }
  // does the barrier fit (no overlap, no crossing)? Path rule is checked separately.
  function fits(m) {
    const v = m >= 164, s = m - (v ? 164 : 100), r = s >> 3, c = s & 7;
    if (slot[s]) return false;
    if (v) return !(r > 0 && slot[s - 8] === 2) && !(r < 7 && slot[s + 8] === 2);
    return !(c > 0 && slot[s - 1] === 1) && !(c < 7 && slot[s + 1] === 1);
  }

  // ---------- distances ----------
  const MAXPLY = 64;
  const D = Array.from({ length: MAXPLY + 2 }, () => [new Uint8Array(N), new Uint8Array(N)]);
  const queue = new Uint8Array(N);
  function fillDist(p, out) {
    out.fill(INF);
    let head = 0, tail = 0;
    for (let c = 0, g = GOAL[p] * 9; c < 9; c++) { out[g + c] = 0; queue[tail++] = g + c; }
    while (head < tail) {
      const a = queue[head++], n = out[a] + 1, w = a * 4;
      if (!wall[w] && out[a - 9] === INF) { out[a - 9] = n; queue[tail++] = a - 9; }
      if (!wall[w + 1] && out[a + 1] === INF) { out[a + 1] = n; queue[tail++] = a + 1; }
      if (!wall[w + 2] && out[a + 9] === INF) { out[a + 9] = n; queue[tail++] = a + 9; }
      if (!wall[w + 3] && out[a - 1] === INF) { out[a - 1] = n; queue[tail++] = a - 1; }
    }
  }
  // After a barrier went up, does every cell beside it still have a neighbour one step nearer the goal?
  // If so no distance changed and the flood fill can be skipped.
  function supported(d, a) {
    const n = d[a] - 1, w = a * 4;
    if (d[a] === 0 || d[a] === INF) return true;
    return (!wall[w] && d[a - 9] === n) || (!wall[w + 1] && d[a + 1] === n) ||
           (!wall[w + 2] && d[a + 9] === n) || (!wall[w + 3] && d[a - 1] === n);
  }
  function distAfterWall(m, from, to) {
    const s = m - (m >= 164 ? 164 : 100), a = (s >> 3) * 9 + (s & 7);
    for (let p = 0; p < 2; p++) {
      const d = from[p];
      if (supported(d, a) && supported(d, a + 1) && supported(d, a + 9) && supported(d, a + 10)) to[p].set(d);
      else fillDist(p, to[p]);
    }
    return to[0][pos[0]] !== INF && to[1][pos[1]] !== INF;
  }

  // ---------- move generation ----------
  function steps(p, out) {
    const a = pos[p], o = pos[1 - p];
    let n = 0;
    for (let k = 0; k < 4; k++) {
      if (wall[a * 4 + k]) continue;
      const b = a + STEP[k];
      if (b !== o) { out[n++] = b; continue; }
      if (!wall[b * 4 + k]) { out[n++] = b + STEP[k]; continue; }       // leap straight over
      for (const j of [(k + 1) & 3, (k + 3) & 3]) if (!wall[b * 4 + j]) out[n++] = b + STEP[j]; // or slip past
    }
    return n;
  }
  const tmp = [new Uint8Array(N), new Uint8Array(N)], base = [new Uint8Array(N), new Uint8Array(N)];
  function wallLegal(m) {
    if (!left[turn] || !fits(m)) return false;
    fillDist(0, base[0]); fillDist(1, base[1]);
    setWall(m, 1);
    const ok = distAfterWall(m, base, tmp);
    setWall(m, 0);
    return ok;
  }
  function legalMoves() {
    const buf = [], n = steps(turn, buf), out = buf.slice(0, n);
    for (let m = 100; m < 228; m++) if (wallLegal(m)) out.push(m);
    return out;
  }

  // ---------- search ----------
  const W = { wall: 130, curve: 0.7, own: 100, tempo: 45, race: 420, repeat: 150, back: 1, cap: 0 };
  const hand = new Float64Array(11);                                 // worth of holding n barriers
  const weigh = () => { for (let n = 1; n < 11; n++) hand[n] = W.wall * 10 * Math.pow(n / 10, W.curve); };
  function evaluate(me, d) {
    const op = 1 - me, dm = d[me][pos[me]], dop = d[op][pos[op]], wm = left[me], wo = left[op];
    let v = (dop - dm) * W.own + W.tempo + hand[W.cap ? Math.min(wm, dop + W.cap) : wm] - hand[W.cap ? Math.min(wo, dm + W.cap) : wo];
    if (!wo && dm <= dop) v += W.race - dm * 8;                       // they can no longer slow me down
    if (!wm && dop < dm) v -= W.race - dop * 8;
    return Math.round(v);
  }

  const BITS = 20, SIZE = 1 << BITS, MASK = SIZE - 1;
  const tKey = new Int32Array(SIZE), tMove = new Uint8Array(SIZE), tDepth = new Int8Array(SIZE),
        tFlag = new Uint8Array(SIZE), tVal = new Int16Array(SIZE);
  const hist = [new Int32Array(256), new Int32Array(256)];
  const killer = new Uint8Array(MAXPLY * 2);
  const listM = Array.from({ length: MAXPLY }, () => new Uint8Array(256));
  const listS = Array.from({ length: MAXPLY }, () => new Int32Array(256));
  // from0/from1: where player p stepped from last, or 255 once any barrier has gone up since.
  // Stepping straight back there undoes a turn for nothing, so the search never plans on it.
  const from0 = new Uint8Array(MAXPLY + 1).fill(255), from1 = new Uint8Array(MAXPLY + 1).fill(255);
  function track(m, me, ply) {
    if (m > 80) { from0[ply + 1] = from1[ply + 1] = 255; return; }
    from0[ply + 1] = me ? from0[ply] : pos[0];
    from1[ply + 1] = me ? pos[1] : from1[ply];
  }
  const mark = new Uint32Array(256); let stamp = 0;
  const WIN = 20000;
  let nodes = 0, deadline = 0, seen = new Map();
  const STOP = { stop: true };
  const now = typeof performance !== 'undefined' ? () => performance.now() : () => Date.now();

  // the (up to two) barriers that would close side k of cell a
  function closers(a, k, add, score) {
    const r = (a / 9) | 0, c = a % 9;
    if (k === 0 || k === 2) {
      const row = k === 0 ? r - 1 : r;
      if (row < 0 || row > 7) return;
      if (c < 8) add(100 + row * 8 + c, score);
      if (c > 0) add(100 + row * 8 + c - 1, score);
    } else {
      const col = k === 3 ? c - 1 : c;
      if (col < 0 || col > 7) return;
      if (r < 8) add(164 + r * 8 + col, score);
      if (r > 0) add(164 + (r - 1) * 8 + col, score);
    }
  }

  function generate(me, ply, d, ttMove, broad) {
    const op = 1 - me, M = listM[ply], S = listS[ply], H = hist[me];
    let n = 0;
    const k1 = killer[ply * 2], k2 = killer[ply * 2 + 1];
    const here = d[me][pos[me]];
    const buf = [], cnt = steps(me, buf);
    for (let i = 0; i < cnt; i++) {
      const b = buf[i];
      M[n] = b;
      S[n++] = b === ttMove ? 1e9 : 40000 + (here - d[me][b]) * 30000 + H[b];
    }
    if (left[me]) {
      stamp++;
      const add = (m, sc) => {
        if (mark[m] === stamp || !fits(m)) return;
        mark[m] = stamp;
        M[n] = m;
        S[n++] = m === ttMove ? 1e9 : (m === k1 || m === k2 ? 60000 : sc) + H[m];
      };
      // walk the opponent's shortest route: only barriers across it can lengthen it
      let a = pos[op];
      const dd = d[op];
      for (let i = 0; dd[a] > 0; i++) {
        let k = 0;
        while (k < 4 && (wall[a * 4 + k] || dd[a + STEP[k]] !== dd[a] - 1)) k++;
        if (k > 3) break;
        closers(a, k, add, 45000 - i * 900);
        a += STEP[k];
      }
      if (broad) {
        // shaping barriers: beside either player, or joined on to a barrier already on the board
        for (let s = 0; s < 64; s++) {
          const r = s >> 3, c = s & 7;
          let near = false;
          for (let p = 0; p < 2 && !near; p++) {
            const pr = (pos[p] / 9) | 0, pc = pos[p] % 9;
            near = r >= pr - 3 && r <= pr + 2 && c >= pc - 3 && c <= pc + 2;
          }
          if (!near) for (let i = Math.max(0, r - 1); i <= Math.min(7, r + 1) && !near; i++)
            for (let j = Math.max(0, c - 2); j <= Math.min(7, c + 2); j++) if (slot[i * 8 + j]) { near = true; break; }
          if (near) { add(100 + s, 1000); add(164 + s, 1000); }
        }
      }
    }
    return n;
  }

  function play(m, me) {
    if (m < 81) { flip(me * 81 + pos[me]); pos[me] = m; flip(me * 81 + m); }
    else {
      setWall(m, 1);
      flip(162 + (m - 100));
      flip(290 + me * 11 + left[me]); left[me]--; flip(290 + me * 11 + left[me]);
    }
    flip(312);
  }
  function undo(m, me, was) {
    if (m < 81) { flip(me * 81 + pos[me]); pos[me] = was; flip(me * 81 + was); }
    else {
      setWall(m, 0);
      flip(162 + (m - 100));
      flip(290 + me * 11 + left[me]); left[me]++; flip(290 + me * 11 + left[me]);
    }
    flip(312);
  }

  function search(me, depth, alpha, beta, ply, d) {
    if ((++nodes & 1023) === 0 && now() > deadline) throw STOP;
    if (depth <= 0 || ply >= MAXPLY - 1) return evaluate(me, d);

    const at = h1 & MASK, a0 = alpha;
    let ttMove = 255;
    if (tKey[at] === h2 && tDepth[at] > 0) {
      ttMove = tMove[at];
      if (tDepth[at] >= depth) {
        let v = tVal[at];
        if (v > WIN - 200) v -= ply; else if (v < 200 - WIN) v += ply;   // wins are stored as distance from here
        if (tFlag[at] === 0 || (tFlag[at] === 1 && v >= beta) || (tFlag[at] === 2 && v <= alpha)) return v;
      }
    }
    const M = listM[ply], S = listS[ply], n = generate(me, ply, d, ttMove, ply < 2);
    const was = pos[me];
    let best = -32000, bestMove = 255, tried = 0;
    for (let i = 0; i < n; i++) {
      let j = i;
      for (let q = i + 1; q < n; q++) if (S[q] > S[j]) j = q;
      const m = M[j]; M[j] = M[i]; S[j] = S[i];
      let v;
      if (m < 81 && ((m / 9) | 0) === GOAL[me]) v = WIN - ply;
      else {
        if (W.back && tried && m === (me ? from1 : from0)[ply]) continue;
        track(m, me, ply);
        play(m, me);
        let dn = d;
        if (m > 80) {
          dn = D[ply + 1];
          if (!distAfterWall(m, d, dn)) { undo(m, me, was); continue; }
        }
        try {
          // late moves get a shallower first look
          const cut = tried > 14 ? 2 : tried > 4 ? 1 : 0;
          if (tried && depth > 2 && cut) {
            v = -search(1 - me, depth - 1 - cut, -alpha - 1, -alpha, ply + 1, dn);
            if (v > alpha) v = -search(1 - me, depth - 1, -beta, -alpha, ply + 1, dn);
          } else if (tried) {
            v = -search(1 - me, depth - 1, -alpha - 1, -alpha, ply + 1, dn);
            if (v > alpha && v < beta) v = -search(1 - me, depth - 1, -beta, -alpha, ply + 1, dn);
          } else v = -search(1 - me, depth - 1, -beta, -alpha, ply + 1, dn);
        } finally { undo(m, me, was); }
      }
      tried++;
      if (v > best) { best = v; bestMove = m; }
      if (v > alpha) alpha = v;
      if (alpha >= beta) {
        hist[me][m] = Math.min(20000, hist[me][m] + depth * depth);
        if (m > 80 && killer[ply * 2] !== m) { killer[ply * 2 + 1] = killer[ply * 2]; killer[ply * 2] = m; }
        break;
      }
    }
    if (!tried) return evaluate(me, d);
    tKey[at] = h2; tMove[at] = bestMove; tDepth[at] = Math.min(depth, 100);
    tVal[at] = best > WIN - 200 ? best + ply : best < 200 - WIN ? best - ply : best; tFlag[at] = best >= beta ? 1 : best <= a0 ? 2 : 0;
    return best;
  }

  /*
   * Pick a move. state = {pos, left, walls, turn}, opts = {ms, maxDepth, history: [keys of earlier positions], jitter}
   */
  function think(state, opts = {}) {
    load(state);
    const me = turn, was = pos[me], ms = opts.ms || 1500, maxDepth = opts.maxDepth || 40;
    deadline = now() + ms; nodes = 0; weigh();
    tKey.fill(0); tDepth.fill(0); killer.fill(255); hist[0].fill(0); hist[1].fill(0);
    seen = new Map(); for (const k of opts.history || []) seen.set(k, (seen.get(k) || 0) + 1);

    from0[0] = from1[0] = 255;
    if (opts.cameFrom) { from0[0] = opts.cameFrom[0]; from1[0] = opts.cameFrom[1]; }
    const n = generate(me, 0, D[0], 255, true);
    let roots = [];
    for (let i = 0; i < n; i++) {
      const m = listM[0][i];
      if (m < 81 && ((m / 9) | 0) === GOAL[me]) return { move: m, score: WIN, depth: 1, nodes };
      play(m, me);
      const ok = m < 81 || distAfterWall(m, D[0], D[1]);
      const again = seen.get(key()) || 0;                  // going round in circles is never progress
      undo(m, me, was);
      if (ok) roots.push({ m, s: listS[0][i], fix: -again * W.repeat - (W.back && m === (me ? from1 : from0)[0] ? 400 : 0) + (opts.jitter ? Math.random() * opts.jitter : 0) });
    }
    roots.sort((a, b) => b.s - a.s);
    let best = roots[0].m, bestScore = 0, reached = 0;
    try {
      for (let depth = 1; depth <= maxDepth; depth++) {
        let alpha = -32000, top = null;
        for (let i = 0; i < roots.length; i++) {
          const R = roots[i];
          track(R.m, me, 0);
          play(R.m, me);
          let dn = D[0];
          if (R.m > 80) { dn = D[1]; distAfterWall(R.m, D[0], dn); }
          let v;
          try {
            const lo = Math.floor(alpha - R.fix);
            if (i === 0) v = -search(1 - me, depth - 1, -32000, 32000, 1, dn);
            else {
              const cut = depth > 3 && i > 10 ? 1 : 0;
              v = -search(1 - me, depth - 1 - cut, -lo - 1, -lo, 1, dn);
              if (v > lo) v = -search(1 - me, depth - 1, -32000, -lo, 1, dn);
            }
          } finally { undo(R.m, me, was); }
          R.s = i === 0 || v + R.fix > alpha ? v + R.fix : -31000 - i;   // failed low: keep the old order
          if (R.s > alpha) { alpha = R.s; top = R; if (i > 0 || depth === 1) best = R.m; }
        }
        best = top.m; bestScore = alpha; reached = depth;
        roots.sort((a, b) => b.s - a.s);
        if (Math.abs(alpha) > WIN - 200) break;            // forced result found
        if (now() > deadline - ms * 0.45) break;           // the next depth would not finish
      }
    } catch (e) { if (e !== STOP) throw e; load(state); }
    return { move: best, score: Math.round(bestScore), depth: reached, nodes };
  }
  // How much worse is this move than the best one at a quick glance? Used to check that a claimed game is real.
  function slip(state, m) {
    const best = think(state, { ms: 5000, maxDepth: 2 }).score;
    load(state); tDepth.fill(0); tKey.fill(0); from0[0] = from1[0] = 255; deadline = now() + 5000;
    const me = turn;
    if (m < 81 && ((m / 9) | 0) === GOAL[me]) return 0;
    track(m, me, 0); play(m, me);
    let d = D[0]; if (m > 80) { d = D[1]; distAfterWall(m, D[0], d); }
    return Math.min(2000, Math.max(0, best + search(1 - me, 1, -32000, 32000, 1, d)));
  }
  const key = () => h1 + ':' + h2;

  /*
   * The easy opponent: blocks the player's route and races for home, but never gets far ahead on its own.
   * After PATIENCE moves it stops holding back, so a player who dawdles still loses.
   * The same salt and moves always give the same reply, so the server can confirm a claimed game move by move.
   */
  const PATIENCE = 60;
  function easy(state, moves, salt) {
    let x = 2166136261;
    for (const ch of salt + ':' + moves.join()) x = Math.imul(x ^ ch.charCodeAt(0), 16777619);
    const roll = () => { x = Math.imul(x ^ (x >>> 15), 2246822519) + 1831565813 | 0; return ((x ^ (x >>> 13)) >>> 0) / 4294967296; };
    roll();
    const came = cameFrom(0, moves);
    load(state);
    const me = turn, op = 1 - me, mine = D[0][me], here = mine[pos[me]], far = D[0][op][pos[op]], buf = [], n = steps(me, buf);
    const walk = buf.slice(0, n).map(m => [mine[m] + (m === came[me] ? .6 : 0) + roll() * .3, m]).sort((a, b) => a[0] - b[0]);
    const ahead = walk[0][1], left0 = left[me];
    if (((ahead / 9) | 0) === GOAL[me] || moves.length > PATIENCE) return ahead;
    if (here - 1 > far && roll() < .5) return ahead;                   // not ahead, so free to run; otherwise it blocks
    const block = [], shape = [], pr = (pos[op] / 9) | 0, pc = pos[op] % 9;
    if (left0) for (const m of legalMoves()) if (m > 80) {
      load(state); setWall(m, 1); distAfterWall(m, D[0], tmp);
      const cost = tmp[op][pos[op]] - far, s = m - (m >= 164 ? 164 : 100), r = s >> 3, c = s & 7;
      if (tmp[me][pos[me]] > here || Math.abs(r + .5 - pr) > 3 || Math.abs(c + .5 - pc) > 2.5) continue;
      if (cost === 1 || cost === 2) block.push(m, ...(cost === 1 ? [m] : [])); else if (!cost && (op ? r >= pr : r < pr)) shape.push(m);
    }
    const pick = list => list[(roll() * list.length) | 0], side = walk.find(w => w[0] >= here && w[0] < here + .5), dice = roll();
    if (block.length && dice < .75) return pick(block);
    if (side && dice < .9) return side[1];
    if (shape.length) return pick(shape);
    return side ? side[1] : block.length ? pick(block) : walk[walk.length - 1][1];
  }

  // ---------- public helpers used by the page ----------
  const start = first => ({ pos: [76, 4], left: [10, 10], walls: [], turn: first || 0 });
  function apply(state, m) {
    const s = { pos: state.pos.slice(), left: state.left.slice(), walls: state.walls.slice(), turn: 1 - state.turn };
    if (m < 81) s.pos[state.turn] = m; else { s.walls.push(m); s.left[state.turn]--; }
    return s;
  }
  // where each player last stepped from, 255 if a barrier has gone up since (feeds think's cameFrom)
  function cameFrom(first, moves) {
    const at = [76, 4], out = [255, 255];
    moves.forEach((m, i) => { const p = (first + i) & 1; if (m > 80) out[0] = out[1] = 255; else { out[p] = at[p]; at[p] = m; } });
    return out;
  }
  const winner = s => ((s.pos[0] / 9) | 0) === 0 ? 0 : ((s.pos[1] / 9) | 0) === 8 ? 1 : -1;
  return {
    start, apply, winner, think, easy, slip, cameFrom,
    moves(state) { load(state); return legalMoves(); },
    pawnMoves(state) { load(state); const b = [], n = steps(turn, b); return b.slice(0, n); },
    // why a barrier can't go here: '' when it can
    whyNot(state, m) {
      load(state);
      if (!left[turn]) return 'none';
      if (!fits(m)) return 'overlap';
      return wallLegal(m) ? '' : 'sealed';
    },
    distances(state) { load(state); return [D[0][0][pos[0]], D[0][1][pos[1]]]; },
    keyOf(state) { load(state); return key(); },
    weights: W,
  };
}
if (typeof module !== 'undefined') module.exports = createEngine;
