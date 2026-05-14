import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useBookings, useUpdateBookingStatus, useUploadReport, useEvaluationReport, useBookingPayment } from '../hooks/useApi';
import { Booking } from '../types';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/alert';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/toast';

const STATUS_VARIANT: Record<string, 'default' | 'warning' | 'success' | 'destructive' | 'secondary'> = {
  pending: 'warning', accepted: 'success', rejected: 'destructive', completed: 'default',
};

const PAYMENT_STATUS_VARIANT: Record<string, 'warning' | 'success' | 'destructive' | 'secondary'> = {
  pending: 'warning', succeeded: 'success', failed: 'destructive', refunded: 'secondary',
};

const PAYMENT_STATUS_LABEL: Record<string, string> = {
  pending: 'Payment Pending',
  succeeded: 'Payment Received',
  failed: 'Payment Failed',
  refunded: 'Payment Refunded',
};

function BookingPaymentStatus({ bookingId, isCandidate }: { bookingId: string; isCandidate: boolean }) {
  const { data: payment } = useBookingPayment(bookingId);
  const navigate = useNavigate();
  if (!payment) return null;
  return (
    <div className="flex flex-col items-end gap-1.5">
      <Badge variant={PAYMENT_STATUS_VARIANT[payment.status] ?? 'secondary'} dot>
        💳 {PAYMENT_STATUS_LABEL[payment.status] ?? payment.status}
      </Badge>
      {isCandidate && payment.status === 'pending' && (
        <Button size="sm" variant="default" onClick={() => navigate('/payments')}>
          💳 Pay Now
        </Button>
      )}
    </div>
  );
}

