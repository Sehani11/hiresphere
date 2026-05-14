import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { initTablesWithRetry } from './utils/tables';
import usersRoutes from './routes/users';
import ratingsRoutes from './routes/ratings';
import packagesRoutes from './routes/packages';
import { dynamoBreaker } from './utils/resilience';

const app = express();
const PORT = process.env.PORT || 3002;

app.use(cors({ origin: '*' }));
app.use(express.json());

app.get('/health', (_req, res) => res.json({
  status: 'ok',
  service: 'user-service',
  circuit: { dynamodb: dynamoBreaker.status },
}));
app.use('/', usersRoutes);
app.use('/ratings', ratingsRoutes);
app.use('/packages', packagesRoutes);

async function start(): Promise<void> {
  await initTablesWithRetry();
  app.listen(PORT, () => console.log(`[user-service] Running on port ${PORT}`));
}

start().catch((err) => {
  console.error('Failed to start user-service:', err);
  process.exit(1);
});
