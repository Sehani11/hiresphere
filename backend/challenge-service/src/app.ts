import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { initTablesWithRetry } from './utils/tables';
import challengesRoutes from './routes/challenges';
import { dynamoBreaker } from './utils/resilience';

const app = express();
const PORT = process.env.PORT || 3004;

app.use(cors({ origin: '*' }));
app.use(express.json());

app.get('/health', (_req, res) => res.json({
  status: 'ok',
  service: 'challenge-service',
  circuit: { dynamodb: dynamoBreaker.status },
}));
app.use('/', challengesRoutes);

async function start(): Promise<void> {
  await initTablesWithRetry();
  app.listen(PORT, () => console.log(`[challenge-service] Running on port ${PORT}`));
}

start().catch((err) => {
  console.error('Failed to start challenge-service:', err);
  process.exit(1);
});
