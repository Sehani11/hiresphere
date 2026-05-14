import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { initTablesWithRetry } from './utils/tables';
import authRoutes from './routes/auth';
import cognitoAuthRoutes from './routes/cognito-auth';

const app = express();
const PORT = process.env.PORT || 3001;
const IS_LOCAL = !process.env.PROJECT_ENV || process.env.PROJECT_ENV === 'local';

app.use(cors({ origin: '*' }));
app.use(express.json());

app.get('/health', (_req, res) => res.json({
  status: 'ok',
  service: 'auth-service',
  mode: IS_LOCAL ? 'local-jwt' : 'cognito',
}));

if (IS_LOCAL) {
  // Local: full JWT-based signup/signin/me
  app.use('/', authRoutes);
} else {
  // Cloud: Amplify handles signup/signin; only server-side helpers needed
  app.use('/', cognitoAuthRoutes);
}

async function start(): Promise<void> {
  if (IS_LOCAL) await initTablesWithRetry();
  app.listen(PORT, () => console.log(`[auth-service] Running on port ${PORT} (${IS_LOCAL ? 'local-jwt' : 'cognito'})`));
}

start().catch((err) => {
  console.error('Failed to start auth-service:', err);
  process.exit(1);
});
