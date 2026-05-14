import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { PutCommand, GetCommand, DeleteCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { docClient } from '../utils/dynamodb';
import authMiddleware from '../middleware/auth';

const router = Router();
const PACKAGES_TABLE = `${process.env.TABLE_PREFIX || ''}packages`;

interface InterviewPackage {
  packageId: string;
  interviewerId: string;
  interviewerName: string;
  title: string;
  description: string;
  sessions: number;
  price: number;
  interviewTypes: string[];
  createdAt: string;
}

// POST /packages — create a package (interviewer only)
router.post('/', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  if (req.user!.userType !== 'interviewer') {
    res.status(403).json({ message: 'Only interviewers can create packages' });
    return;
  }
  const { title, description, sessions, price, interviewTypes } = req.body as Partial<InterviewPackage>;
  if (!title || !sessions || price === undefined) {
    res.status(400).json({ message: 'title, sessions, and price are required' });
    return;
  }
  try {
    const pkg: InterviewPackage = {
      packageId: uuidv4(),
      interviewerId: req.user!.userId,
      interviewerName: req.user!.name,
      title,
      description: description ?? '',
      sessions,
      price,
      interviewTypes: interviewTypes ?? [],
      createdAt: new Date().toISOString(),
    };
    await docClient.send(new PutCommand({ TableName: PACKAGES_TABLE, Item: pkg }));
    res.status(201).json({ message: 'Package created', package: pkg });
  } catch (err) {
    console.error('[create-package]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// GET /packages — list my packages (interviewer) or all packages (candidate)
router.get('/', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    if (req.user!.userType === 'interviewer') {
      const result = await docClient.send(new QueryCommand({
        TableName: PACKAGES_TABLE,
        IndexName: 'interviewerId-index',
        KeyConditionExpression: 'interviewerId = :iid',
        ExpressionAttributeValues: { ':iid': req.user!.userId },
      }));
      res.json({ packages: result.Items ?? [] });
    } else {
      // Candidates see packages from a specific interviewer via query param
      const { interviewerId } = req.query as { interviewerId?: string };
      if (!interviewerId) {
        res.status(400).json({ message: 'interviewerId query param required for candidates' });
        return;
      }
      const result = await docClient.send(new QueryCommand({
        TableName: PACKAGES_TABLE,
        IndexName: 'interviewerId-index',
        KeyConditionExpression: 'interviewerId = :iid',
        ExpressionAttributeValues: { ':iid': interviewerId },
      }));
      res.json({ packages: result.Items ?? [] });
    }
  } catch (err) {
    console.error('[get-packages]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// GET /packages/:id — get a specific package
router.get('/:id', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await docClient.send(new GetCommand({
      TableName: PACKAGES_TABLE,
      Key: { packageId: req.params.id },
    }));
    if (!result.Item) {
      res.status(404).json({ message: 'Package not found' });
      return;
    }
    res.json({ package: result.Item });
  } catch (err) {
    console.error('[get-package]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// DELETE /packages/:id — delete a package (interviewer only, own packages)
router.delete('/:id', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  if (req.user!.userType !== 'interviewer') {
    res.status(403).json({ message: 'Only interviewers can delete packages' });
    return;
  }
  try {
    const result = await docClient.send(new GetCommand({
      TableName: PACKAGES_TABLE,
      Key: { packageId: req.params.id },
    }));
    if (!result.Item) {
      res.status(404).json({ message: 'Package not found' });
      return;
    }
    if ((result.Item as InterviewPackage).interviewerId !== req.user!.userId) {
      res.status(403).json({ message: 'Access denied' });
      return;
    }
    await docClient.send(new DeleteCommand({ TableName: PACKAGES_TABLE, Key: { packageId: req.params.id } }));
    res.json({ message: 'Package deleted' });
  } catch (err) {
    console.error('[delete-package]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

export default router;
