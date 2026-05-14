import axios, { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { User, Profile, Booking, Challenge, Message, Conversation, Payment, Rating, InterviewPackage, EvaluationReport, Annotation } from '../types';

const BASE_URL = (import.meta.env.VITE_API_URL as string | undefined) || '';

const api = axios.create({ baseURL: BASE_URL });

api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const token = localStorage.getItem('hiresphere_token');
  if (token && config.headers) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (res: AxiosResponse) => res,
  (err: unknown) => {
    if ((err as { response?: { status?: number } }).response?.status === 401) {
      localStorage.removeItem('hiresphere_token');
      localStorage.removeItem('hiresphere_user');
      window.location.href = '/login';
    }
    return Promise.reject(err);
  }
);

export const authAPI = {
  signup: (data: { email: string; password: string; name: string; userType: string }) =>
    api.post<{ token: string; user: User }>('/api/auth/signup', data),
  signin: (data: { email: string; password: string }) =>
    api.post<{ token: string; user: User }>('/api/auth/signin', data),
  signout: (): Promise<AxiosResponse> => api.post('/api/auth/signout'),
  me: () => api.get<{ user: User }>('/api/auth/me'),
  updateType: (userType: string) => api.post('/api/auth/update-type', { userType }),
  updateName: (name: string) =>
    api.put<{ token?: string; user: User }>('/api/auth/name', { name }),
};

export const usersAPI = {
  getProfile: (id?: string) =>
    id
      ? api.get<{ profile: Profile; interviewer?: Profile }>(`/api/users/interviewers/${id}`)
      : api.get<{ profile: Profile }>('/api/users/profile'),
  updateProfile: (data: Partial<Profile>) => api.put<{ profile: Profile }>('/api/users/profile', data),
  getInterviewers: (params?: Record<string, string>) =>
    api.get<{ interviewers: Profile[] }>('/api/users/interviewers', { params }),
  getInterviewer: (id: string) => api.get<{ interviewer?: Profile; profile?: Profile }>(`/api/users/interviewers/${id}`),
  updateAvailability: (data: { availability: string[] }) =>
    api.put('/api/users/availability', data),
};

export const bookingsAPI = {
  create: (data: Partial<Booking>) => api.post<{ booking: Booking }>('/api/bookings/', data),
  list: () => api.get<{ bookings: Booking[] }>('/api/bookings/'),
  get: (id: string) => api.get<{ booking: Booking }>(`/api/bookings/${id}`),
  accept: (id: string): Promise<AxiosResponse> => api.patch(`/api/bookings/${id}/accept`),
  reject: (id: string): Promise<AxiosResponse> => api.patch(`/api/bookings/${id}/reject`),
  complete: (id: string): Promise<AxiosResponse> => api.patch(`/api/bookings/${id}/complete`),
  updateStatus: (id: string, status: string): Promise<AxiosResponse> => {
    if (status === 'accepted') return api.patch(`/api/bookings/${id}/accept`);
    if (status === 'rejected') return api.patch(`/api/bookings/${id}/reject`);
    return api.patch(`/api/bookings/${id}/complete`);
  },
};

export const challengesAPI = {
  submit: (data: Partial<Challenge>) => api.post<{ challenge: Challenge }>('/api/challenges/', data),
  create: (data: Partial<Challenge>) => api.post<{ challenge: Challenge }>('/api/challenges/', data),
  list: () => api.get<{ challenges: Challenge[] }>('/api/challenges/'),
  get: (id: string) => api.get<{ challenge: Challenge }>(`/api/challenges/${id}`),
  evaluate: (id: string, data: { feedback: string; score: number }): Promise<AxiosResponse> =>
    api.post(`/api/challenges/${id}/evaluate`, data),
  submitFeedback: (id: string, data: { rating: number; feedback: string }): Promise<AxiosResponse> =>
    api.post(`/api/challenges/${id}/evaluate`, { score: data.rating, feedback: data.feedback }),
};

export const paymentsAPI = {
  create: (data: { bookingId: string; interviewerId: string; amount: number; currency?: string }) =>
    api.post<{ paymentId: string; clientSecret: string; amount: number; currency: string }>(
      '/api/payments/', data
    ),
  list: () => api.get<{ payments: Payment[] }>('/api/payments/'),
  get: (id: string) => api.get<{ payment: Payment }>(`/api/payments/${id}`),
  getByBooking: (bookingId: string) => api.get<{ payment: Payment }>(`/api/payments/booking/${bookingId}`),
  refund: (id: string) => api.post(`/api/payments/${id}/refund`),
};

export const messagesAPI = {
  send: (data: { receiverId: string; receiverName?: string; content: string }): Promise<AxiosResponse> =>
    api.post('/api/messages/', data),
  conversations: () => api.get<{ conversations: Conversation[] }>('/api/messages/conversations'),
  getMessages: (userId: string) =>
    api.get<{ messages: Message[] }>(`/api/messages/conversations/${userId}`),
  getConversation: (userId: string) =>
    api.get<{ messages: Message[] }>(`/api/messages/conversations/${userId}`),
};

export const ratingsAPI = {
  submit: (data: { interviewerId: string; bookingId: string; stars: number; comment?: string }) =>
    api.post<{ rating: Rating }>('/api/users/ratings', data),
  getForInterviewer: (interviewerId: string) =>
    api.get<{ ratings: Rating[]; avgRating: number; count: number }>(`/api/users/ratings/interviewer/${interviewerId}`),
};

export const packagesAPI = {
  create: (data: Omit<InterviewPackage, 'packageId' | 'interviewerId' | 'interviewerName' | 'createdAt'>) =>
    api.post<{ package: InterviewPackage }>('/api/users/packages', data),
  list: (interviewerId?: string) =>
    api.get<{ packages: InterviewPackage[] }>('/api/users/packages', { params: interviewerId ? { interviewerId } : undefined }),
  get: (id: string) =>
    api.get<{ package: InterviewPackage }>(`/api/users/packages/${id}`),
  delete: (id: string): Promise<AxiosResponse> =>
    api.delete(`/api/users/packages/${id}`),
};

export const reportsAPI = {
  upload: (bookingId: string, data: Omit<EvaluationReport, 'uploadedAt'>) =>
    api.post<{ report: EvaluationReport }>(`/api/bookings/${bookingId}/report`, data),
  get: (bookingId: string) =>
    api.get<{ report: EvaluationReport }>(`/api/bookings/${bookingId}/report`),
};

export const sessionsAPI = {
  join: (bookingId: string) =>
    api.post<{ session: { sessionId: string; hostId: string; guestId?: string; status: string }; role: 'host' | 'guest' }>(
      `/api/bookings/${bookingId}/session`
    ),
  sendSignal: (bookingId: string, type: string, data: string): Promise<AxiosResponse> =>
    api.post(`/api/bookings/${bookingId}/session/signal`, { type, data }),
  getSignals: (bookingId: string) =>
    api.get<{ signals: Array<{ type: string; data: string; from: string; createdAt: string }>; status: string }>(
      `/api/bookings/${bookingId}/session/signals`
    ),
  end: (bookingId: string): Promise<AxiosResponse> =>
    api.delete(`/api/bookings/${bookingId}/session`),
};

export const annotationsAPI = {
  save: (challengeId: string, annotations: Annotation[]): Promise<AxiosResponse> =>
    api.post(`/api/challenges/${challengeId}/annotate`, { annotations }),
};
