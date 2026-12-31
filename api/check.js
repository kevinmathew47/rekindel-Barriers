const { checkCode } = require('./_prize.js');
module.exports = (req, res) => { res.setHeader('Cache-Control', 'no-store'); res.status(200).json({ result: checkCode(req.query.code || '') }); };
