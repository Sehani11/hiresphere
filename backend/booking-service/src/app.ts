import 'dotenv/config';
import http from 'http';
import express from 'express';
import cors from 'cors';
import { initTablesWithRetry } from './utils/tables';
import bookingsRoutes from './routes/bookings';
import { dynamoBreaker } from './utils/resilience';
import { attachSignalingServer } from './utils/signaling';

const app = express();
const PORT = process.env.PORT || 3003;

app.use(cors({ origin: '*' }));
app.use(express.json());

app.get('/health', (_req, res) => res.json({
  status: 'ok',
  service: 'booking-service',
  circuit: { dynamodb: dynamoBreaker.status },
}));
app.use('/', bookingsRoutes);

// Wrap Express in an HTTP server so we can attach the WebSocket signaling server
const httpServer = http.createServer(app);
attachSignalingServer(httpServer);

async function start(): Promise<void> {
  await initTablesWithRetry();
  httpServer.listen(PORT, () => console.log(`[booking-service] Running on port ${PORT}`));
}

start().catch((err) => {
  console.error('Failed to start booking-service:', err);
  process.exit(1);
});
