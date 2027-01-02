// Prize codes are signed, not stored: anyone holding PRIZE_SECRET can tell a genuine code from an invented one.
const { createHmac, randomInt, timingSafeEqual } = require('node:crypto');
const createEngine = require('../engine.js');

const ABC = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';            // no 0/O or 1/I
const live = () => process.env.PRIZE_LIVE === '1';        // until then every code is marked TEST
function sign(text, length) {
  if (!process.env.PRIZE_SECRET) throw new Error('PRIZE_SECRET is not set');
  return [...createHmac('sha256', process.env.PRIZE_SECRET).update(text).digest()].slice(0, length).map(b => ABC[b & 31]).join('');
}
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// a pass is handed out when a game begins; one pass can only ever turn into one code
function newPass() {
  const id = Array.from({ length: 5 }, () => ABC[randomInt(32)]).join(''), body = id + '.' + Date.now();
  return body + '.' + sign('pass:' + body, 20);
}
function readPass(pass) {
  const [id, at, mac] = String(pass).split('.');
  return mac && same(mac, sign(`pass:${id}.${at}`, 20)) ? { id, age: Date.now() - Number(at) } : null;
}
function codeFor(id) {
  const kind = live() ? 'REKINDLE' : 'TEST';
  return `${kind}-${id}-${sign(kind + ':' + id, 6)}`;
}
function checkCode(raw) {
  const m = /^(REKINDLE|TEST)([2-9A-HJ-NP-Z]{5})([2-9A-HJ-NP-Z]{6})$/.exec(String(raw).toUpperCase().replace(/[^A-Z0-9]/g, ''));
  return m && same(m[3], sign(m[1] + ':' + m[2], 6)) ? (m[1] === 'TEST' ? 'test' : 'genuine') : 'unknown';
}

// Replays a claimed game: every move legal, the player won, and the bot's side was played like the bot plays.
// PRIZE_CLUE holds the staff's secret opening as four cells ("a,b,c,d"). It lives only in the server's settings.
function knowsClue(moves) {
  const clue = (process.env.PRIZE_CLUE || '').split(',').map(Number);
  return clue.length === 4 && Array.isArray(moves) && clue.every((m, i) => moves[i * 2] === m);
}
function provesWin(moves, salt) {
  if (!Array.isArray(moves) || moves.length < 13 || moves.length > 400 || !moves.every(Number.isInteger)) return false;
  const E = createEngine(), states = [];
  let s = E.start(0), easy = typeof salt === 'string' && salt.length < 40;
  for (const [i, m] of moves.entries()) {
    if (E.winner(s) >= 0 || !E.moves(s).includes(m)) return false;
    if (s.turn === 1) { states.push([s, m]); easy = easy && m === E.easy(s, moves.slice(0, i), salt); }
    s = E.apply(s, m);
  }
  if (E.winner(s) !== 0) return false;
  return easy || botLikeness(E, knowsClue(moves) ? states.slice(0, 3) : states) <= 160;   // after the secret opening the easy bot plays
}
function botLikeness(E, states) {                          // average slip per move; real games stay low
  return states.reduce((sum, [s, m]) => sum + E.slip(s, m), 0) / states.length;
}
module.exports = { knowsClue, newPass, readPass, codeFor, checkCode, provesWin, botLikeness, live };
