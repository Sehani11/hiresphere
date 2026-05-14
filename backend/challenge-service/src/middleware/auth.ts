import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { CognitoJwtVerifier } from 'aws-jwt-verify';

interface TokenPayload {
  sub: string;
  email: string;
  userType: string;
  name: string;
}

const IS_LOCAL = !process.env.PROJECT_ENV || process.env.PROJECT_ENV === 'local';

// Cognito verifier — created once at module load, only when PROJECT_ENV=cloud
const cognitoVerifier = !IS_LOCAL && process.env.COGNITO_USER_POOL_ID && process.env.COGNITO_CLIENT_ID
  ? CognitoJwtVerifier.create({
      userPoolId: process.env.COGNITO_USER_POOL_ID,
      tokenUse: 'id',       // ID token carries email + custom attributes
      clientId: process.env.COGNITO_CLIENT_ID,
    })
  : null;

export default async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ message: 'Authorization header with Bearer token required' });
    return;
  }
  const token = authHeader.split(' ')[1];

  try {
    if (IS_LOCAL) {
      // ── Local: verify our own JWT issued by auth-service ──────────────────
      const decoded = jwt.verify(token, process.env.JWT_SECRET as string) as TokenPayload;
      req.user = {
        userId: decoded.sub,
        email: decoded.email,
        userType: decoded.userType,
        name: decoded.name,
      };
    } else {
      // ── Cloud: verify Cognito ID token via JWKS (no secret needed) ────────
      if (!cognitoVerifier) {
        res.status(500).json({ message: 'Cognito verifier not configured' });
        return;
      }
      const payload = await cognitoVerifier.verify(token);
      req.user = {
        userId: payload.sub,
        email: payload.email as string,
        // Custom Cognito attribute set at signup: custom:userType
        userType: (payload['custom:userType'] as string) ?? 'candidate',
        name: (payload.name as string) ?? (payload.email as string),
      };
    }
    next();
  } catch {
    res.status(401).json({ message: 'Invalid or expired token' });
  }
};
