import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { bookingsAPI, challengesAPI, messagesAPI, usersAPI, ratingsAPI, packagesAPI, reportsAPI, sessionsAPI, annotationsAPI, paymentsAPI } from '../services/api';
import { Booking, Challenge, Profile, Annotation } from '../types';
import { useAuth } from '../contexts/AuthContext';

// ── Query Keys ──────────────────────────────────────────────
export const queryKeys = {
  bookings: (uid: string) => ['bookings', uid] as const,
  challenges: (uid: string) => ['challenges', uid] as const,
  conversations: (uid: string) => ['conversations', uid] as const,
  messages: (uid: string, peerId: string) => ['messages', uid, peerId] as const,
  profile: (uid: string) => ['profile', uid] as const,
  interviewer: (id: string) => ['interviewer', id] as const,
  interviewers: (params?: Record<string, string>) => ['interviewers', params ?? {}] as const,
  dashboardStats: (uid: string) => ['dashboard-stats', uid] as const,
  payments: (uid: string) => ['payments', uid] as const,
  packages: (uid: string) => ['packages', uid] as const,
};

// ── Bookings ────────────────────────────────────────────────
export function useBookings() {
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  return useQuery({
    queryKey: queryKeys.bookings(uid),
    queryFn: async () => {
      const r = await bookingsAPI.list();
      return r.data.bookings ?? [];
    },
    enabled: !!uid,
  });
}

export function useUpdateBookingStatus() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  return useMutation({
    mutationFn: ({ bookingId, status }: { bookingId: string; status: string }) =>
      bookingsAPI.updateStatus(bookingId, status),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.bookings(uid) });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboardStats(uid) });
    },
  });
}

export function useCreateBooking() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  return useMutation({
    mutationFn: (data: Partial<Booking>) => bookingsAPI.create(data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.bookings(uid) });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboardStats(uid) });
    },
  });
}

// ── Challenges ──────────────────────────────────────────────
export function useChallenges() {
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  return useQuery({
    queryKey: queryKeys.challenges(uid),
    queryFn: async () => {
      const r = await challengesAPI.list();
      return r.data.challenges ?? [];
    },
    enabled: !!uid,
  });
}

export function useSubmitChallenge() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  return useMutation({
    mutationFn: (data: Partial<Challenge>) => challengesAPI.submit(data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.challenges(uid) });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboardStats(uid) });
    },
  });
}

export function useEvaluateChallenge() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: { feedback: string; score: number } }) =>
      challengesAPI.evaluate(id, data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.challenges(uid) });
    },
  });
}

// ── Messages / Conversations ────────────────────────────────
export function useConversations() {
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  return useQuery({
    queryKey: queryKeys.conversations(uid),
    queryFn: async () => {
      const r = await messagesAPI.conversations();
      return r.data.conversations ?? [];
    },
    enabled: !!uid,
  });
}

export function useMessages(peerId: string | null) {
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  return useQuery({
    queryKey: queryKeys.messages(uid, peerId ?? ''),
    queryFn: async () => {
      if (!peerId) return [];
      const r = await messagesAPI.getConversation(peerId);
      return r.data.messages ?? [];
    },
    enabled: !!uid && !!peerId,
  });
}

export function useSendMessage() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  return useMutation({
    mutationFn: (data: { receiverId: string; content: string; receiverName?: string }) =>
      messagesAPI.send(data),
    onSuccess: (_res, variables) => {
      void qc.invalidateQueries({ queryKey: queryKeys.messages(uid, variables.receiverId) });
      void qc.invalidateQueries({ queryKey: queryKeys.conversations(uid) });
    },
  });
}

// ── Profile ─────────────────────────────────────────────────
export function useProfile() {
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  return useQuery({
    queryKey: queryKeys.profile(uid),
    queryFn: async () => {
      const r = await usersAPI.getProfile();
      return r.data.profile ?? null;
    },
    enabled: !!uid,
  });
}

export function useUpdateProfile() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  return useMutation({
    mutationFn: (data: Partial<Profile>) => usersAPI.updateProfile(data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.profile(uid) });
    },
  });
}

// ── Interviewers ────────────────────────────────────────────
export function useInterviewers(params?: Record<string, string>) {
  return useQuery({
    queryKey: queryKeys.interviewers(params),
    queryFn: async () => {
      const r = await usersAPI.getInterviewers(params);
      return r.data.interviewers ?? [];
    },
  });
}

export function useInterviewer(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.interviewer(id ?? ''),
    queryFn: async () => {
      if (!id) return null;
      const r = await usersAPI.getInterviewer(id);
      return r.data.interviewer ?? r.data.profile ?? null;
    },
    enabled: !!id,
  });
}

