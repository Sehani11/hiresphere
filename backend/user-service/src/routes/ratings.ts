import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { docClient } from '../utils/dynamodb';
import authMiddleware from '../middleware/auth';

const router = Router();
const RATINGS_TABLE = `${process.env.TABLE_PREFIX || ''}ratings`;
const PROFILES_TABLE = `${process.env.TABLE_PREFIX || ''}profiles`;

interface Rating {
  ratingId: string;
  interviewerId: string;
  candidateId: string;
  candidateName: string;
  bookingId: string;
  stars: number;
  comment: string;
  createdAt: string;
}

// POST /ratings — submit a rating (candidate only)
router.post('/', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  if (req.user!.userType !== 'candidate') {
    res.status(403).json({ message: 'Only candidates can submit ratings' });
    return;
  }
  const { interviewerId, bookingId, stars, comment } = req.body as Partial<Rating>;
  if (!interviewerId || !bookingId || !stars) {
    res.status(400).json({ message: 'interviewerId, bookingId, and stars are required' });
    return;
  }
  if (typeof stars !== 'number' || stars < 1 || stars > 5) {
    res.status(400).json({ message: 'stars must be a number between 1 and 5' });
    return;
  }
  try {
    const rating: Rating = {
      ratingId: uuidv4(),
      interviewerId,
      candidateId: req.user!.userId,
      candidateName: req.user!.name,
      bookingId,
      stars,
      comment: comment ?? '',
      createdAt: new Date().toISOString(),
    };
    await docClient.send(new PutCommand({ TableName: RATINGS_TABLE, Item: rating }));

    // Recalculate and cache avgRating on the interviewer profile
    const existingRatings = await docClient.send(new QueryCommand({
      TableName: RATINGS_TABLE,
      IndexName: 'interviewerId-index',
      KeyConditionExpression: 'interviewerId = :iid',
      ExpressionAttributeValues: { ':iid': interviewerId },
    }));
    const allRatings = (existingRatings.Items ?? []) as Rating[];
    const avg = allRatings.reduce((sum, r) => sum + r.stars, 0) / allRatings.length;
    await docClient.send(new UpdateCommand({
      TableName: PROFILES_TABLE,
      Key: { userId: interviewerId },
      UpdateExpression: 'SET avgRating = :avg, ratingCount = :cnt',
      ExpressionAttributeValues: { ':avg': Math.round(avg * 10) / 10, ':cnt': allRatings.length },
    }));

    res.status(201).json({ message: 'Rating submitted', rating });
  } catch (err) {
    console.error('[submit-rating]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// GET /ratings/interviewer/:id — get ratings for an interviewer
router.get('/interviewer/:id', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await docClient.send(new QueryCommand({
      TableName: RATINGS_TABLE,
      IndexName: 'interviewerId-index',
      KeyConditionExpression: 'interviewerId = :iid',
      ExpressionAttributeValues: { ':iid': req.params.id },
    }));
    const ratings = result.Items ?? [];
    const avg = ratings.length > 0
      ? ratings.reduce((sum, r) => sum + (r as Rating).stars, 0) / ratings.length
      : 0;
    res.json({ ratings, avgRating: Math.round(avg * 10) / 10, count: ratings.length });
  } catch (err) {
    console.error('[get-ratings]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

export default router;
