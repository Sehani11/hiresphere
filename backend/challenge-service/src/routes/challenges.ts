import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { PutCommand, GetCommand, UpdateCommand, QueryCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { docClient } from '../utils/dynamodb';
import authMiddleware from '../middleware/auth';

const s3 = new S3Client({
  region: process.env.AWS_REGION || 'us-east-1',
  ...(process.env.S3_ENDPOINT ? { endpoint: process.env.S3_ENDPOINT, forcePathStyle: true } : {}),
});
const SUBMISSIONS_BUCKET = process.env.SUBMISSIONS_BUCKET || 'hiresphere-submissions';

const router = Router();
const CHALLENGES_TABLE = `${process.env.TABLE_PREFIX || ''}challenges`;

interface Challenge {
  challengeId: string;
  candidateId: string;
  candidateName: string;
  title: string;
  description: string;
  githubLink: string;
  tags: string[];
  status: 'submitted' | 'evaluated';
  feedback: string | null;
  score: number | null;
  evaluatorId: string | null;
  evaluatorName: string | null;
  submittedAt: string;
  evaluatedAt?: string;
}

// POST / — submit a coding challenge (candidate only)
router.post('/', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  if (req.user!.userType !== 'candidate') {
    res.status(403).json({ message: 'Only candidates can submit challenges' });
    return;
  }
  const { title, description, githubLink, tags } = req.body as Partial<Challenge>;
  if (!title) { res.status(400).json({ message: 'title is required' }); return; }

  try {
    const challenge: Challenge = {
      challengeId: uuidv4(),
      candidateId: req.user!.userId,
      candidateName: req.user!.name,
      title,
      description: description ?? '',
      githubLink: githubLink ?? '',
      tags: tags ?? [],
      status: 'submitted',
      feedback: null,
      score: null,
      evaluatorId: null,
      evaluatorName: null,
      submittedAt: new Date().toISOString(),
    };
    await docClient.send(new PutCommand({ TableName: CHALLENGES_TABLE, Item: challenge }));
    res.status(201).json({ message: 'Challenge submitted', challenge });
  } catch (err) {
    console.error('[submit-challenge]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// GET / — list challenges
router.get('/', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    let items;
    if (req.user!.userType === 'candidate') {
      const result = await docClient.send(new QueryCommand({
        TableName: CHALLENGES_TABLE,
        IndexName: 'candidateId-index',
        KeyConditionExpression: 'candidateId = :cid',
        ExpressionAttributeValues: { ':cid': req.user!.userId },
      }));
      items = result.Items ?? [];
    } else {
      const result = await docClient.send(new ScanCommand({ TableName: CHALLENGES_TABLE }));
      items = result.Items ?? [];
    }
    res.json({ challenges: items });
  } catch (err) {
    console.error('[get-challenges]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// GET /:id — specific challenge
router.get('/:id', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await docClient.send(new GetCommand({
      TableName: CHALLENGES_TABLE,
      Key: { challengeId: req.params.id },
    }));
    if (!result.Item) { res.status(404).json({ message: 'Challenge not found' }); return; }
    res.json({ challenge: result.Item });
  } catch (err) {
    console.error('[get-challenge]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// POST /:id/evaluate — evaluate a challenge with optional inline annotations (interviewer only)
router.post('/:id/evaluate', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  if (req.user!.userType !== 'interviewer') {
    res.status(403).json({ message: 'Only interviewers can evaluate challenges' });
    return;
  }
  const { feedback, score, annotations } = req.body as {
    feedback?: string;
    score?: number;
    annotations?: Array<{ line?: number; section?: string; comment: string }>;
  };
  if (!feedback || score === undefined) {
    res.status(400).json({ message: 'feedback and score are required' });
    return;
  }
  if (typeof score !== 'number' || score < 0 || score > 100) {
    res.status(400).json({ message: 'score must be a number between 0 and 100' });
    return;
  }
  try {
    await docClient.send(new UpdateCommand({
      TableName: CHALLENGES_TABLE,
      Key: { challengeId: req.params.id },
      UpdateExpression:
        'SET feedback = :fb, score = :sc, evaluatorId = :eid, evaluatorName = :en, #s = :status, evaluatedAt = :ts, annotations = :ann',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: {
        ':fb': feedback,
        ':sc': score,
        ':eid': req.user!.userId,
        ':en': req.user!.name,
        ':status': 'evaluated',
        ':ts': new Date().toISOString(),
        ':ann': annotations ?? [],
      },
    }));
    res.json({ message: 'Challenge evaluated successfully' });
  } catch (err) {
    console.error('[evaluate-challenge]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// POST /:id/annotate — add/update annotations without changing evaluation status (interviewer only)
router.post('/:id/annotate', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  if (req.user!.userType !== 'interviewer') {
    res.status(403).json({ message: 'Only interviewers can annotate submissions' });
    return;
  }
  const { annotations } = req.body as { annotations?: Array<{ line?: number; section?: string; comment: string }> };
  if (!Array.isArray(annotations)) {
    res.status(400).json({ message: 'annotations must be an array' });
    return;
  }
  try {
    await docClient.send(new UpdateCommand({
      TableName: CHALLENGES_TABLE,
      Key: { challengeId: req.params.id },
      UpdateExpression: 'SET annotations = :ann',
      ExpressionAttributeValues: { ':ann': annotations },
    }));
    res.json({ message: 'Annotations saved', annotations });
  } catch (err) {
    console.error('[annotate-challenge]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// POST /upload-url — generate a presigned S3 URL for file upload (candidate only)
router.post('/upload-url', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  if (req.user!.userType !== 'candidate') {
    res.status(403).json({ message: 'Only candidates can upload solution files' });
    return;
  }
  const { filename, contentType } = req.body as { filename?: string; contentType?: string };
  if (!filename || !contentType) {
    res.status(400).json({ message: 'filename and contentType are required' });
    return;
  }
  const key = `submissions/${req.user!.userId}/${uuidv4()}-${filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  try {
    const command = new PutObjectCommand({
      Bucket: SUBMISSIONS_BUCKET,
      Key: key,
      ContentType: contentType,
    });
    const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 300 });
    const fileUrl = `https://${SUBMISSIONS_BUCKET}.s3.amazonaws.com/${key}`;
    res.json({ uploadUrl, fileUrl, key });
  } catch (err) {
    console.error('[presigned-url]', err);
    // Return a descriptive error so the frontend can fall back to URL entry
    res.status(503).json({ message: 'File upload unavailable (S3 not configured). Please use a GitHub link instead.' });
  }
});

export default router;
