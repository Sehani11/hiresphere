import { Router, Request, Response } from 'express';
import Stripe from 'stripe';
import { v4 as uuidv4 } from 'uuid';
import {
  PutCommand,
  GetCommand,
  UpdateCommand,
  QueryCommand,
  ScanCommand,
} from '@aws-sdk/lib-dynamodb';
import { docClient } from '../utils/dynamodb';
import authMiddleware from '../middleware/auth';

const router = Router();
const PAYMENTS_TABLE = `${process.env.TABLE_PREFIX || ''}payments`;

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY as string, {
  apiVersion: '2023-10-16',
});

interface Payment {
  paymentId: string;
  bookingId: string;
  candidateId: string;
  candidateName: string;
  interviewerId: string;
  amount: number;       // in cents  e.g. 5000 = $50.00
  currency: string;     // 'usd'
  stripePaymentIntentId: string;
  stripeClientSecret: string;
  status: 'pending' | 'succeeded' | 'failed' | 'refunded';
  createdAt: string;
  updatedAt?: string;
}

// ── POST / — create a payment intent for a booking ────────────────────────────
router.post('/', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  if (req.user!.userType !== 'candidate') {
    res.status(403).json({ message: 'Only candidates can initiate payments' });
    return;
  }

  const { bookingId, interviewerId, amount, currency = 'usd' } = req.body as {
    bookingId?: string;
    interviewerId?: string;
    amount?: number;
    currency?: string;
  };

  if (!bookingId || !interviewerId || !amount) {
    res.status(400).json({ message: 'bookingId, interviewerId, and amount (cents) are required' });
    return;
  }
  if (typeof amount !== 'number' || amount < 50) {
    res.status(400).json({ message: 'amount must be a number in cents (minimum 50 = $0.50)' });
    return;
  }

  try {
    const existing = await docClient.send(new QueryCommand({
      TableName: PAYMENTS_TABLE,
      IndexName: 'bookingId-index',
      KeyConditionExpression: 'bookingId = :bid',
      ExpressionAttributeValues: { ':bid': bookingId },
    }));
    if (existing.Items && existing.Items.length > 0) {
      const prev = existing.Items[0] as Payment;
      if (prev.status === 'pending' || prev.status === 'succeeded') {
        res.status(409).json({
          message: 'Payment already exists for this booking',
          payment: { paymentId: prev.paymentId, status: prev.status, clientSecret: prev.stripeClientSecret },
        });
        return;
      }
    }
  } catch (err) {
    console.error('[check-existing-payment]', err);
    res.status(500).json({ message: 'Internal server error' });
    return;
  }

  try {
    const intent = await stripe.paymentIntents.create({
      amount,
      currency,
      metadata: {
        bookingId,
        candidateId: req.user!.userId,
        interviewerId,
        platform: 'hiresphere',
      },
      automatic_payment_methods: { enabled: true },
    });

    const payment: Payment = {
      paymentId: uuidv4(),
      bookingId,
      candidateId: req.user!.userId,
      candidateName: req.user!.name,
      interviewerId,
      amount,
      currency,
      stripePaymentIntentId: intent.id,
      stripeClientSecret: intent.client_secret as string,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };

    await docClient.send(new PutCommand({ TableName: PAYMENTS_TABLE, Item: payment }));

    res.status(201).json({
      message: 'Payment intent created',
      paymentId: payment.paymentId,
      clientSecret: intent.client_secret,
      amount,
      currency,
    });
  } catch (err) {
    console.error('[create-payment]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// ── GET / — list payments for the calling candidate ──────────────────────────
router.get('/', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await docClient.send(new QueryCommand({
      TableName: PAYMENTS_TABLE,
      IndexName: 'candidateId-index',
      KeyConditionExpression: 'candidateId = :cid',
      ExpressionAttributeValues: { ':cid': req.user!.userId },
    }));
    const payments = (result.Items ?? []).map(({ stripeClientSecret: _s, ...rest }) => rest);
    res.json({ payments });
  } catch (err) {
    console.error('[list-payments]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// ── GET /booking/:bookingId — payment status for a specific booking ────────────
// Accessible to both the candidate and the interviewer on that booking.
router.get('/booking/:bookingId', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await docClient.send(new QueryCommand({
      TableName: PAYMENTS_TABLE,
      IndexName: 'bookingId-index',
      KeyConditionExpression: 'bookingId = :bid',
      ExpressionAttributeValues: { ':bid': req.params.bookingId },
    }));
    const item = result.Items?.[0] as Payment | undefined;
    if (!item) {
      res.status(404).json({ message: 'No payment found for this booking' });
      return;
    }
    if (item.candidateId !== req.user!.userId && item.interviewerId !== req.user!.userId) {
      res.status(403).json({ message: 'Access denied' });
      return;
    }
    const { stripeClientSecret, ...safePayment } = item;
    const response = req.user!.userId === item.candidateId
      ? { ...safePayment, clientSecret: stripeClientSecret }
      : safePayment;
    res.json({ payment: response });
  } catch (err) {
    console.error('[get-payment-by-booking]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// ── GET /:id — get a specific payment ────────────────────────────────────────
router.get('/:id', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await docClient.send(new GetCommand({
      TableName: PAYMENTS_TABLE,
      Key: { paymentId: req.params.id },
    }));
    if (!result.Item) {
      res.status(404).json({ message: 'Payment not found' });
      return;
    }
    const payment = result.Item as Payment;
    if (payment.candidateId !== req.user!.userId && payment.interviewerId !== req.user!.userId) {
      res.status(403).json({ message: 'Access denied' });
      return;
    }
    const { stripeClientSecret, ...safePayment } = payment;
    const response = req.user!.userId === payment.candidateId
      ? { ...safePayment, clientSecret: stripeClientSecret }
      : safePayment;
    res.json({ payment: response });
  } catch (err) {
    console.error('[get-payment]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// ── POST /:id/refund ──────────────────────────────────────────────────────────
router.post('/:id/refund', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await docClient.send(new GetCommand({
      TableName: PAYMENTS_TABLE,
      Key: { paymentId: req.params.id },
    }));
    if (!result.Item) {
      res.status(404).json({ message: 'Payment not found' });
      return;
    }
    const payment = result.Item as Payment;
    if (payment.candidateId !== req.user!.userId && payment.interviewerId !== req.user!.userId) {
      res.status(403).json({ message: 'Access denied' });
      return;
    }
    if (payment.status !== 'succeeded') {
      res.status(400).json({ message: `Cannot refund a payment with status: ${payment.status}` });
      return;
    }

    await stripe.refunds.create({ payment_intent: payment.stripePaymentIntentId });

    await docClient.send(new UpdateCommand({
      TableName: PAYMENTS_TABLE,
      Key: { paymentId: req.params.id },
      UpdateExpression: 'SET #s = :status, updatedAt = :ts',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: {
        ':status': 'refunded',
        ':ts': new Date().toISOString(),
      },
    }));

    res.json({ message: 'Refund issued successfully' });
  } catch (err) {
    console.error('[refund-payment]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// ── Stripe webhook handler (exported — registered with raw body in app.ts) ────
export async function webhookHandler(req: Request, res: Response): Promise<void> {
  const rawSig = req.headers['stripe-signature'];
  // header can be string | string[] | undefined — Stripe needs a plain string
  const sig = Array.isArray(rawSig) ? rawSig[0] : rawSig;
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!sig || !webhookSecret) {
    res.status(400).json({ message: 'Missing stripe-signature header or webhook secret' });
    return;
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(req.body as Buffer, sig, webhookSecret);
  } catch (err) {
    console.error('[webhook] Signature verification failed:', (err as Error).message);
    res.status(400).json({ message: 'Webhook signature verification failed' });
    return;
  }

  try {
    switch (event.type) {
      case 'payment_intent.succeeded': {
        const intent = event.data.object as Stripe.PaymentIntent;
        await updatePaymentByIntentId(intent.id, 'succeeded');
        console.log(`[webhook] Payment succeeded: ${intent.id}`);
        break;
      }
      case 'payment_intent.payment_failed': {
        const intent = event.data.object as Stripe.PaymentIntent;
        await updatePaymentByIntentId(intent.id, 'failed');
        console.log(`[webhook] Payment failed: ${intent.id}`);
        break;
      }
      default:
        break;
    }
    res.json({ received: true });
  } catch (err) {
    console.error('[webhook] Handler error:', err);
    res.status(500).json({ message: 'Webhook handler error' });
  }
}

async function updatePaymentByIntentId(
  stripePaymentIntentId: string,
  status: Payment['status'],
): Promise<void> {
  const result = await docClient.send(new ScanCommand({
    TableName: PAYMENTS_TABLE,
    FilterExpression: 'stripePaymentIntentId = :sid',
    ExpressionAttributeValues: { ':sid': stripePaymentIntentId },
  }));
  const item = result.Items?.[0] as Payment | undefined;
  if (!item) {
    console.warn(`[webhook] No payment record found for intent ${stripePaymentIntentId}`);
    return;
  }
  await docClient.send(new UpdateCommand({
    TableName: PAYMENTS_TABLE,
    Key: { paymentId: item.paymentId },
    UpdateExpression: 'SET #s = :status, updatedAt = :ts',
    ExpressionAttributeNames: { '#s': 'status' },
    ExpressionAttributeValues: {
      ':status': status,
      ':ts': new Date().toISOString(),
    },
  }));
}

export default router;
