const { getDb } = require('../db');
const { genTxHash, genBlockNumber, genGasUsed } = require('../helpers');

// ─── GET /wallet/me ───────────────────────────────────────────────────────────

async function getMe(req, reply) {
  const db = getDb();
  const user = db.prepare('SELECT id, name, email, address, balance FROM users WHERE id = ?')
    .get(req.user.userId);
  if (!user) return reply.status(404).send({ error: 'Usuário não encontrado.' });
  return reply.send(user);
}

// ─── GET /wallet/contacts ─────────────────────────────────────────────────────

async function getContacts(req, reply) {
  const db = getDb();
  const contacts = db.prepare(
    'SELECT id, name, email, address FROM users WHERE id != ? ORDER BY name'
  ).all(req.user.userId);
  return reply.send(contacts);
}

// ─── POST /wallet/transfer ────────────────────────────────────────────────────

async function transfer(req, reply) {
  const { toEmail, amount, note } = req.body;

  if (!toEmail) return reply.status(400).send({ error: 'Destinatário obrigatório.' });
  if (!amount || amount <= 0) return reply.status(400).send({ error: 'Valor inválido.' });

  const db = getDb();
  const from = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.userId);
  const to   = db.prepare('SELECT * FROM users WHERE email = ?').get(toEmail.toLowerCase());

  if (!to)   return reply.status(404).send({ error: 'Destinatário não encontrado.' });
  if (from.id === to.id) return reply.status(400).send({ error: 'Você não pode transferir para si mesmo.' });
  if (amount > from.balance) return reply.status(400).send({ error: 'Saldo insuficiente.' });

  const hash   = genTxHash();
  const block  = genBlockNumber();
  const gasUsed = genGasUsed();

  const doTransfer = db.transaction(() => {
    db.prepare('UPDATE users SET balance = balance - ? WHERE id = ?').run(amount, from.id);
    db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(amount, to.id);
    const result = db.prepare(`
      INSERT INTO transactions (hash, from_user_id, to_user_id, amount, note, block_number, gas_used)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(hash, from.id, to.id, amount, note || '', block, gasUsed);
    return result.lastInsertRowid;
  });

  const txId = doTransfer();
  const tx = db.prepare('SELECT * FROM transactions WHERE id = ?').get(txId);
  const updatedBalance = db.prepare('SELECT balance FROM users WHERE id = ?').get(from.id).balance;

  return reply.send({
    transaction: formatTx(tx, from, to, 'out'),
    newBalance: updatedBalance
  });
}

// ─── GET /wallet/transactions ─────────────────────────────────────────────────

async function getTransactions(req, reply) {
  const db = getDb();
  const userId = req.user.userId;

  const rows = db.prepare(`
    SELECT
      t.*,
      fu.name  AS from_name,  fu.email AS from_email,  fu.address AS from_address,
      tu.name  AS to_name,    tu.email AS to_email,    tu.address AS to_address
    FROM transactions t
    JOIN users fu ON t.from_user_id = fu.id
    JOIN users tu ON t.to_user_id   = tu.id
    WHERE t.from_user_id = ? OR t.to_user_id = ?
    ORDER BY t.created_at DESC
  `).all(userId, userId);

  const txs = rows.map(row => {
    const isOut = row.from_user_id === userId;
    return {
      id:            row.id,
      type:          isOut ? 'out' : 'in',
      hash:          row.hash,
      amount:        row.amount,
      note:          row.note,
      block:         row.block_number,
      gasUsed:       row.gas_used,
      confirmations: row.confirmations,
      ts:            row.created_at * 1000,
      toName:        row.to_name,
      toEmail:       row.to_email,
      toAddress:     row.to_address,
      fromName:      row.from_name,
      fromEmail:     row.from_email,
      fromAddress:   row.from_address,
    };
  });

  return reply.send(txs);
}

// ─── GET /wallet/transaction/:id ──────────────────────────────────────────────

async function getTransaction(req, reply) {
  const db = getDb();
  const userId = req.user.userId;
  const { id } = req.params;

  const row = db.prepare(`
    SELECT
      t.*,
      fu.name  AS from_name,  fu.email AS from_email,  fu.address AS from_address,
      tu.name  AS to_name,    tu.email AS to_email,    tu.address AS to_address
    FROM transactions t
    JOIN users fu ON t.from_user_id = fu.id
    JOIN users tu ON t.to_user_id   = tu.id
    WHERE t.id = ? AND (t.from_user_id = ? OR t.to_user_id = ?)
  `).get(id, userId, userId);

  if (!row) return reply.status(404).send({ error: 'Transação não encontrada.' });

  const isOut = row.from_user_id === userId;
  return reply.send({
    id:            row.id,
    type:          isOut ? 'out' : 'in',
    hash:          row.hash,
    amount:        row.amount,
    note:          row.note,
    block:         row.block_number,
    gasUsed:       row.gas_used,
    confirmations: row.confirmations,
    ts:            row.created_at * 1000,
    toName:        row.to_name,
    toEmail:       row.to_email,
    toAddress:     row.to_address,
    fromName:      row.from_name,
    fromEmail:     row.from_email,
    fromAddress:   row.from_address,
  });
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatTx(tx, from, to, type) {
  return {
    id:            tx.id,
    type,
    hash:          tx.hash,
    amount:        tx.amount,
    note:          tx.note,
    block:         tx.block_number,
    gasUsed:       tx.gas_used,
    confirmations: tx.confirmations,
    ts:            tx.created_at * 1000,
    toName:        to.name,
    toEmail:       to.email,
    toAddress:     to.address,
    fromName:      from.name,
    fromEmail:     from.email,
    fromAddress:   from.address,
  };
}

module.exports = { getMe, getContacts, transfer, getTransactions, getTransaction };