function ReportPanel({ booking, userType }: { booking: Booking; userType: string }) {
  const { data: report, isLoading } = useEvaluationReport(booking.bookingId);
  const uploadMutation = useUploadReport();
  const { toast } = useToast();
  const [form, setForm] = useState({ summary: '', strengths: '', improvements: '', score: '', recommendation: '' });
  const [showForm, setShowForm] = useState(false);

  const handleUpload = async () => {
    if (!form.summary) { toast('Summary is required.', 'error'); return; }
    try {
      await uploadMutation.mutateAsync({
        bookingId: booking.bookingId,
        data: { summary: form.summary, strengths: form.strengths, improvements: form.improvements, score: form.score ? Number(form.score) : null, recommendation: form.recommendation },
      });
      toast('Evaluation report uploaded!', 'success');
      setShowForm(false);
    } catch {
      toast('Failed to upload report.', 'error');
    }
  };

  if (isLoading) return null;

  if (report) {
    return (
      <div className="mt-3 p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
        <div className="text-sm font-bold text-emerald-800 mb-2">📋 Evaluation Report</div>
        <p className="text-sm text-slate-700 mb-1"><strong>Summary:</strong> {report.summary}</p>
        {report.strengths && <p className="text-sm text-slate-700 mb-1"><strong>Strengths:</strong> {report.strengths}</p>}
        {report.improvements && <p className="text-sm text-slate-700 mb-1"><strong>Areas to improve:</strong> {report.improvements}</p>}
        {report.score !== null && <p className="text-sm text-slate-700 mb-1"><strong>Score:</strong> {report.score}/100</p>}
        {report.recommendation && <p className="text-sm text-slate-700"><strong>Recommendation:</strong> {report.recommendation}</p>}
      </div>
    );
  }

  if (userType === 'interviewer' && booking.status === 'completed') {
    return (
      <div className="mt-3">
        {!showForm ? (
          <Button size="sm" variant="ghost" onClick={() => setShowForm(true)}>📋 Upload Evaluation Report</Button>
        ) : (
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
            <div className="text-sm font-bold text-slate-800 mb-3">Upload Evaluation Report</div>
            <div className="mb-2">
              <Label>Summary *</Label>
              <Textarea rows={2} placeholder="Overall performance summary..." value={form.summary} onChange={(e) => setForm((f) => ({ ...f, summary: e.target.value }))} />
            </div>
            <div className="mb-2">
              <Label>Strengths</Label>
              <Textarea rows={2} placeholder="What the candidate did well..." value={form.strengths} onChange={(e) => setForm((f) => ({ ...f, strengths: e.target.value }))} />
            </div>
            <div className="mb-2">
              <Label>Areas to Improve</Label>
              <Textarea rows={2} placeholder="Where the candidate should improve..." value={form.improvements} onChange={(e) => setForm((f) => ({ ...f, improvements: e.target.value }))} />
            </div>
            <div className="flex gap-3 mb-2">
              <div className="flex-1">
                <Label>Score (0–100)</Label>
                <Input type="number" min={0} max={100} placeholder="85" value={form.score} onChange={(e) => setForm((f) => ({ ...f, score: e.target.value }))} />
              </div>
              <div className="flex-1">
                <Label>Recommendation</Label>
                <Input placeholder="Hire / Strong Hire / No Hire" value={form.recommendation} onChange={(e) => setForm((f) => ({ ...f, recommendation: e.target.value }))} />
              </div>
            </div>
            <div className="flex gap-2 mt-3">
              <Button size="sm" onClick={handleUpload} disabled={uploadMutation.isPending}>Upload</Button>
              <Button size="sm" variant="ghost" onClick={() => setShowForm(false)}>Cancel</Button>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (userType === 'candidate' && booking.status === 'completed') {
    return <p className="mt-2 text-xs text-slate-400">No evaluation report yet.</p>;
  }

  return null;
}

export default function Bookings() {
  const { user } = useAuth();
  const { data: bookings = [], isLoading: loading, error: queryError } = useBookings();
  const updateMutation = useUpdateBookingStatus();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [filter, setFilter] = useState('all');

  const isInterviewer = user!.userType === 'interviewer';

  const queryErrorMsg = queryError ? 'Failed to load bookings.' : '';

  const updateStatus = (bookingId: string, status: string) => {
    updateMutation.mutate({ bookingId, status }, {
      onSuccess: () => toast(`Booking ${status} successfully!`, 'success'),
      onError: () => toast('Failed to update booking status.', 'error'),
    });
  };

  const visible = filter === 'all' ? bookings : bookings.filter((b) => b.status === filter);

  return (
    <div className="max-w-[1100px] w-full mx-auto py-9 px-7 max-sm:py-5 max-sm:px-3.5">
      <div className="text-[1.65rem] font-extrabold text-slate-900 tracking-tight leading-tight max-sm:text-[1.35rem]">Bookings</div>
      <div className="flex items-end gap-3.5 flex-wrap my-6 bg-white rounded-[14px] p-[18px] border border-slate-200 shadow-sm max-sm:p-3.5 max-sm:gap-2.5">
        {['all', 'pending', 'accepted', 'completed', 'rejected'].map((s) => (
          <Button
            key={s}
            size="sm"
            variant={filter === s ? 'default' : 'ghost'}
            onClick={() => setFilter(s)}
          >
            {s.charAt(0).toUpperCase() + s.slice(1)}
          </Button>
        ))}
      </div>
      {queryErrorMsg && <Alert variant="destructive">{queryErrorMsg}</Alert>}
      {loading ? (
        <div className="flex items-center justify-center gap-3 py-20 text-slate-500 text-sm font-medium"><div className="w-[22px] h-[22px] border-[2.5px] border-slate-200 border-t-indigo-500 rounded-full animate-spin shrink-0" />Loading bookings...</div>
      ) : visible.length === 0 ? (
        <div className="text-center py-20 px-6 text-slate-500">
          <div className="text-[3.2rem] mb-3.5 block">📅</div>
          <h3 className="text-[1.1rem] font-bold text-slate-900 mb-1.5">No bookings found</h3>
          <p className="text-sm max-w-[300px] mx-auto leading-relaxed">{filter === 'all' ? 'Your bookings will appear here.' : `No ${filter} bookings.`}</p>
        </div>
      ) : (
        visible.map((b) => (
          <Card key={b.bookingId} className="mb-3">
            <div className="flex justify-between items-start gap-4 max-sm:flex-col max-sm:gap-3">
              <div className="flex items-start gap-3.5 flex-1 min-w-0">
                <div className="w-[42px] h-[42px] rounded-[11px] bg-gradient-to-br from-indigo-100 to-violet-200 grid place-items-center text-[1.1rem] shrink-0">🎯</div>
                <div className="flex-1 min-w-0">
                  <h4 className="text-[0.95rem] font-bold mb-1 text-slate-900">{b.interviewType} Interview</h4>
                  <p className="text-[0.82rem] text-slate-500 m-0">
                    {user!.userType === 'candidate'
                      ? `Interviewer: ${b.interviewerName || b.interviewerId}`
                      : `Candidate: ${b.candidateName || b.candidateId}`}
                    {' · '}{new Date(b.scheduledAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    {b.duration ? ` · ${b.duration} min` : ''}
                  </p>
                  {b.notes && <p className="text-xs mt-1 text-slate-500">📌 {b.notes}</p>}
                  <ReportPanel booking={b} userType={user!.userType} />
                </div>
              </div>
              <div className="flex flex-col items-end gap-2 shrink-0 max-sm:flex-row max-sm:self-start max-sm:flex-wrap">
                <Badge variant={STATUS_VARIANT[b.status] ?? 'secondary'} dot>
                  {b.status.charAt(0).toUpperCase() + b.status.slice(1)}
                </Badge>
                <BookingPaymentStatus bookingId={b.bookingId} isCandidate={!isInterviewer} />
                {b.status === 'accepted' && (
                  <Button size="sm" variant="default" onClick={() => navigate(`/sessions/${b.bookingId}`)}>
                    🎥 Join Session
                  </Button>
                )}
                {isInterviewer && b.status === 'pending' && (
                  <div className="flex gap-1.5">
                    <Button size="sm" variant="success" onClick={() => updateStatus(b.bookingId, 'accepted')}>✓ Accept</Button>
                    <Button size="sm" variant="destructive" onClick={() => updateStatus(b.bookingId, 'rejected')}>✗ Decline</Button>
                  </div>
                )}
                {b.status === 'accepted' && isInterviewer && (
                  <Button size="sm" variant="ghost" onClick={() => updateStatus(b.bookingId, 'completed')}>
                    ✓ Mark Done
                  </Button>
                )}
              </div>
            </div>
          </Card>
        ))
      )}
    </div>
  );
}
