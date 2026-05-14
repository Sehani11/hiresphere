import 'dotenv/config';
import http from 'http';
import express from 'express';
import cors from 'cors';
import { initTablesWithRetry } from './utils/tables';
import messagesRoutes from './routes/messages';
import { attachMessagingWs } from './utils/messaging-ws';

const app = express();
const PORT = process.env.PORT || 3005;

app.use(cors({ origin: '*' }));
app.use(express.json());

app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'messaging-service' }));
app.use('/', messagesRoutes);

const httpServer = http.createServer(app);
attachMessagingWs(httpServer);

async function start(): Promise<void> {
  await initTablesWithRetry();
  httpServer.listen(PORT, () => console.log(`[messaging-service] Running on port ${PORT}`));
}

start().catch((err) => {
  console.error('Failed to start messaging-service:', err);
  process.exit(1);
});