// ── Ratings ─────────────────────────────────────────────────
export function useInterviewerRatings(interviewerId: string | undefined) {
  return useQuery({
    queryKey: ['ratings', interviewerId ?? ''],
    queryFn: async () => {
      if (!interviewerId) return { ratings: [], avgRating: 0, count: 0 };
      const r = await ratingsAPI.getForInterviewer(interviewerId);
      return r.data;
    },
    enabled: !!interviewerId,
  });
}

export function useSubmitRating() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { interviewerId: string; bookingId: string; stars: number; comment?: string }) =>
      ratingsAPI.submit(data),
    onSuccess: (_res, variables) => {
      void qc.invalidateQueries({ queryKey: ['ratings', variables.interviewerId] });
      void qc.invalidateQueries({ queryKey: ['interviewers'] });
    },
  });
}

// ── Packages ─────────────────────────────────────────────────
export function usePackages(interviewerId?: string) {
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  const key = interviewerId ?? uid;
  return useQuery({
    queryKey: queryKeys.packages(key),
    queryFn: async () => {
      const r = await packagesAPI.list(interviewerId);
      return r.data.packages ?? [];
    },
    enabled: !!key,
  });
}

export function useCreatePackage() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  return useMutation({
    mutationFn: packagesAPI.create,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.packages(uid) }),
  });
}

export function useDeletePackage() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  return useMutation({
    mutationFn: packagesAPI.delete,
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.packages(uid) }),
  });
}

// ── Evaluation Reports ───────────────────────────────────────
export function useEvaluationReport(bookingId: string | undefined) {
  return useQuery({
    queryKey: ['report', bookingId ?? ''],
    queryFn: async () => {
      if (!bookingId) return null;
      try {
        const r = await reportsAPI.get(bookingId);
        return r.data.report ?? null;
      } catch {
        return null;
      }
    },
    enabled: !!bookingId,
  });
}

export function useUploadReport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ bookingId, data }: { bookingId: string; data: Parameters<typeof reportsAPI.upload>[1] }) =>
      reportsAPI.upload(bookingId, data),
    onSuccess: (_res, variables) => void qc.invalidateQueries({ queryKey: ['report', variables.bookingId] }),
  });
}

// ── Sessions (WebRTC signaling) ──────────────────────────────
export function useJoinSession() {
  return useMutation({ mutationFn: (bookingId: string) => sessionsAPI.join(bookingId) });
}

// ── Payments ─────────────────────────────────────────────────
export function usePayments() {
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  return useQuery({
    queryKey: queryKeys.payments(uid),
    queryFn: async () => {
      const r = await paymentsAPI.list();
      return r.data.payments ?? [];
    },
    enabled: !!uid,
  });
}

export function useBookingPayment(bookingId: string | undefined) {
  return useQuery({
    queryKey: ['booking-payment', bookingId ?? ''],
    queryFn: async () => {
      if (!bookingId) return null;
      try {
        const r = await paymentsAPI.getByBooking(bookingId);
        return r.data.payment ?? null;
      } catch {
        return null;
      }
    },
    enabled: !!bookingId,
  });
}

export function usePayment(id: string | undefined) {
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  return useQuery({
    queryKey: ['payment', uid, id ?? ''],
    queryFn: async () => {
      if (!id) return null;
      const r = await paymentsAPI.get(id);
      return r.data.payment ?? null;
    },
    enabled: !!uid && !!id,
  });
}

export function useRefundPayment() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  return useMutation({
    mutationFn: (paymentId: string) => paymentsAPI.refund(paymentId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.payments(uid) }),
  });
}

// ── Annotations ──────────────────────────────────────────────
export function useSaveAnnotations() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  return useMutation({
    mutationFn: ({ challengeId, annotations }: { challengeId: string; annotations: Annotation[] }) =>
      annotationsAPI.save(challengeId, annotations),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.challenges(uid) }),
  });
}

// ── Dashboard (combined stats) ──────────────────────────────
export function useDashboardStats() {
  const { user } = useAuth();
  const uid = user?.userId ?? '';
  return useQuery({
    queryKey: queryKeys.dashboardStats(uid),
    queryFn: async () => {
      const [b, c, m] = await Promise.all([
        bookingsAPI.list().catch(() => ({ data: { bookings: [] as Booking[] } })),
        challengesAPI.list().catch(() => ({ data: { challenges: [] } })),
        messagesAPI.conversations().catch(() => ({ data: { conversations: [] } })),
      ]);
      const bookings = b.data.bookings ?? [];
      return {
        stats: {
          bookings: bookings.length,
          challenges: (c.data.challenges ?? []).length,
          messages: (m.data.conversations ?? []).length,
        },
        recentBookings: bookings.slice(0, 3),
      };
    },
    enabled: !!uid,
  });
}
