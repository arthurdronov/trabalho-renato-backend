const {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} = require('@simplewebauthn/server');

const { getDb } = require('../db');
const { genAddress, genChallenge } = require('../helpers');

const RP_NAME = process.env.RP_NAME || 'ChainWallet';
const RP_ID   = process.env.RP_ID   || 'localhost';
const ORIGIN  = process.env.FRONTEND_ORIGIN || 'http://localhost:8100';
const CHALLENGE_TTL = 5 * 60; // 5 minutos em segundos

// ─── Registro ─────────────────────────────────────────────────────────────────

async function registerChallenge(req, reply) {
  const { name, email } = req.body;

  if (!name?.trim() || !email?.trim()) {
    return reply.status(400).send({ error: 'Nome e e-mail são obrigatórios.' });
  }

  const db = getDb();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase());
  if (existing) {
    return reply.status(409).send({ error: 'E-mail já cadastrado.' });
  }

  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: RP_ID,
    userID: Buffer.from(email.toLowerCase()),
    userName: email.toLowerCase(),
    userDisplayName: name.trim(),
    attestationType: 'none',
    authenticatorSelection: {
      authenticatorAttachment: 'platform',
      residentKey: 'required',
      requireResidentKey: true,
      userVerification: 'required',
    },
  });

  // Salva o challenge para verificar depois (expira em 5 min)
  db.prepare(`
    INSERT INTO webauthn_challenges (email, challenge, type, expires_at)
    VALUES (?, ?, 'registration', unixepoch() + ?)
  `).run(email.toLowerCase(), options.challenge, CHALLENGE_TTL);

  return reply.send(options);
}

async function registerVerify(req, reply) {
  const { name, email, credential } = req.body;

  if (!email || !credential) {
    return reply.status(400).send({ error: 'Dados incompletos.' });
  }

  const db = getDb();

  // Busca o challenge válido mais recente
  const row = db.prepare(`
    SELECT * FROM webauthn_challenges
    WHERE email = ? AND type = 'registration' AND used = 0 AND expires_at > unixepoch()
    ORDER BY id DESC LIMIT 1
  `).get(email.toLowerCase());

  if (!row) {
    return reply.status(400).send({ error: 'Challenge expirado ou não encontrado. Tente novamente.' });
  }

  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: credential,
      expectedChallenge: row.challenge,
      expectedOrigin: ORIGIN,
      expectedRPID: RP_ID,
      requireUserVerification: true,
    });
  } catch (err) {
    return reply.status(400).send({ error: 'Verificação biométrica falhou: ' + err.message });
  }

  if (!verification.verified || !verification.registrationInfo) {
    console.log('REG INFO:', JSON.stringify(verification.registrationInfo, (k,v) => v instanceof Uint8Array ? '[Uint8Array]' : v, 2));
    return reply.status(400).send({ error: 'Verificação não confirmada.' });
  }

  // Compatível com @simplewebauthn/server v10+
  const regInfo = verification.registrationInfo;
  const cred = regInfo.credential ?? {
    id:        regInfo.credentialID,
    publicKey: regInfo.credentialPublicKey,
    counter:   regInfo.credentialCounter,
  };

  console.log("CRED:", JSON.stringify(cred, (k,v) => v instanceof Uint8Array ? "[Uint8Array]" : v, 2));
  // Marca challenge como usado
  db.prepare('UPDATE webauthn_challenges SET used = 1 WHERE id = ?').run(row.id);

  // Cria o usuário e salva a credencial numa transação atômica
  const address = genAddress();
  const insertUser = db.transaction(() => {
    const result = db.prepare(`
      INSERT INTO users (name, email, address, balance) VALUES (?, ?, ?, 5000)
    `).run(name.trim(), email.toLowerCase(), address);

    db.prepare(`
      INSERT INTO webauthn_credentials (user_id, cred_id, public_key, counter)
      VALUES (?, ?, ?, ?)
    `).run(
      result.lastInsertRowid,
      cred.id,
      Buffer.from(cred.publicKey).toString('base64'),
      cred.counter ?? 0
    );

    return result.lastInsertRowid;
  });

  const userId = insertUser();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);

  const token = req.server.jwt.sign(
    { userId: user.id, email: user.email },
    { expiresIn: '7d' }
  );

  return reply.send({
    token,
    user: { id: user.id, name: user.name, email: user.email, address: user.address, balance: user.balance }
  });
}

// ─── Login ────────────────────────────────────────────────────────────────────

async function loginChallenge(req, reply) {
  const { email } = req.body;

  if (!email) return reply.status(400).send({ error: 'E-mail obrigatório.' });

  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
  if (!user) return reply.status(404).send({ error: 'Conta não encontrada.' });

  const creds = db.prepare('SELECT * FROM webauthn_credentials WHERE user_id = ?').all(user.id);
  if (!creds.length) return reply.status(400).send({ error: 'Nenhuma biometria cadastrada para esta conta.' });

  const allowCredentials = creds.map(c => ({
    id: c.cred_id,
    type: 'public-key',
    transports: ['internal'],
  }));

  const options = await generateAuthenticationOptions({
    rpID: RP_ID,
    allowCredentials,
    userVerification: 'required',
  });

  db.prepare(`
    INSERT INTO webauthn_challenges (email, challenge, type, expires_at)
    VALUES (?, ?, 'authentication', unixepoch() + ?)
  `).run(email.toLowerCase(), options.challenge, CHALLENGE_TTL);

  return reply.send(options);
}

async function loginVerify(req, reply) {
  const { email, credential } = req.body;

  if (!email || !credential) return reply.status(400).send({ error: 'Dados incompletos.' });

  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
  if (!user) return reply.status(404).send({ error: 'Conta não encontrada.' });

  const row = db.prepare(`
    SELECT * FROM webauthn_challenges
    WHERE email = ? AND type = 'authentication' AND used = 0 AND expires_at > unixepoch()
    ORDER BY id DESC LIMIT 1
  `).get(email.toLowerCase());
  if (!row) return reply.status(400).send({ error: 'Challenge expirado. Tente novamente.' });

  const credRow = db.prepare('SELECT * FROM webauthn_credentials WHERE cred_id = ? AND user_id = ?')
    .get(credential.id, user.id);
  if (!credRow) return reply.status(400).send({ error: 'Credencial não reconhecida.' });

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: credential,
      expectedChallenge: row.challenge,
      expectedOrigin: ORIGIN,
      expectedRPID: RP_ID,
      requireUserVerification: true,
      authenticator: {
        credentialID: credRow.cred_id,
        credentialPublicKey: Buffer.from(credRow.public_key, 'base64'),
        counter: credRow.counter,
        transports: ['internal'],
      },
    });
  } catch (err) {
    return reply.status(401).send({ error: 'Biometria não verificada: ' + err.message });
  }

  if (!verification.verified) return reply.status(401).send({ error: 'Autenticação falhou.' });

  // Atualiza o counter (proteção anti-replay)
  db.prepare('UPDATE webauthn_credentials SET counter = ? WHERE id = ?')
    .run(verification.authenticationInfo?.newCounter ?? 0, credRow.id);
  db.prepare('UPDATE webauthn_challenges SET used = 1 WHERE id = ?').run(row.id);

  const token = req.server.jwt.sign(
    { userId: user.id, email: user.email },
    { expiresIn: '7d' }
  );

  return reply.send({
    token,
    user: { id: user.id, name: user.name, email: user.email, address: user.address, balance: user.balance }
  });
}

module.exports = { registerChallenge, registerVerify, loginChallenge, loginVerify };
