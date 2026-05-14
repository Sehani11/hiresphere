export interface User {
  userId: string;
  email: string;
  name: string;
  userType: 'candidate' | 'interviewer';
}

export interface Profile extends User {
  bio?: string;
  firstName?: string;
  lastName?: string;
  skills?: string[];
  domain?: string;
  experienceLevel?: string;
  experience?: number;
  hourlyRate?: number;
  specializations?: string[];
  availability?: string | string[];
  interviewTypes?: string[];
  linkedIn?: string;
  github?: string;
  avgRating?: number;
  ratingCount?: number;
  updatedAt?: string;
}

export interface Booking {
  bookingId: string;
  candidateId: string;
  candidateName?: string;
  interviewerId: string;
  interviewerName?: string;
  scheduledAt: string;
  interviewType: string;
  duration?: number;
  notes?: string;
  price?: number;
  status: 'pending' | 'accepted' | 'rejected' | 'completed';
  createdAt: string;
  updatedAt?: string;
}

export interface Challenge {
  challengeId: string;
  candidateId: string;
  candidateName?: string;
  title: string;
  description?: string;
  domain?: string;
  difficulty?: string;
  githubLink?: string;
  solutionUrl?: string;
  tags?: string[];
  status: 'submitted' | 'evaluated';
  feedback?: string | null;
  score?: number | null;
  evaluatorId?: string | null;
  evaluatorName?: string | null;
  submittedAt?: string;
  evaluatedAt?: string;
}

export interface Message {
  conversationId: string;
  messageId: string;
  senderId: string;
  senderName?: string;
  receiverId: string;
  receiverName?: string;
  content: string;
  sentAt: string;
  createdAt?: string;
}

export interface Payment {
  paymentId: string;
  bookingId: string;
  candidateId: string;
  candidateName?: string;
  interviewerId: string;
  amount: number;
  currency: string;
  stripePaymentIntentId?: string;
  clientSecret?: string;
  status: 'pending' | 'succeeded' | 'failed' | 'refunded';
  createdAt: string;
  updatedAt?: string;
}

export interface Conversation {
  userId: string;
  otherUserId: string;
  otherUserName: string;
  conversationId: string;
  lastMessage: string;
  lastMessageAt: string;
}

export interface Rating {
  ratingId: string;
  interviewerId: string;
  candidateId: string;
  candidateName: string;
  bookingId: string;
  stars: number;
  comment: string;
  createdAt: string;
}

export interface InterviewPackage {
  packageId: string;
  interviewerId: string;
  interviewerName?: string;
  title: string;
  description: string;
  sessions: number;
  price: number;
  interviewTypes: string[];
  createdAt: string;
}

export interface EvaluationReport {
  summary: string;
  strengths: string;
  improvements: string;
  score: number | null;
  recommendation: string;
  uploadedAt: string;
}

export interface Annotation {
  line?: number;
  section?: string;
  comment: string;
}
