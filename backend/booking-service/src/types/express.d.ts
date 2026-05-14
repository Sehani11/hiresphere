// Extends Express Request with authenticated user info.
// Mirrors AWS Cognito token claims (sub, email) for easy migration.
declare namespace Express {
  interface Request {
    user?: {
      userId: string;
      email: string;
      userType: string;
      name: string;
    };
  }
}
