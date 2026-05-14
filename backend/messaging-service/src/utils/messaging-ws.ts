import { WebSocketServer, WebSocket } from 'ws';
import type { Server } from 'http';
import type { IncomingMessage } from 'http';
import jwt from 'jsonwebtoken';
import { CognitoJwtVerifier } from 'aws-jwt-verify';

// userId → active WebSocket connection
const connections = new Map<string, WebSocket>();

const IS_LOCAL = !process.env.PROJECT_ENV || process.env.PROJECT_ENV === 'local';

// Cognito verifier — only instantiated in cloud mode
const cognitoVerifier = !IS_LOCAL && process.env.COGNITO_USER_POOL_ID && process.env.COGNITO_CLIENT_ID
  ? CognitoJwtVerifier.create({
      userPoolId: process.env.COGNITO_USER_POOL_ID,
      tokenUse: 'id',
      clientId: process.env.COGNITO_CLIENT_ID,
    })
  : null;

async function parseToken(req: IncomingMessage): Promise<{ userId: string } | null> {
  try {
    const url = new URL(req.url!, 'http://localhost');
    const token = url.searchParams.get('token');
    if (!token) return null;

    if (IS_LOCAL) {
      const secret = process.env.JWT_SECRET;
      if (!secret) return null;
      const decoded = jwt.verify(token, secret) as { userId?: string; sub?: string };
      const userId = decoded.userId ?? decoded.sub;
      return userId ? { userId } : null;
    }

    // Cloud mode — verify Cognito JWT
    if (!cognitoVerifier) return null;
    const payload = await cognitoVerifier.verify(token);
    return payload.sub ? { userId: payload.sub } : null;
  } catch {
    return null;
  }
}

/**
 * Push a message to a connected user. Called by the HTTP POST /messages route
 * after saving to DynamoDB so the recipient receives it instantly.
 */
export function pushToUser(userId: string, payload: unknown): void {
  const ws = connections.get(userId);
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function attachMessagingWs(httpServer: Server): void {
  // In cloud mode, the Ingress Controller rewrites /api/messages/ws → /ws
  // (via the rewrite-target: /$2 annotation). Locally, nginx passes the full path.
  const IS_LOCAL = !process.env.PROJECT_ENV || process.env.PROJECT_ENV === 'local';
  const wsPath = IS_LOCAL ? '/api/messages/ws' : '/ws';
  const wss = new WebSocketServer({ server: httpServer, path: wsPath });

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    // Auth is async (Cognito JWKS fetch in cloud mode), so defer setup until verified.
    parseToken(req).then((user) => {
      if (!user) { ws.close(1008, 'Unauthorized'); return; }

      // Replace any stale connection for this user
      connections.set(user.userId, ws);
      ws.send(JSON.stringify({ type: 'connected', userId: user.userId }));
      console.log(`[messaging-ws] ${user.userId} connected (${connections.size} online)`);

      ws.on('close', () => {
        if (connections.get(user.userId) === ws) {
          connections.delete(user.userId);
        }
        console.log(`[messaging-ws] ${user.userId} disconnected (${connections.size} online)`);
      });

      ws.on('error', (err) => {
        console.error(`[messaging-ws] error for ${user.userId}:`, err.message);
      });
    }).catch(() => ws.close(1008, 'Unauthorized'));
  });

  console.log(`[messaging-ws] WebSocket server ready at ${wsPath}`);
}
