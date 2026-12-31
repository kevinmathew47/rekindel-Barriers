const { knowsClue } = require('./_prize.js');
module.exports = (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  let body = null;
  try { body = req.body; } catch {}
  res.status(200).json({ calm: knowsClue(body?.moves) });
};
