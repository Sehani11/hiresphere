/**
 * Cognito auth routes — used when PROJECT_ENV=cloud.
 *
 * The frontend uses AWS Amplify Auth directly for sign-up/sign-in and receives
 * Cognito ID tokens. These routes are thin wrappers for server-side operations
 * that can't be done from the browser (e.g., admin confirmation, custom attributes).
 *
 * Amplify handles: signUp, signIn, signOut, confirmSignUp, forgotPassword.
 * This service handles: custom attribute propagation + /me endpoint compatibility.
 */
import { Router, Request, Response } from 'express';
import {
  CognitoIdentityProviderClient,
  AdminGetUserCommand,
  AdminUpdateUserAttributesCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import authMiddleware from '../middleware/auth';

const router = Router();

const cognitoClient = new CognitoIdentityProviderClient({
  region: process.env.COGNITO_REGION || process.env.AWS_REGION || 'us-east-1',
});

const USER_POOL_ID = process.env.COGNITO_USER_POOL_ID || '';

// GET /me — returns current user from Cognito (mirrors local /me endpoint)
router.get('/me', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await cognitoClient.send(new AdminGetUserCommand({
      UserPoolId: USER_POOL_ID,
      Username: req.user!.userId,
    }));
    const attrs = Object.fromEntries(
      (result.UserAttributes ?? []).map((a) => [a.Name, a.Value])
    );
    res.json({
      user: {
        userId: req.user!.userId,
        email: attrs.email ?? req.user!.email,
        name: attrs.name ?? req.user!.name,
        userType: attrs['custom:userType'] ?? req.user!.userType,
      },
    });
  } catch (err) {
    console.error('[cognito-me]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// POST /update-type — set custom:userType attribute after signup
// Called by frontend after Cognito signUp to store the userType
router.post('/update-type', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  const { userType } = req.body as { userType?: string };
  if (!userType || !['candidate', 'interviewer'].includes(userType)) {
    res.status(400).json({ message: 'userType must be "candidate" or "interviewer"' });
    return;
  }
  try {
    await cognitoClient.send(new AdminUpdateUserAttributesCommand({
      UserPoolId: USER_POOL_ID,
      Username: req.user!.userId,
      UserAttributes: [{ Name: 'custom:userType', Value: userType }],
    }));
    res.json({ message: 'userType updated' });
  } catch (err) {
    console.error('[cognito-update-type]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// PUT /name — update Cognito `name` attribute. The client must refresh its
// ID token afterwards (forceRefresh) to pick up the new name in the JWT.
router.put('/name', authMiddleware, async (req: Request, res: Response): Promise<void> => {
  const { name } = req.body as { name?: string };
  if (!name || !name.trim()) {
    res.status(400).json({ message: 'name is required' });
    return;
  }
  const trimmed = name.trim();
  try {
    await cognitoClient.send(new AdminUpdateUserAttributesCommand({
      UserPoolId: USER_POOL_ID,
      Username: req.user!.userId,
      UserAttributes: [{ Name: 'name', Value: trimmed }],
    }));
    res.json({
      message: 'Name updated',
      user: { userId: req.user!.userId, email: req.user!.email, name: trimmed, userType: req.user!.userType },
    });
  } catch (err) {
    console.error('[cognito-put-name]', err);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// POST /signout — stateless from server side; client calls Amplify signOut
router.post('/signout', authMiddleware, (_req: Request, res: Response): void => {
  res.json({ message: 'Signed out' });
});

export default router;
