import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { PutCommand, GetCommand, UpdateCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { docClient } from '../utils/dynamodb';
import authMiddleware from '../middleware/auth';
import { dynamoBreaker, withRetry } from '../utils/resilience';

const router = Router();
const BOOKINGS_TABLE = `${process.env.TABLE_PREFIX || ''}bookings`;

const VALID_TYPES = ['DSA', 'System Design', 'Behavioral', 'Frontend', 'Backend', 'DevOps'] as const;
type InterviewType = typeof VALID_TYPES[number];

interface Booking {
  bookingId: string;
  candidateId: string;
  candidateName: string;
  interviewerId: string;
  interviewerName: string;
  scheduledAt: string;
  interviewType: InterviewType;
  notes: string;
  price: number;
  status: string;
  createdAt: string;
  updatedAt?: string;
}

// POST / — create booking (candidate only)
router.post('/', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  if (req.user!.userType !== 'candidate') {
    res.status(403).json({ message: 'Only candidates can create bookings' });
    return;
  }
  const { interviewerId, interviewerName, scheduledAt, interviewType, notes, price } =
    req.body as Partial<Booking>;

  if (!interviewerId || !scheduledAt || !interviewType) {
    res.status(400).json({ message: 'interviewerId, scheduledAt, and interviewType are required' });
    return;
  }
  if (!(VALID_TYPES as readonly string[]).includes(interviewType)) {
    res.status(400).json({ message: `interviewType must be one of: ${VALID_TYPES.join(', ')}` });
    return;
  }
  try {
    const booking: Booking = {
      bookingId: uuidv4(),
      candidateId: req.user!.userId,
      candidateName: req.user!.name,
      interviewerId,
      interviewerName: interviewerName ?? '',
      scheduledAt,
      interviewType,
      notes: notes ?? '',
      price: price ?? 0,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    await docClient.send(new PutCommand({ TableName: BOOKINGS_TABLE, Item: booking }));
    res.status(201).json({ message: 'Booking request created', booking });
  } catch (err) {
    console.error('[create-booking]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// GET / — get my bookings (protected by circuit breaker + retry)
router.get('/', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  const isCandidate = req.user!.userType === 'candidate';
  const indexName = isCandidate ? 'candidateId-index' : 'interviewerId-index';
  const keyField = isCandidate ? 'candidateId' : 'interviewerId';
  try {
    const result = await dynamoBreaker.call(() =>
      withRetry(() => docClient.send(new QueryCommand({
        TableName: BOOKINGS_TABLE,
        IndexName: indexName,
        KeyConditionExpression: `${keyField} = :uid`,
        ExpressionAttributeValues: { ':uid': req.user!.userId },
      })), { maxAttempts: 3 })
    );
    res.json({ bookings: result.Items ?? [] });
  } catch (err) {
    console.error('[get-bookings]', err);
    const isOpen = (err as Error).message?.includes('Circuit is OPEN');
    res.status(isOpen ? 503 : 500).json({
      message: isOpen ? 'Service temporarily unavailable. Please try again shortly.' : 'Internal server error',
    });
  }
});

// GET /:id — specific booking
router.get('/:id', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await docClient.send(new GetCommand({
      TableName: BOOKINGS_TABLE,
      Key: { bookingId: req.params.id },
    }));
    if (!result.Item) { res.status(404).json({ message: 'Booking not found' }); return; }
    const booking = result.Item as Booking;
    if (booking.candidateId !== req.user!.userId && booking.interviewerId !== req.user!.userId) {
      res.status(403).json({ message: 'Access denied' });
      return;
    }
    res.json({ booking });
  } catch (err) {
    console.error('[get-booking]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

async function updateBookingStatus(req: Request, res: Response, status: string): Promise<void> {
  try {
    const result = await docClient.send(new GetCommand({
      TableName: BOOKINGS_TABLE,
      Key: { bookingId: req.params.id },
    }));
    if (!result.Item) { res.status(404).json({ message: 'Booking not found' }); return; }
    if ((result.Item as Booking).interviewerId !== req.user!.userId) {
      res.status(403).json({ message: 'Access denied' });
      return;
    }
    await docClient.send(new UpdateCommand({
      TableName: BOOKINGS_TABLE,
      Key: { bookingId: req.params.id },
      UpdateExpression: 'SET #s = :status, updatedAt = :ts',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':status': status, ':ts': new Date().toISOString() },
    }));
    res.json({ message: `Booking ${status}` });
  } catch (err) {
    console.error(`[${status}-booking]`, err);
    res.status(500).json({ message: 'Internal server error' });
  }
}

router.patch('/:id/accept', authMiddleware, (req: Request, res: Response): void => {
  if (req.user!.userType !== 'interviewer') { res.status(403).json({ message: 'Only interviewers can accept bookings' }); return; }
  void updateBookingStatus(req, res, 'accepted');
});

router.patch('/:id/reject', authMiddleware, (req: Request, res: Response): void => {
  if (req.user!.userType !== 'interviewer') { res.status(403).json({ message: 'Only interviewers can reject bookings' }); return; }
  void updateBookingStatus(req, res, 'rejected');
});

router.patch('/:id/complete', authMiddleware, (req: Request, res: Response): void => {
  if (req.user!.userType !== 'interviewer') { res.status(403).json({ message: 'Only interviewers can complete bookings' }); return; }
  void updateBookingStatus(req, res, 'completed');
});

// ── Evaluation Reports ────────────────────────────────────────────────────────

// POST /:id/report — upload evaluation report (interviewer only)
router.post('/:id/report', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  if (req.user!.userType !== 'interviewer') {
    res.status(403).json({ message: 'Only interviewers can upload reports' });
    return;
  }
  const { summary, strengths, improvements, score, recommendation } =
    req.body as { summary?: string; strengths?: string; improvements?: string; score?: number; recommendation?: string };
  if (!summary) {
    res.status(400).json({ message: 'summary is required' });
    return;
  }
  try {
    const result = await docClient.send(new GetCommand({ TableName: BOOKINGS_TABLE, Key: { bookingId: req.params.id } }));
    if (!result.Item) { res.status(404).json({ message: 'Booking not found' }); return; }
    const booking = result.Item as Booking;
    if (booking.interviewerId !== req.user!.userId) {
      res.status(403).json({ message: 'Access denied' });
      return;
    }
    const report = { summary, strengths: strengths ?? '', improvements: improvements ?? '', score: score ?? null, recommendation: recommendation ?? '', uploadedAt: new Date().toISOString() };
    await docClient.send(new UpdateCommand({
      TableName: BOOKINGS_TABLE,
      Key: { bookingId: req.params.id },
      UpdateExpression: 'SET evaluationReport = :report, updatedAt = :ts',
      ExpressionAttributeValues: { ':report': report, ':ts': new Date().toISOString() },
    }));
    res.json({ message: 'Evaluation report uploaded', report });
  } catch (err) {
    console.error('[upload-report]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// GET /:id/report — get evaluation report for a booking
router.get('/:id/report', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await docClient.send(new GetCommand({ TableName: BOOKINGS_TABLE, Key: { bookingId: req.params.id } }));
    if (!result.Item) { res.status(404).json({ message: 'Booking not found' }); return; }
    const booking = result.Item as Booking & { evaluationReport?: object };
    if (booking.candidateId !== req.user!.userId && booking.interviewerId !== req.user!.userId) {
      res.status(403).json({ message: 'Access denied' });
      return;
    }
    if (!booking.evaluationReport) { res.status(404).json({ message: 'No report uploaded yet' }); return; }
    res.json({ report: booking.evaluationReport });
  } catch (err) {
    console.error('[get-report]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// ── WebRTC Session Signaling ──────────────────────────────────────────────────
const SESSIONS_TABLE = `${process.env.TABLE_PREFIX || ''}sessions`;

interface SessionSignal { type: 'offer' | 'answer' | 'candidate'; data: string; from: string; createdAt: string; }
interface Session {
  sessionId: string;
  bookingId: string;
  hostId: string;
  guestId?: string;
  signals: SessionSignal[];
  status: 'waiting' | 'active' | 'ended';
  createdAt: string;
}

// POST /:id/session — create or join a session for a booking
router.post('/:id/session', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    const bookingResult = await docClient.send(new GetCommand({ TableName: BOOKINGS_TABLE, Key: { bookingId: req.params.id } }));
    if (!bookingResult.Item) { res.status(404).json({ message: 'Booking not found' }); return; }
    const booking = bookingResult.Item as Booking;
    if (booking.candidateId !== req.user!.userId && booking.interviewerId !== req.user!.userId) {
      res.status(403).json({ message: 'Access denied' }); return;
    }

    const existing = await docClient.send(new GetCommand({ TableName: SESSIONS_TABLE, Key: { sessionId: req.params.id } }));
    if (existing.Item) {
      const session = existing.Item as Session;
      if (!session.guestId && session.hostId !== req.user!.userId) {
        await docClient.send(new UpdateCommand({
          TableName: SESSIONS_TABLE,
          Key: { sessionId: req.params.id },
          UpdateExpression: 'SET guestId = :g, #s = :status',
          ExpressionAttributeNames: { '#s': 'status' },
          ExpressionAttributeValues: { ':g': req.user!.userId, ':status': 'active' },
        }));
      }
      res.json({ session: { ...session, guestId: session.guestId ?? req.user!.userId }, role: session.hostId === req.user!.userId ? 'host' : 'guest' });
      return;
    }

    const session: Session = {
      sessionId: req.params.id,
      bookingId: req.params.id,
      hostId: req.user!.userId,
      signals: [],
      status: 'waiting',
      createdAt: new Date().toISOString(),
    };
    await docClient.send(new PutCommand({ TableName: SESSIONS_TABLE, Item: session }));
    res.status(201).json({ session, role: 'host' });
  } catch (err) {
    console.error('[create-session]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// POST /:id/session/signal — send a WebRTC signal (offer/answer/candidate)
router.post('/:id/session/signal', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  const { type, data } = req.body as { type?: string; data?: string };
  if (!type || !data) { res.status(400).json({ message: 'type and data are required' }); return; }
  try {
    const result = await docClient.send(new GetCommand({ TableName: SESSIONS_TABLE, Key: { sessionId: req.params.id } }));
    if (!result.Item) { res.status(404).json({ message: 'Session not found' }); return; }
    const session = result.Item as Session;
    if (session.hostId !== req.user!.userId && session.guestId !== req.user!.userId) {
      res.status(403).json({ message: 'Access denied' }); return;
    }
    const signal: SessionSignal = { type: type as SessionSignal['type'], data, from: req.user!.userId, createdAt: new Date().toISOString() };
    const signals = [...(session.signals ?? []), signal];
    await docClient.send(new UpdateCommand({
      TableName: SESSIONS_TABLE,
      Key: { sessionId: req.params.id },
      UpdateExpression: 'SET signals = :sigs',
      ExpressionAttributeValues: { ':sigs': signals },
    }));
    res.json({ message: 'Signal sent' });
  } catch (err) {
    console.error('[send-signal]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// GET /:id/session/signals — poll for pending signals from the remote peer
router.get('/:id/session/signals', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await docClient.send(new GetCommand({ TableName: SESSIONS_TABLE, Key: { sessionId: req.params.id } }));
    if (!result.Item) { res.status(404).json({ message: 'Session not found' }); return; }
    const session = result.Item as Session;
    if (session.hostId !== req.user!.userId && session.guestId !== req.user!.userId) {
      res.status(403).json({ message: 'Access denied' }); return;
    }
    // Return signals sent by the other participant
    const remoteSignals = (session.signals ?? []).filter((s) => s.from !== req.user!.userId);
    res.json({ signals: remoteSignals, status: session.status });
  } catch (err) {
    console.error('[get-signals]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// DELETE /:id/session — end a session
router.delete('/:id/session', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await docClient.send(new GetCommand({ TableName: SESSIONS_TABLE, Key: { sessionId: req.params.id } }));
    if (!result.Item) { res.status(404).json({ message: 'Session not found' }); return; }
    const session = result.Item as Session;
    if (session.hostId !== req.user!.userId && session.guestId !== req.user!.userId) {
      res.status(403).json({ message: 'Access denied' }); return;
    }
    await docClient.send(new UpdateCommand({
      TableName: SESSIONS_TABLE,
      Key: { sessionId: req.params.id },
      UpdateExpression: 'SET #s = :status',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: { ':status': 'ended' },
    }));
    res.json({ message: 'Session ended' });
  } catch (err) {
    console.error('[end-session]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

export default router;
