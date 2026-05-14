import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useInterviewer, useCreateBooking, useInterviewerRatings, useSubmitRating, usePackages } from '../hooks/useApi';
import { useAuth } from '../contexts/AuthContext';
import { bookingSchema, type BookingForm } from '@/lib/schemas';
import { FieldError } from '@/components/ui/field-error';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select } from '@/components/ui/select';
import { Alert } from '@/components/ui/alert';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/toast';
import { paymentsAPI } from '../services/api';

const INTERVIEW_TYPES = ['DSA', 'System Design', 'Behavioral', 'Frontend', 'Backend', 'DevOps'];

function StarRating({ value, count }: { value?: number; count?: number }) {
  if (!value) return <span className="text-sm text-slate-400">No ratings yet</span>;
  return (
    <span className="flex items-center gap-1 text-sm">
      {Array.from({ length: 5 }).map((_, i) => (
        <span key={i} className={i < Math.floor(value) ? 'text-amber-400 text-lg' : (i === Math.floor(value) && value % 1 >= 0.5 ? 'text-amber-300 text-lg' : 'text-slate-200 text-lg')}>★</span>
      ))}
      <span className="text-slate-600 font-semibold ml-1">{value.toFixed(1)}</span>
      {count ? <span className="text-slate-400 text-xs">({count} reviews)</span> : null}
    </span>
  );
}

function RatingForm({ interviewerId, bookingId, onDone }: { interviewerId: string; bookingId: string; onDone: () => void }) {
  const [stars, setStars] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState('');
  const submitRating = useSubmitRating();
  const { toast } = useToast();

  const handleSubmit = async () => {
    if (!stars) { toast('Please select a star rating.', 'error'); return; }
    try {
      await submitRating.mutateAsync({ interviewerId, bookingId, stars, comment });
      toast('Rating submitted!', 'success');
      onDone();
    } catch {
      toast('Failed to submit rating.', 'error');
    }
  };

  return (
    <div className="mt-4 p-4 bg-amber-50 rounded-xl border border-amber-200">
      <div className="text-sm font-semibold text-slate-700 mb-2">Rate this interviewer</div>
      <div className="flex gap-1 mb-3">
        {[1, 2, 3, 4, 5].map((s) => (
          <button key={s} type="button"
            className={`text-2xl transition-colors ${s <= (hover || stars) ? 'text-amber-400' : 'text-slate-200'}`}
            onMouseEnter={() => setHover(s)} onMouseLeave={() => setHover(0)}
            onClick={() => setStars(s)}>★</button>
        ))}
      </div>
      <Textarea rows={2} placeholder="Optional comment..." value={comment} onChange={(e) => setComment(e.target.value)} className="mb-2" />
      <div className="flex gap-2">
        <Button size="sm" onClick={handleSubmit} disabled={submitRating.isPending}>Submit</Button>
        <Button size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </div>
  );
}

