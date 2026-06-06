const crypto = require('crypto');

function genAddress() {
  return '0x' + crypto.randomBytes(20).toString('hex');
}

function genTxHash() {
  return '0x' + crypto.randomBytes(32).toString('hex');
}

function genBlockNumber() {
  return Math.floor(Math.random() * 900000) + 100000;
}

function genGasUsed() {
  return (Math.random() * 0.002 + 0.0001).toFixed(6);
}

function genChallenge() {
  return crypto.randomBytes(32).toString('base64url');
}

module.exports = { genAddress, genTxHash, genBlockNumber, genGasUsed, genChallenge };
