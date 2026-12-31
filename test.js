// node test.js            rules checks + short strength check
// Rules are compared with a deliberately simple second implementation that shares no code with engine.js.
const assert = require('node:assert');
const createEngine = require('./engine.js');
const E = createEngine();

// ---------- simple reference ----------
const DIR = [[-1, 0], [0, 1], [1, 0], [0, -1]];
function shut(s, r, c, k) {                         // is side k of cell r,c closed?
  const [dr, dc] = DIR[k], R = r + dr, C = c + dc;
  if (R < 0 || R > 8 || C < 0 || C > 8) return true;
  return s.walls.some(m => {
    const v = m >= 164, q = m - (v ? 164 : 100), wr = Math.floor(q / 8), wc = q % 8;
    if (!v && dr) return Math.min(r, R) === wr && (c === wc || c === wc + 1);
    if (v && dc) return Math.min(c, C) === wc && (r === wr || r === wr + 1);
    return false;
  });
}
function reach(s, p) {
  const goal = p === 0 ? 0 : 8, seen = new Set([s.pos[p]]), todo = [[s.pos[p], 0]];
  while (todo.length) {
    const [a, d] = todo.shift(), r = Math.floor(a / 9), c = a % 9;
    if (r === goal) return d;
    DIR.forEach(([dr, dc], k) => {
      const b = (r + dr) * 9 + c + dc;
      if (!shut(s, r, c, k) && !seen.has(b)) { seen.add(b); todo.push([b, d + 1]); }
    });
  }
  return -1;
}
function refMoves(s) {
  const me = s.turn, a = s.pos[me], o = s.pos[1 - me], out = [], r = Math.floor(a / 9), c = a % 9;
  DIR.forEach(([dr, dc], k) => {
    if (shut(s, r, c, k)) return;
    const R = r + dr, C = c + dc, b = R * 9 + C;
    if (b !== o) return out.push(b);
    if (!shut(s, R, C, k)) return out.push(b + dr * 9 + dc);
    for (const j of [(k + 1) % 4, (k + 3) % 4]) if (!shut(s, R, C, j)) out.push(b + DIR[j][0] * 9 + DIR[j][1]);
  });
  if (s.left[me]) for (let m = 100; m < 228; m++) {
    const v = m >= 164, q = m - (v ? 164 : 100), wr = Math.floor(q / 8), wc = q % 8;
    const clash = s.walls.some(x => {
      const xv = x >= 164, y = x - (xv ? 164 : 100), xr = Math.floor(y / 8), xc = y % 8;
      if (y === q) return true;
      return xv === v && (v ? xc === wc && Math.abs(xr - wr) === 1 : xr === wr && Math.abs(xc - wc) === 1);
    });
    if (clash) continue;
    const t = { ...s, walls: [...s.walls, m] };
    if (reach(t, 0) >= 0 && reach(t, 1) >= 0) out.push(m);
  }
  return out;
}

const sort = a => [...a].sort((x, y) => x - y);
assert.equal(E.moves(E.start()).length, 131, '3 steps + 128 barriers at the start');
let checked = 0, leaps = 0, sealed = 0;
for (let g = 0; g < 60; g++) {
  let s = E.start();
  for (let i = 0; i < 90 && E.winner(s) < 0; i++) {
    const a = sort(E.moves(s)), b = sort(refMoves(s));
    assert.deepEqual(a, b, 'legal moves differ in ' + JSON.stringify(s));
    assert.deepEqual(E.distances(s), [reach(s, 0), reach(s, 1)]);
    checked++;
    const pawn = a.filter(m => m < 81), bars = a.filter(m => m > 80);
    if (pawn.some(m => Math.abs(m - s.pos[s.turn]) !== 1 && Math.abs(m - s.pos[s.turn]) !== 9)) leaps++;
    if (s.left[s.turn]) for (let m = 100; m < 228; m++) if (E.whyNot(s, m) === 'sealed') { sealed++; break; }
    // steer the flames towards each other so leaps happen often
    const goto = [...pawn].sort((x, y) => dist(x, s.pos[1 - s.turn]) - dist(y, s.pos[1 - s.turn]))[0];
    const roll = Math.random();
    s = E.apply(s, bars.length && roll < 0.45 ? pick(bars) : roll < 0.8 ? goto : pick(pawn));
  }
}
function dist(a, b) { return Math.abs(Math.floor(a / 9) - Math.floor(b / 9)) + Math.abs(a % 9 - b % 9); }
function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
console.log(`rules: ${checked} positions match the reference (${leaps} with leaps, ${sealed} with path-sealing barriers refused)`);
assert(leaps > 20 && sealed > 20);

// ---------- strength ----------
const B = createEngine();
// a careful casual player: looks at every legal move, keeps the one that most improves the race, blocks when behind
function casual(s) {
  const me = s.turn; let best = -1e9, move;
  for (const m of B.moves(s)) {
    const t = B.apply(s, m);
    if (B.winner(t) === me) return m;
    const d = B.distances(t), v = (d[1 - me] - d[me]) * 10 + t.left[me] * 2 + Math.random();
    if (v > best) { best = v; move = m; }
  }
  return move;
}
const players = {
  casual,
  runner: s => { const me = s.turn; return B.pawnMoves(s).map(m => [B.distances(B.apply(s, m))[me], m]).sort((a, b) => a[0] - b[0])[0][1]; },
  'thinks 3 moves ahead': s => B.think(s, { maxDepth: 3, ms: 4000, jitter: 12 }).move,
};
const games = +(process.argv[2] || 6), ms = +(process.argv[3] || 300);
for (const [name, foe] of Object.entries(players)) {
  let won = 0, turns = 0, depth = 0, thinks = 0;
  for (let g = 0; g < games; g++) {
    let s = E.start(g % 2); const past = [], mv = []; let i = 0;
    for (; E.winner(s) < 0 && i < 300; i++) {
      past.push(E.keyOf(s));
      let m;
      if (s.turn === 1) { const r = E.think(s, { ms, history: past, cameFrom: E.cameFrom(g % 2, mv), jitter: i < 6 ? 6 : 0 }); m = r.move; depth += r.depth; thinks++; }
      else m = foe(s);
      assert(refMoves(s).includes(m), 'illegal move ' + m);
      s = E.apply(s, m); mv.push(m);
    }
    if (E.winner(s) === 1) won++;
    turns += i;
  }
  console.log(`bot v ${name}: won ${won}/${games}, average ${Math.round(turns / games)} turns, depth ${(depth / thinks).toFixed(1)}`);
}