export default function InterviewerProfile() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { data: profile = null, isLoading: loading, error: queryError } = useInterviewer(id);
  const { data: ratingsData } = useInterviewerRatings(id);
  const { data: packages = [] } = usePackages(id);
  const bookMutation = useCreateBooking();
  const { toast } = useToast();
  const [showRatingForm, setShowRatingForm] = useState(false);
  const [lastBookingId, setLastBookingId] = useState<string | null>(null);
  const [paymentLoading, setPaymentLoading] = useState(false);

  const { register, handleSubmit, formState: { errors }, reset } = useForm<BookingForm>({
    resolver: zodResolver(bookingSchema),
    defaultValues: { scheduledAt: '', duration: '60', interviewType: 'DSA', notes: '' },
  });

  const onSubmit = async (data: BookingForm) => {
    if (!id) return;
    try {
      const res = await bookMutation.mutateAsync({ interviewerId: id, ...data, duration: Number(data.duration) });
      const booking = (res.data as { booking?: { bookingId?: string } }).booking;
      const bookingId = booking?.bookingId ?? null;
      setLastBookingId(bookingId);
      toast('Booking request sent! Waiting for interviewer confirmation.', 'success');
      reset();

      // Trigger payment if the interviewer has a rate
      if (bookingId && profile?.hourlyRate && profile.hourlyRate > 0) {
        setPaymentLoading(true);
        try {
          const durationHours = Number(data.duration) / 60;
          const amount = Math.round(profile.hourlyRate * durationHours * 100); // cents
          await paymentsAPI.create({ bookingId, interviewerId: id, amount });
          toast('Payment initiated successfully.', 'success');
        } catch {
          toast('Booking created but payment initiation failed. You can retry from Bookings.', 'error');
        } finally {
          setPaymentLoading(false);
        }
      }
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } }).response?.data?.message;
      toast(msg || 'Booking failed. Please try again.', 'error');
    }
  };

  if (loading) return <div className="flex items-center justify-center gap-3 py-20 text-slate-500 text-sm font-medium"><div className="w-[22px] h-[22px] border-[2.5px] border-slate-200 border-t-indigo-500 rounded-full animate-spin shrink-0" />Loading profile...</div>;
  if (!profile) return <div className="max-w-[1100px] w-full mx-auto py-9 px-7"><Alert variant="destructive">{queryError ? 'Interviewer not found.' : 'Profile not found.'}</Alert></div>;

  const availText = Array.isArray(profile.availability)
    ? profile.availability.join(', ')
    : profile.availability ?? '';

  return (
    <div className="max-w-[1100px] w-full mx-auto py-9 px-7 max-sm:py-5 max-sm:px-3.5">
      <Button variant="secondary" size="sm" className="mb-4" onClick={() => navigate(-1)}>← Back</Button>
      <div className="flex gap-6 flex-wrap items-start">
        {/* Left: Profile info */}
        <div className="flex-[2] min-w-[280px] flex flex-col gap-5">
          <Card>
            <h2 className="mb-1">{profile.name}</h2>
            <p className="mb-2 text-slate-500">
              {profile.domain && <Badge variant="default" className="mr-2">{profile.domain}</Badge>}
              {profile.experienceLevel && <Badge variant="secondary">{profile.experienceLevel}</Badge>}
            </p>
            <div className="mb-3">
              <StarRating value={ratingsData?.avgRating} count={ratingsData?.count} />
            </div>
            {profile.bio && <p className="mb-4">{profile.bio}</p>}
            <div className="mb-4">
              <strong>Specializations</strong>
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                {(profile.specializations ?? []).map((s) => (
                  <Badge key={s} variant="default">{s}</Badge>
                ))}
              </div>
            </div>
            {profile.experience && <p><strong>Experience:</strong> {profile.experience} years</p>}
            {profile.hourlyRate !== undefined && (
              <p><strong>Rate:</strong> {profile.hourlyRate ? `$${profile.hourlyRate}/hr` : 'Free'}</p>
            )}
            {availText && (
              <p className="mt-1"><strong>Availability:</strong> <span className="text-emerald-700">{availText}</span></p>
            )}
            {profile.linkedIn && (
              <p className="mt-1"><strong>LinkedIn:</strong>{' '}
                <a href={profile.linkedIn} target="_blank" rel="noreferrer">{profile.linkedIn}</a>
              </p>
            )}
            <div className="flex gap-2 mt-3 flex-wrap">
              <Button variant="outline" onClick={() => navigate(`/messages/${id}`, { state: { name: profile.name } })}>
                💬 Send a Message
              </Button>
              {user!.userType === 'candidate' && (
                <Button variant="ghost" size="sm" onClick={() => setShowRatingForm((v) => !v)}>
                  ⭐ Leave a Review
                </Button>
              )}
            </div>
            {showRatingForm && user!.userType === 'candidate' && lastBookingId && (
              <RatingForm interviewerId={id!} bookingId={lastBookingId} onDone={() => setShowRatingForm(false)} />
            )}
            {showRatingForm && user!.userType === 'candidate' && !lastBookingId && (
              <Alert className="mt-3">Book a session first before leaving a review.</Alert>
            )}
          </Card>

          {/* Bundled Packages */}
          {packages.length > 0 && (
            <Card>
              <div className="text-[0.95rem] font-bold mb-3 text-slate-900 uppercase tracking-wide flex items-center gap-2 after:content-[''] after:flex-1 after:h-px after:bg-slate-200">
                Interview Packages
              </div>
              <div className="flex flex-col gap-3">
                {packages.map((pkg) => (
                  <div key={pkg.packageId} className="rounded-xl border border-slate-200 p-4 bg-slate-50">
                    <div className="flex justify-between items-start gap-2">
                      <div>
                        <div className="font-bold text-slate-900">{pkg.title}</div>
                        {pkg.description && <div className="text-sm text-slate-500 mt-0.5">{pkg.description}</div>}
                        <div className="flex flex-wrap gap-1.5 mt-2">
                          {(pkg.interviewTypes ?? []).map((t) => <Badge key={t} variant="secondary">{t}</Badge>)}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-lg font-bold text-indigo-600">${pkg.price}</div>
                        <div className="text-xs text-slate-500">{pkg.sessions} session{pkg.sessions !== 1 ? 's' : ''}</div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Recent Reviews */}
          {(ratingsData?.ratings ?? []).length > 0 && (
            <Card>
              <div className="text-[0.95rem] font-bold mb-3 text-slate-900 uppercase tracking-wide flex items-center gap-2 after:content-[''] after:flex-1 after:h-px after:bg-slate-200">
                Reviews
              </div>
              <div className="flex flex-col gap-3">
                {(ratingsData?.ratings ?? []).slice(0, 5).map((r) => (
                  <div key={r.ratingId} className="border-b border-slate-100 pb-3 last:border-0 last:pb-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-amber-400">{'★'.repeat(r.stars)}{'☆'.repeat(5 - r.stars)}</span>
                      <span className="text-xs text-slate-500">{r.candidateName}</span>
                    </div>
                    {r.comment && <p className="text-sm text-slate-600">{r.comment}</p>}
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>

        {/* Right: Booking form */}
        {user!.userType === 'candidate' && (
          <Card className="flex-1 min-w-[260px]">
            <div className="text-[0.95rem] font-bold mb-4 text-slate-900 uppercase tracking-wide flex items-center gap-2 after:content-[''] after:flex-1 after:h-px after:bg-slate-200">Book a Session</div>
            <form onSubmit={handleSubmit(onSubmit)}>
              <div className="mb-4">
                <Label>Date &amp; Time</Label>
                <Input type="datetime-local" {...register('scheduledAt')} />
                <FieldError error={errors.scheduledAt} />
              </div>
              <div className="mb-4">
                <Label>Interview Type</Label>
                <Select {...register('interviewType')}>
                  {INTERVIEW_TYPES.map((t) => <option key={t}>{t}</option>)}
                </Select>
              </div>
              <div className="mb-4">
                <Label>Duration (minutes)</Label>
                <Select {...register('duration')}>
                  <option value="30">30 min</option>
                  <option value="60">60 min</option>
                  <option value="90">90 min</option>
                </Select>
              </div>
              <div className="mb-4">
                <Label>Notes (optional)</Label>
                <Textarea rows={3}
                  placeholder="Topics to cover, job description, etc."
                  {...register('notes')} />
              </div>
              {profile.hourlyRate ? (
                <div className="mb-4 p-3 bg-indigo-50 rounded-lg text-sm text-indigo-700">
                  Payment of <strong>${profile.hourlyRate}/hr</strong> will be initiated after booking.
                </div>
              ) : null}
              <Button type="submit" className="w-full" disabled={bookMutation.isPending || paymentLoading}>
                {paymentLoading ? 'Processing payment...' : bookMutation.isPending ? 'Sending...' : 'Send Booking Request'}
              </Button>
            </form>
          </Card>
        )}
      </div>
    </div>
  );
}
