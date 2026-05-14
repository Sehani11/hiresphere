import { WebSocketServer, WebSocket } from 'ws';
import type { Server } from 'http';
import type { IncomingMessage } from 'http';
import jwt from 'jsonwebtoken';
import { CognitoJwtVerifier } from 'aws-jwt-verify';

interface Peer {
  ws: WebSocket;
  userId: string;
}

// bookingId → connected peers (in-memory, per process)
const rooms = new Map<string, Peer[]>();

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
    if (!cognitoVerifier) return null;
    const payload = await cognitoVerifier.verify(token);
    return payload.sub ? { userId: payload.sub } : null;
  } catch {
    return null;
  }
}

export function attachSignalingServer(httpServer: Server): void {
  // In cloud mode, the Ingress Controller rewrites /api/bookings/signaling → /signaling
  // (via the rewrite-target: /$2 annotation). Locally, nginx passes the full path.
  const wsPath = IS_LOCAL ? '/api/bookings/signaling' : '/signaling';
  const wss = new WebSocketServer({ server: httpServer, path: wsPath });

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    // Auth is async (Cognito JWKS fetch in cloud mode), so defer setup until verified.
    parseToken(req).then((user) => {
      if (!user) { ws.close(1008, 'Unauthorized'); return; }
      handleConnection(ws, req, user);
    }).catch(() => ws.close(1008, 'Unauthorized'));
  });

  console.log(`[signaling] WebSocket server ready at ${wsPath}`);
}

function handleConnection(ws: WebSocket, req: IncomingMessage, user: { userId: string }): void {
  const url = new URL(req.url!, 'http://localhost');
  const bookingId = url.searchParams.get('bookingId');
  if (!bookingId) {
    ws.close(1008, 'Missing bookingId');
    return;
  }

  const peers = rooms.get(bookingId) ?? [];

  // Reject if room is already full (max 2 peers)
  if (peers.length >= 2) {
    ws.close(1013, 'Room full');
    return;
  }

  const role: 'host' | 'guest' = peers.length === 0 ? 'host' : 'guest';
  const peer: Peer = { ws, userId: user.userId };
  peers.push(peer);
  rooms.set(bookingId, peers);

  // Tell this peer their role
  ws.send(JSON.stringify({ type: 'joined', role }));

  // Notify existing peers that someone joined
  peers.forEach((p) => {
    if (p !== peer && p.ws.readyState === WebSocket.OPEN) {
      p.ws.send(JSON.stringify({ type: 'peer-joined' }));
    }
  });

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      const roomPeers = rooms.get(bookingId) ?? [];
      // Forward to all other peers in the room instantly
      roomPeers.forEach((p) => {
        if (p !== peer && p.ws.readyState === WebSocket.OPEN) {
          p.ws.send(JSON.stringify({ ...msg, from: user.userId }));
        }
      });
    } catch {
      // ignore malformed messages
    }
  });

  ws.on('close', () => {
    const remaining = (rooms.get(bookingId) ?? []).filter((p) => p !== peer);
    if (remaining.length === 0) {
      rooms.delete(bookingId);
    } else {
      rooms.set(bookingId, remaining);
      remaining.forEach((p) => {
        if (p.ws.readyState === WebSocket.OPEN) {
          p.ws.send(JSON.stringify({ type: 'peer-left' }));
        }
      });
    }
  });
}
