import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { initTablesWithRetry } from './utils/tables';
import paymentsRouter, { webhookHandler } from './routes/payments';

const app = express();
const PORT = process.env.PORT || 3006;

app.use(cors({ origin: '*' }));

// Stripe webhook must receive the raw request body for signature verification.
// This route is registered BEFORE express.json() so the body is not parsed.
app.post('/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  void webhookHandler(req, res);
});

app.use(express.json());

app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'payment-service' }));
app.use('/', paymentsRouter);

async function start(): Promise<void> {
  await initTablesWithRetry();
  app.listen(PORT, () => console.log(`[payment-service] Running on port ${PORT}`));
}

start().catch((err) => {
  console.error('Failed to start payment-service:', err);
  process.exit(1);
});
