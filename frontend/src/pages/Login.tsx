import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { authAPI } from '../services/api';
import { useAuth } from '../contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Alert } from '@/components/ui/alert';
import { FieldError } from '@/components/ui/field-error';
import { loginSchema, type LoginForm } from '@/lib/schemas';

const IS_LOCAL = !import.meta.env.VITE_PROJECT_ENV || import.meta.env.VITE_PROJECT_ENV === 'local';

export default function Login() {
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
  });
  const [error, setError] = useState('');
  const { login } = useAuth();
  const navigate = useNavigate();

  const onSubmit = async (data: LoginForm) => {
    setError('');
    try {
      if (IS_LOCAL) {
        // ── Local: custom JWT auth ────────────────────────────────────────
        const res = await authAPI.signin(data);
        login(res.data.token, res.data.user);
      } else {
        // ── Cloud: AWS Cognito via Amplify ────────────────────────────────
        const { signIn, fetchAuthSession, fetchUserAttributes } = await import('aws-amplify/auth');
        await signIn({ username: data.email, password: data.password });
        const session = await fetchAuthSession();
        const attrs = await fetchUserAttributes();
        const idToken = session.tokens?.idToken?.toString() ?? '';
        // Store the Cognito ID token — used as Bearer token for API calls
        login(idToken, {
          userId: attrs.sub ?? '',
          email: attrs.email ?? '',
          name: attrs.name ?? attrs.email ?? '',
          userType: (attrs['custom:userType'] as 'candidate' | 'interviewer') ?? 'candidate',
        });
      }
      navigate('/dashboard');
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } }; message?: string }).response?.data?.message
        ?? (err as { message?: string }).message
        ?? 'Sign in failed. Please try again.';
      setError(msg);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-white lg:flex-row lg:items-stretch lg:bg-slate-900">
      {/* Left branding panel */}
      <div className="flex flex-row items-center px-7 py-5 w-full bg-gradient-to-br from-indigo-950 via-indigo-900 to-purple-900 relative overflow-hidden lg:flex-[0_0_60%] lg:w-[60%] lg:flex-col lg:justify-center lg:px-12 lg:py-[60px]">
        <div className="absolute -top-[30%] -right-[20%] w-[60%] pb-[60%] bg-[radial-gradient(circle,rgba(99,102,241,0.25)_0%,transparent_70%)] rounded-full hidden lg:block" />
        <div className="flex items-center gap-3 lg:mb-12">
          <div className="w-11 h-11 bg-gradient-to-br from-indigo-400 to-indigo-500 rounded-xl grid place-items-center text-[1.3rem] shadow-[0_8px_24px_rgba(99,102,241,0.22)]">⚡</div>
          <span className="text-[1.35rem] font-extrabold text-white">HireSphere</span>
        </div>
        <h1 className="hidden lg:block text-[2.4rem] font-extrabold text-white leading-tight mb-4 tracking-tight">Ace your next<br />tech interview.</h1>
        <p className="hidden lg:block text-base text-white/60 leading-relaxed max-w-[340px]">
          Practice with senior engineers from top companies. Get real feedback, build confidence.
        </p>
        <div className="hidden lg:flex mt-10 flex-col gap-3.5">
          {[
            { icon: '🎯', text: 'Personalized mock interviews' },
            { icon: '⭐', text: 'Expert feedback & scoring' },
            { icon: '🚀', text: 'Land offers faster' },
          ].map(({ icon, text }) => (
            <div key={text} className="flex items-center gap-3 text-white/80 text-sm">
              <div className="w-[34px] h-[34px] rounded-[9px] bg-white/10 grid place-items-center text-base shrink-0">{icon}</div>
              {text}
            </div>
          ))}
        </div>
      </div>

      {/* Right form panel */}
      <div className="flex-1 flex flex-col justify-center px-5 py-6 w-full bg-white overflow-y-auto self-center sm:px-7 sm:py-10 sm:max-w-[480px] lg:flex-[0_0_40%] lg:w-[40%] lg:max-w-none lg:self-auto lg:px-11 lg:py-[52px]">
        <div className="text-[1.65rem] font-extrabold text-slate-900 mb-1.5 tracking-tight">Welcome back</div>
        <div className="text-sm text-slate-500 mb-8">Sign in to your account to continue</div>

        {error && <Alert variant="destructive">⚠ {error}</Alert>}

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="mb-4">
            <Label htmlFor="email">Email address</Label>
            <Input
              id="email"
              type="email"
              placeholder="you@example.com"
              {...register('email')}
            />
            <FieldError error={errors.email} />
          </div>
          <div className="mb-4">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              placeholder="••••••••"
              {...register('password')}
            />
            <FieldError error={errors.password} />
          </div>
          <Button type="submit" className="w-full" size="lg" disabled={isSubmitting}>
            {isSubmitting ? (
              <><div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> Signing in...</>
            ) : 'Sign In →'}
          </Button>
        </form>

        <div className="text-center text-[0.85rem] text-slate-500 mt-6">
          Don't have an account? <Link to="/register" className="text-indigo-500 no-underline font-semibold hover:underline">Create one free</Link>
        </div>
      </div>
    </div>
  );
}
