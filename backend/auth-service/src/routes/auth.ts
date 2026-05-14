import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import { PutCommand, QueryCommand, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { docClient } from '../utils/dynamodb';
import authMiddleware from '../middleware/auth';

const router = Router();
const USERS_TABLE = `${process.env.TABLE_PREFIX || ''}users`;

interface UserRecord {
  userId: string;
  email: string;
  name: string;
  userType: string;
  passwordHash: string;
  createdAt: string;
}

// POST /signup
router.post('/signup', async (req: Request, res: Response): Promise<void> => {
  const { email, password, name, userType } = req.body as {
    email?: string; password?: string; name?: string; userType?: string;
  };
  if (!email || !password || !name || !userType) {
    res.status(400).json({ message: 'email, password, name, and userType are required' });
    return;
  }
  if (!['candidate', 'interviewer'].includes(userType)) {
    res.status(400).json({ message: 'userType must be "candidate" or "interviewer"' });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ message: 'Password must be at least 8 characters' });
    return;
  }
  try {
    const existing = await docClient.send(new QueryCommand({
      TableName: USERS_TABLE,
      IndexName: 'email-index',
      KeyConditionExpression: 'email = :email',
      ExpressionAttributeValues: { ':email': email.toLowerCase() },
    }));
    if (existing.Items && existing.Items.length > 0) {
      res.status(409).json({ message: 'Email already registered' });
      return;
    }
    const userId = uuidv4();
    const passwordHash = await bcrypt.hash(password, 12);
    const user: UserRecord = {
      userId,
      email: email.toLowerCase(),
      name,
      userType,
      passwordHash,
      createdAt: new Date().toISOString(),
    };
    await docClient.send(new PutCommand({ TableName: USERS_TABLE, Item: user }));
    const token = jwt.sign(
      { sub: userId, email: user.email, userType, name },
      process.env.JWT_SECRET as string,
      { expiresIn: '24h' }
    );
    res.status(201).json({
      message: 'User registered successfully',
      token,
      user: { userId, email: user.email, name, userType },
    });
  } catch (err) {
    console.error('[signup]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// POST /signin
router.post('/signin', async (req: Request, res: Response): Promise<void> => {
  const { email, password } = req.body as { email?: string; password?: string };
  if (!email || !password) {
    res.status(400).json({ message: 'email and password are required' });
    return;
  }
  try {
    const result = await docClient.send(new QueryCommand({
      TableName: USERS_TABLE,
      IndexName: 'email-index',
      KeyConditionExpression: 'email = :email',
      ExpressionAttributeValues: { ':email': email.toLowerCase() },
    }));
    const user = result.Items?.[0] as UserRecord | undefined;
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      res.status(401).json({ message: 'Invalid credentials' });
      return;
    }
    const token = jwt.sign(
      { sub: user.userId, email: user.email, userType: user.userType, name: user.name },
      process.env.JWT_SECRET as string,
      { expiresIn: '24h' }
    );
    res.json({
      message: 'Signed in successfully',
      token,
      user: { userId: user.userId, email: user.email, name: user.name, userType: user.userType },
    });
  } catch (err) {
    console.error('[signin]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// GET /me
router.get('/me', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await docClient.send(new GetCommand({
      TableName: USERS_TABLE,
      Key: { userId: req.user!.userId },
    }));
    if (!result.Item) {
      res.status(404).json({ message: 'User not found' });
      return;
    }
    const { passwordHash, ...safeUser } = result.Item as UserRecord;
    res.json({ user: safeUser });
  } catch (err) {
    console.error('[me]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// PUT /name — update display name. Issues a fresh JWT carrying the new name
// so subsequent backend calls (which read `name` from the token) stay in sync.
router.put('/name', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  const { name } = req.body as { name?: string };
  if (!name || !name.trim()) {
    res.status(400).json({ message: 'name is required' });
    return;
  }
  const trimmed = name.trim();
  try {
    await docClient.send(new UpdateCommand({
      TableName: USERS_TABLE,
      Key: { userId: req.user!.userId },
      UpdateExpression: 'SET #n = :n',
      ExpressionAttributeNames: { '#n': 'name' },
      ExpressionAttributeValues: { ':n': trimmed },
    }));
    const token = jwt.sign(
      { sub: req.user!.userId, email: req.user!.email, userType: req.user!.userType, name: trimmed },
      process.env.JWT_SECRET as string,
      { expiresIn: '24h' }
    );
    res.json({
      message: 'Name updated',
      token,
      user: { userId: req.user!.userId, email: req.user!.email, name: trimmed, userType: req.user!.userType },
    });
  } catch (err) {
    console.error('[put-name]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// POST /signout — stateless; client drops the token
router.post('/signout', authMiddleware, (_req: Request, res: Response): void => {
  res.json({ message: 'Signed out successfully' });
});

export default router;
