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
import { registerSchema, type RegisterForm } from '@/lib/schemas';
import { cn } from '@/lib/utils';

const IS_LOCAL = !import.meta.env.VITE_PROJECT_ENV || import.meta.env.VITE_PROJECT_ENV === 'local';

export default function Register() {
  const { register, handleSubmit, watch, setValue, formState: { errors, isSubmitting } } = useForm<RegisterForm>({
    resolver: zodResolver(registerSchema),
  });
  const [error, setError] = useState('');
  const { login } = useAuth();
  const navigate = useNavigate();
  const userType = watch('userType');

  const onSubmit = async (data: RegisterForm) => {
    setError('');
    try {
      if (IS_LOCAL) {
        // ── Local: custom JWT auth ────────────────────────────────────────
        const res = await authAPI.signup(data);
        login(res.data.token, res.data.user);
      } else {
        // ── Cloud: AWS Cognito via Amplify ────────────────────────────────
        const { signUp } = await import('aws-amplify/auth');
        const result = await signUp({
          username: data.email,
          password: data.password,
          options: {
            userAttributes: {
              email: data.email,
              name: data.name,
            },
          },
        });
        // Cognito sends a verification code by email. Send the user to the
        // verification page; we pass password+name+userType so we can
        // auto-sign-in and call /update-type once the code is confirmed.
        if (!result.isSignUpComplete) {
          navigate('/verify-email', {
            state: {
              email: data.email,
              password: data.password,
              name: data.name,
              userType: data.userType,
            },
          });
          return;
        }
        // Edge case: pool was configured to skip verification — sign in directly.
        // Same custom:userType / forceRefresh dance as VerifyEmail.tsx so the
        // first profile save uses a JWT that includes custom:userType.
        const { signIn, fetchAuthSession } = await import('aws-amplify/auth');
        await signIn({ username: data.email, password: data.password });
        // Persist the just-signed-in token so updateType doesn't 401 by
        // sending a previous user's stale Bearer.
        const initialSession = await fetchAuthSession();
        localStorage.setItem('hiresphere_token', initialSession.tokens?.idToken?.toString() ?? '');
        await authAPI.updateType(data.userType);
        const session = await fetchAuthSession({ forceRefresh: true });
        const idToken = session.tokens?.idToken?.toString() ?? '';
        login(idToken, {
          userId: '',
          email: data.email,
          name: data.name,
          userType: data.userType as 'candidate' | 'interviewer',
        });
      }
      navigate('/dashboard');
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } }; message?: string }).response?.data?.message
        ?? (err as { message?: string }).message
        ?? 'Registration failed. Please try again.';
      setError(msg);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-white lg:flex-row lg:items-stretch lg:bg-slate-900">
      <div className="flex flex-row items-center px-7 py-5 w-full bg-gradient-to-br from-indigo-950 via-indigo-900 to-purple-900 relative overflow-hidden lg:flex-[0_0_60%] lg:w-[60%] lg:flex-col lg:justify-center lg:px-12 lg:py-[60px]">
        <div className="absolute -top-[30%] -right-[20%] w-[60%] pb-[60%] bg-[radial-gradient(circle,rgba(99,102,241,0.25)_0%,transparent_70%)] rounded-full hidden lg:block" />
        <div className="flex items-center gap-3 lg:mb-12">
          <div className="w-11 h-11 bg-gradient-to-br from-indigo-400 to-indigo-500 rounded-xl grid place-items-center text-[1.3rem] shadow-[0_8px_24px_rgba(99,102,241,0.22)]">⚡</div>
          <span className="text-[1.35rem] font-extrabold text-white">HireSphere</span>
        </div>
        <h1 className="hidden lg:block text-[2.4rem] font-extrabold text-white leading-tight mb-4 tracking-tight">Start your<br />interview journey.</h1>
        <p className="hidden lg:block text-base text-white/60 leading-relaxed max-w-[340px]">
          Join thousands of candidates and interviewers building careers together.
        </p>
        <div className="hidden lg:flex mt-10 flex-col gap-3.5">
          {[
            { icon: '🎯', text: 'Choose your role & start immediately' },
            { icon: '🔒', text: 'Secure & private sessions' },
            { icon: '💡', text: 'Real-world coding challenges' },
          ].map(({ icon, text }) => (
            <div key={text} className="flex items-center gap-3 text-white/80 text-sm">
              <div className="w-[34px] h-[34px] rounded-[9px] bg-white/10 grid place-items-center text-base shrink-0">{icon}</div>
              {text}
            </div>
          ))}
        </div>
      </div>

      <div className="flex-1 flex flex-col justify-center px-5 py-6 w-full bg-white overflow-y-auto self-center sm:px-7 sm:py-10 sm:max-w-[480px] lg:flex-[0_0_40%] lg:w-[40%] lg:max-w-none lg:self-auto lg:px-11 lg:py-[52px]">
        <div className="text-[1.65rem] font-extrabold text-slate-900 mb-1.5 tracking-tight">Create your account</div>
        <div className="text-sm text-slate-500 mb-8">Join HireSphere — it's free to get started</div>

        {error && <Alert variant="destructive">⚠ {error}</Alert>}

        <div className="flex gap-3 mb-5 max-sm:gap-2">
          {[
            { type: 'candidate' as const, icon: '🎯', label: 'Candidate', desc: 'Practice & get evaluated' },
            { type: 'interviewer' as const, icon: '🧑‍💼', label: 'Interviewer', desc: 'Conduct mock interviews' },
          ].map(({ type, icon, label, desc }) => (
            <div
              key={type}
              className={cn(
                'flex-1 text-center py-4 px-3 border-2 border-slate-200 rounded-[14px] cursor-pointer transition-all bg-white hover:border-indigo-300 hover:bg-violet-50',
                userType === type && 'border-indigo-500 bg-gradient-to-br from-violet-50 to-indigo-100 shadow-[0_0_0_3px_rgba(99,102,241,0.12)]'
              )}
              onClick={() => setValue('userType', type, { shouldValidate: true })}
            >
              <span className="text-[1.7rem] mb-1.5 block">{icon}</span>
              <h4 className="text-[0.88rem] font-bold mb-0.5 text-slate-900">{label}</h4>
              <p className="text-[0.75rem] text-slate-500 m-0 leading-snug">{desc}</p>
            </div>
          ))}
          {errors.userType && <p className="text-xs text-red-500 w-full">{errors.userType.message}</p>}
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="mb-4">
            <Label htmlFor="name">Full Name</Label>
            <Input
              id="name"
              type="text"
              placeholder="John Doe"
              {...register('name')}
            />
            <FieldError error={errors.name} />
          </div>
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
            <Label htmlFor="password">
              Password <span className="font-normal text-slate-400">(min. 8 characters)</span>
            </Label>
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
              <><div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" /> Creating account...</>
            ) : 'Create Account →'}
          </Button>
        </form>

        <div className="text-center text-[0.85rem] text-slate-500 mt-6">
          Already have an account? <Link to="/login" className="text-indigo-500 no-underline font-semibold hover:underline">Sign in</Link>
        </div>
      </div>
    </div>
  );
}
