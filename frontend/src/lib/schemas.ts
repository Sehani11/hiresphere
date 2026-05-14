import { z } from 'zod';

const urlOrEmpty = z.union([z.url(), z.literal('')]);

export const loginSchema = z.object({
  email: z.string().min(1, 'Email is required').check(z.email({ error: 'Invalid email address' })),
  password: z.string().min(1, 'Password is required'),
});
export type LoginForm = z.infer<typeof loginSchema>;

export const registerSchema = z.object({
  name: z.string().min(1, 'Full name is required'),
  email: z.string().min(1, 'Email is required').check(z.email({ error: 'Invalid email address' })),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  userType: z.enum(['candidate', 'interviewer'], { error: 'Please select your account type' }),
});
export type RegisterForm = z.infer<typeof registerSchema>;

export const bookingSchema = z.object({
  scheduledAt: z.string().min(1, 'Date & time is required'),
  interviewType: z.string().min(1, 'Interview type is required'),
  duration: z.string(),
  notes: z.string().optional(),
});
export type BookingForm = z.infer<typeof bookingSchema>;

export const challengeSchema = z.object({
  title: z.string().min(1, 'Title is required'),
  description: z.string().min(1, 'Description is required'),
  domain: z.string(),
  difficulty: z.string(),
  solutionUrl: urlOrEmpty.optional(),
});
export type ChallengeForm = z.infer<typeof challengeSchema>;

export const feedbackSchema = z.object({
  rating: z.string().refine((v) => { const n = Number(v); return n >= 1 && n <= 10; }, 'Rating must be 1–10'),
  feedback: z.string().min(1, 'Feedback is required'),
});
export type FeedbackForm = z.infer<typeof feedbackSchema>;

export const profileSchema = z.object({
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  bio: z.string().optional(),
  domain: z.string().optional(),
  experienceLevel: z.string().optional(),
  experience: z.string().optional(),
  hourlyRate: z.string().optional(),
  skills: z.array(z.string()).optional(),
  specializations: z.array(z.string()).optional(),
  interviewTypes: z.array(z.string()).optional(),
  linkedIn: urlOrEmpty.optional(),
  github: urlOrEmpty.optional(),
  availability: z.string().optional(),
});
export type ProfileForm = z.infer<typeof profileSchema>;
