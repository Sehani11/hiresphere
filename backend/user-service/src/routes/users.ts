import { Router, Request, Response } from 'express';
import { PutCommand, GetCommand, UpdateCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { docClient } from '../utils/dynamodb';
import authMiddleware from '../middleware/auth';

const router = Router();
const PROFILES_TABLE = `${process.env.TABLE_PREFIX || ''}profiles`;

interface Profile {
  userId: string;
  email: string;
  name: string;
  userType: string;
  firstName: string;
  lastName: string;
  bio: string;
  skills: string[];
  domain: string;
  experienceLevel: string;
  experience: number;
  hourlyRate: number;
  specializations: string[];
  interviewTypes: string[];
  availability: string[];
  linkedIn: string;
  github: string;
  updatedAt?: string;
}

// GET /profile — own profile
router.get('/profile', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await docClient.send(new GetCommand({
      TableName: PROFILES_TABLE,
      Key: { userId: req.user!.userId },
    }));
    const profile: Profile = (result.Item as Profile) ?? {
      userId: req.user!.userId,
      email: req.user!.email,
      name: req.user!.name,
      userType: req.user!.userType,
      bio: '',
      skills: [],
      domain: '',
      experienceLevel: '',
      hourlyRate: 0,
      specializations: [],
      availability: [],
      linkedIn: '',
      github: '',
    };
    res.json({ profile });
  } catch (err) {
    console.error('[get-profile]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// PUT /profile — update own profile
router.put('/profile', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  const {
    name, firstName, lastName, bio, skills, domain, experienceLevel,
    experience, hourlyRate, specializations, interviewTypes, availability,
    linkedIn, github,
  } = req.body as Partial<Profile>;

  const profile: Profile = {
    userId: req.user!.userId,
    email: req.user!.email,
    name: (name && name.trim()) || req.user!.name,
    userType: req.user!.userType,
    firstName: firstName ?? '',
    lastName: lastName ?? '',
    bio: bio ?? '',
    skills: skills ?? [],
    domain: domain ?? '',
    experienceLevel: experienceLevel ?? '',
    experience: experience ?? 0,
    hourlyRate: hourlyRate ?? 0,
    specializations: specializations ?? [],
    interviewTypes: interviewTypes ?? [],
    availability: availability ?? [],
    linkedIn: linkedIn ?? '',
    github: github ?? '',
    updatedAt: new Date().toISOString(),
  };

  try {
    await docClient.send(new PutCommand({ TableName: PROFILES_TABLE, Item: profile }));
    res.json({ message: 'Profile updated', profile });
  } catch (err) {
    console.error('[put-profile]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// GET /interviewers — search interviewers with optional filters
router.get('/interviewers', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  const { domain, experienceLevel, interviewType, search, availability, minRating } = req.query as Record<string, string | undefined>;
  try {
    let filterExpression = 'userType = :userType';
    const expressionValues: Record<string, string | number> = { ':userType': 'interviewer' };
    const expressionNames: Record<string, string> = {};

    if (domain) {
      filterExpression += ' AND #dom = :domain';
      expressionNames['#dom'] = 'domain';
      expressionValues[':domain'] = domain;
    }
    if (experienceLevel) {
      filterExpression += ' AND experienceLevel = :expLevel';
      expressionValues[':expLevel'] = experienceLevel;
    }

    const result = await docClient.send(new ScanCommand({
      TableName: PROFILES_TABLE,
      FilterExpression: filterExpression,
      ExpressionAttributeValues: expressionValues,
      ...(Object.keys(expressionNames).length > 0 && { ExpressionAttributeNames: expressionNames }),
    }));

    let interviewers = (result.Items ?? []) as Profile[];

    if (search) {
      const q = search.toLowerCase();
      interviewers = interviewers.filter((i) =>
        i.name?.toLowerCase().includes(q) ||
        i.bio?.toLowerCase().includes(q) ||
        i.specializations?.some((s) => s.toLowerCase().includes(q))
      );
    }

    // Filter by interview type (must be in the interviewer's interviewTypes array)
    if (interviewType) {
      const it = interviewType.toLowerCase();
      interviewers = interviewers.filter((i) =>
        (i.interviewTypes ?? []).some((t) => t.toLowerCase() === it) ||
        (i.specializations ?? []).some((s) => s.toLowerCase().includes(it))
      );
    }

    // Filter by availability (text search in availability array or string)
    if (availability) {
      const av = availability.toLowerCase();
      interviewers = interviewers.filter((i) => {
        if (Array.isArray(i.availability)) {
          return i.availability.some((slot: string) => slot.toLowerCase().includes(av));
        }
        return (i.availability as string | undefined)?.toLowerCase().includes(av);
      });
    }

    // Filter by minimum rating
    if (minRating) {
      const min = parseFloat(minRating);
      if (!isNaN(min)) {
        interviewers = interviewers.filter((i) => ((i as unknown as { avgRating?: number }).avgRating ?? 0) >= min);
      }
    }

    res.json({ interviewers });
  } catch (err) {
    console.error('[get-interviewers]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// GET /interviewers/:id — specific interviewer
router.get('/interviewers/:id', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await docClient.send(new GetCommand({
      TableName: PROFILES_TABLE,
      Key: { userId: req.params.id },
    }));
    if (!result.Item || (result.Item as Profile).userType !== 'interviewer') {
      res.status(404).json({ message: 'Interviewer not found' });
      return;
    }
    res.json({ interviewer: result.Item });
  } catch (err) {
    console.error('[get-interviewer]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// PUT /availability — update availability slots (interviewer only)
router.put('/availability', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  if (req.user!.userType !== 'interviewer') {
    res.status(403).json({ message: 'Only interviewers can update availability' });
    return;
  }
  const { availability } = req.body as { availability?: string[] };
  if (!Array.isArray(availability)) {
    res.status(400).json({ message: 'availability must be an array of time slot strings' });
    return;
  }
  try {
    await docClient.send(new UpdateCommand({
      TableName: PROFILES_TABLE,
      Key: { userId: req.user!.userId },
      UpdateExpression: 'SET availability = :av, updatedAt = :ts',
      ExpressionAttributeValues: {
        ':av': availability,
        ':ts': new Date().toISOString(),
      },
    }));
    res.json({ message: 'Availability updated', availability });
  } catch (err) {
    console.error('[put-availability]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

export default router;
