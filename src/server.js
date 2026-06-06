require('dotenv').config();

const Fastify = require('fastify');
const cors    = require('@fastify/cors');
const jwt     = require('@fastify/jwt');

const { registerChallenge, registerVerify, loginChallenge, loginVerify } = require('./routes/auth');
const { getMe, getContacts, transfer, getTransactions, getTransaction }  = require('./routes/wallet');

const PORT   = process.env.PORT   || 3333;
const SECRET = process.env.JWT_SECRET;
const ORIGIN = process.env.FRONTEND_ORIGIN || 'http://localhost:8100';

if (!SECRET || SECRET.length < 32) {
  console.error('❌  JWT_SECRET ausente ou curto demais no .env (mínimo 32 chars)');
  process.exit(1);
}

const app = Fastify({ logger: true });

// ─── Plugins ──────────────────────────────────────────────────────────────────

app.register(cors, {
  origin: ORIGIN,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
});

app.register(jwt, { secret: SECRET });

// ─── Decorator de autenticação ────────────────────────────────────────────────

app.decorate('authenticate', async function (req, reply) {
  try {
    await req.jwtVerify();
  } catch (err) {
    reply.status(401).send({ error: 'Token inválido ou expirado.' });
  }
});

// ─── Rotas públicas: WebAuthn ─────────────────────────────────────────────────

app.post('/auth/register/challenge', registerChallenge);
app.post('/auth/register/verify',    registerVerify);
app.post('/auth/login/challenge',    loginChallenge);
app.post('/auth/login/verify',       loginVerify);

// ─── Rotas protegidas: Carteira ───────────────────────────────────────────────

const walletOpts = { onRequest: [app.authenticate] };

app.get('/wallet/me',                walletOpts, getMe);
app.get('/wallet/contacts',          walletOpts, getContacts);
app.post('/wallet/transfer',         walletOpts, transfer);
app.get('/wallet/transactions',      walletOpts, getTransactions);
app.get('/wallet/transaction/:id',   walletOpts, getTransaction);

// ─── Health check ─────────────────────────────────────────────────────────────

app.get('/health', async () => ({ status: 'ok', ts: Date.now() }));

// ─── Start ────────────────────────────────────────────────────────────────────

app.listen({ port: Number(PORT), host: '0.0.0.0' }, (err) => {
  if (err) { app.log.error(err); process.exit(1); }
  console.log(`🚀  ChainWallet API rodando em http://0.0.0.0:${PORT}`);
});
