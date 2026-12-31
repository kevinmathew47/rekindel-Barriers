const { newPass } = require('./_prize.js');
module.exports = (req, res) => { res.setHeader('Cache-Control', 'no-store'); res.status(200).json({ pass: newPass() }); };
