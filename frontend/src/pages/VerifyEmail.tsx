import { useState, useEffect } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { authAPI } from '../services/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';

interface LocationState {
  email?: string;
  password?: string;
  name?: string;
  userType?: 'candidate' | 'interviewer';
}

export default function VerifyEmail() {
  const navigate = useNavigate();
  const { state } = useLocation();
  const { login } = useAuth();
  const initial = (state as LocationState) ?? {};
  const [email, setEmail] = useState(initial.email ?? '');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);

  useEffect(() => {
    if (!initial.email) setInfo('Enter the email you registered with and the 6-digit code we just sent.');
    else setInfo(`Check ${initial.email} for a 6-digit verification code.`);
  }, [initial.email]);

  const onConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const { confirmSignUp, signIn, fetchAuthSession, fetchUserAttributes } = await import('aws-amplify/auth');
      await confirmSignUp({ username: email, confirmationCode: code });

      // Auto-sign-in if we still have the password from the register flow
      if (initial.password) {
        await signIn({ username: email, password: initial.password });

        // Step 1: Persist the just-signed-in token to localStorage so the
        // axios interceptor sends a valid Bearer header on the very next
        // call (otherwise updateType below 401s using the previous user's
        // stale token).
        const initialSession = await fetchAuthSession();
        const initialToken = initialSession.tokens?.idToken?.toString() ?? '';
        localStorage.setItem('hiresphere_token', initialToken);

        // Step 2: Set custom:userType in Cognito. If this fails we surface
        // the error — silent failure here is what causes interviewer signups
        // to silently re-corrupt as candidate on the first profile save.
        if (initial.userType) {
          await authAPI.updateType(initial.userType);
        }

        // Step 3: Force a token refresh so the new ID token includes the
        // just-set custom:userType. Then persist the refreshed token so the
        // first /api/users/profile call carries the correct role.
        const session = await fetchAuthSession({ forceRefresh: true });
        const attrs = await fetchUserAttributes();
        const idToken = session.tokens?.idToken?.toString() ?? '';
        login(idToken, {
          userId: attrs.sub ?? '',
          email: attrs.email ?? email,
          name: attrs.name ?? initial.name ?? email,
          userType: (attrs['custom:userType'] as 'candidate' | 'interviewer')
            ?? initial.userType
            ?? 'candidate',
        });
        navigate('/dashboard');
      } else {
        navigate('/login');
      }
    } catch (err: unknown) {
      setError((err as { message?: string }).message ?? 'Verification failed. Check the code and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const onResend = async () => {
    setError('');
    setInfo('');
    setResending(true);
    try {
      const { resendSignUpCode } = await import('aws-amplify/auth');
      await resendSignUpCode({ username: email });
      setInfo(`A new code was sent to ${email}.`);
    } catch (err: unknown) {
      setError((err as { message?: string }).message ?? 'Could not resend code.');
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-sm border border-slate-200 p-8">
        <div className="text-[1.5rem] font-extrabold text-slate-900 mb-1.5">Verify your email</div>
        <div className="text-sm text-slate-500 mb-6">{info}</div>

        {error && <Alert variant="destructive" className="mb-4">⚠ {error}</Alert>}

        <form onSubmit={onConfirm} className="space-y-4">
          <div>
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              disabled={!!initial.email}
            />
          </div>
          <div>
            <Label htmlFor="code">Verification code</Label>
            <Input
              id="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.trim())}
              placeholder="123456"
              required
            />
          </div>

          <Button type="submit" className="w-full" disabled={submitting || !code}>
            {submitting ? 'Verifying…' : 'Verify and continue'}
          </Button>
        </form>

        <div className="mt-5 text-sm text-slate-500 flex items-center justify-between">
          <button
            type="button"
            onClick={onResend}
            disabled={resending || !email}
            className="text-indigo-600 hover:underline disabled:opacity-50"
          >
            {resending ? 'Sending…' : 'Resend code'}
          </button>
          <Link to="/login" className="text-indigo-600 hover:underline">
            Back to sign in
          </Link>
        </div>
      </div>
    </div>
  );
}
