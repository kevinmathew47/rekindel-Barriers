const { readPass, codeFor, provesWin, live } = require('./_prize.js');
module.exports = (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  let body = null;
  try { body = req.body; } catch {}
  const pass = readPass(body?.pass);
  if (!pass || pass.age < 4_000 || pass.age > 3 * 86_400_000) return res.status(400).json({ error: 'pass' });
  if (!provesWin(body.moves, body.salt)) return res.status(400).json({ error: 'game' });
  res.status(200).json({ code: codeFor(pass.id), test: !live() });
};
