import { useState, useRef } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuth } from '../contexts/AuthContext';
import { useChallenges, useSubmitChallenge, useEvaluateChallenge, useSaveAnnotations } from '../hooks/useApi';
import axios from 'axios';
import { Challenge, Annotation } from '../types';
import { challengeSchema, feedbackSchema, type ChallengeForm, type FeedbackForm } from '@/lib/schemas';
import { FieldError } from '@/components/ui/field-error';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select } from '@/components/ui/select';
import { Alert } from '@/components/ui/alert';
import { Label } from '@/components/ui/label';
import { Modal } from '@/components/ui/modal';
import { useToast } from '@/components/ui/toast';

// ── Annotation panel (interviewers only) ─────────────────────────────────────
function AnnotationPanel({ challenge }: { challenge: Challenge }) {
  const saveAnnotations = useSaveAnnotations();
  const { toast } = useToast();
  const [annotations, setAnnotations] = useState<Annotation[]>(
    (challenge as Challenge & { annotations?: Annotation[] }).annotations ?? []
  );
  const [form, setForm] = useState({ line: '', section: '', comment: '' });
  const [open, setOpen] = useState(false);

  const addAnnotation = () => {
    if (!form.comment.trim()) { toast('Comment is required.', 'error'); return; }
    setAnnotations((prev) => [
      ...prev,
      { line: form.line ? Number(form.line) : undefined, section: form.section || undefined, comment: form.comment },
    ]);
    setForm({ line: '', section: '', comment: '' });
  };

  const removeAnnotation = (i: number) =>
    setAnnotations((prev) => prev.filter((_, idx) => idx !== i));

  const handleSave = async () => {
    try {
      await saveAnnotations.mutateAsync({ challengeId: challenge.challengeId, annotations });
      toast('Annotations saved!', 'success');
      setOpen(false);
    } catch {
      toast('Failed to save annotations.', 'error');
    }
  };

  return (
    <div className="mt-2">
      <Button size="sm" variant="ghost" onClick={() => setOpen((v) => !v)}>
        📌 {open ? 'Hide Annotations' : `Annotate${annotations.length ? ` (${annotations.length})` : ''}`}
      </Button>
      {open && (
        <div className="mt-2 p-3 bg-amber-50 border border-amber-200 rounded-xl">
          {annotations.length > 0 && (
            <div className="mb-3 flex flex-col gap-1.5">
              {annotations.map((a, i) => (
                <div key={i} className="flex items-start gap-2 text-sm bg-white border border-amber-100 rounded-lg px-3 py-2">
                  <div className="flex-1 min-w-0">
                    {a.line && <span className="text-xs font-mono text-amber-600 mr-2">L{a.line}</span>}
                    {a.section && <span className="text-xs font-semibold text-slate-500 mr-2">[{a.section}]</span>}
                    <span className="text-slate-700">{a.comment}</span>
                  </div>
                  <button onClick={() => removeAnnotation(i)} className="text-slate-300 hover:text-red-400 text-xs shrink-0">✕</button>
                </div>
              ))}
            </div>
          )}
          <div className="flex gap-2 mb-2">
            <Input
              type="number"
              placeholder="Line #"
              className="w-20"
              value={form.line}
              onChange={(e) => setForm((f) => ({ ...f, line: e.target.value }))}
            />
            <Input
              placeholder="Section (optional)"
              className="flex-1"
              value={form.section}
              onChange={(e) => setForm((f) => ({ ...f, section: e.target.value }))}
            />
          </div>
          <Textarea
            rows={2}
            placeholder="Annotation comment..."
            value={form.comment}
            onChange={(e) => setForm((f) => ({ ...f, comment: e.target.value }))}
            className="mb-2"
          />
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={addAnnotation}>+ Add</Button>
            <Button size="sm" onClick={handleSave} disabled={saveAnnotations.isPending || annotations.length === 0}>
              {saveAnnotations.isPending ? 'Saving…' : 'Save All'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

const DOMAINS = ['Backend', 'Frontend', 'DevOps', 'AI/ML', 'Mobile', 'System Design', 'Algorithms'];
const DIFFICULTIES = ['Easy', 'Medium', 'Hard'];
const DIFFICULTY_VARIANT: Record<string, 'success' | 'warning' | 'destructive'> = { Easy: 'success', Medium: 'warning', Hard: 'destructive' };
const STATUS_VARIANT: Record<string, 'warning' | 'success' | 'secondary'> = { submitted: 'warning', reviewed: 'success', pending: 'secondary' };

const BASE_URL = (import.meta.env.VITE_API_URL as string | undefined) || '';

async function getPresignedUrl(filename: string, contentType: string): Promise<{ uploadUrl: string; fileUrl: string }> {
  const token = localStorage.getItem('hiresphere_token');
  const res = await axios.post<{ uploadUrl: string; fileUrl: string }>(
    `${BASE_URL}/api/challenges/upload-url`,
    { filename, contentType },
    { headers: { Authorization: `Bearer ${token ?? ''}` } }
  );
  return res.data;
}

export default function Challenges() {
  const { user } = useAuth();
  const { data: challenges = [], isLoading: loading, error: queryError } = useChallenges();
  const submitMutation = useSubmitChallenge();
  const evaluateMutation = useEvaluateChallenge();
  const { toast } = useToast();
  const [showForm, setShowForm] = useState(false);
  const [selectedChallenge, setSelectedChallenge] = useState<Challenge | null>(null);
  const [detailChallenge, setDetailChallenge] = useState<Challenge | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { register: registerChallenge, handleSubmit: handleChallengeSubmit, formState: { errors: challengeErrors }, reset: resetChallenge } = useForm<ChallengeForm>({
    resolver: zodResolver(challengeSchema),
    defaultValues: { title: '', description: '', domain: 'Backend', difficulty: 'Medium', solutionUrl: '' },
  });

  const { register: registerFeedback, handleSubmit: handleFeedbackSubmit, formState: { errors: feedbackErrors }, reset: resetFeedback } = useForm<FeedbackForm>({
    resolver: zodResolver(feedbackSchema),
    defaultValues: { rating: '5', feedback: '' },
  });

  const onChallengeSubmit = async (data: ChallengeForm) => {
    try {
      let finalSolutionUrl = data.solutionUrl ?? '';

      // If a file was selected, upload it to S3 first
      if (uploadFile) {
        setUploading(true);
        try {
          const { uploadUrl, fileUrl } = await getPresignedUrl(uploadFile.name, uploadFile.type || 'application/octet-stream');
          await axios.put(uploadUrl, uploadFile, { headers: { 'Content-Type': uploadFile.type || 'application/octet-stream' } });
          finalSolutionUrl = fileUrl;
        } catch {
          toast('File upload failed. Falling back to URL if provided.', 'error');
        } finally {
          setUploading(false);
        }
      }

      await submitMutation.mutateAsync({ ...data, solutionUrl: finalSolutionUrl });
      toast('Challenge submitted successfully!', 'success');
      setShowForm(false);
      setUploadFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      resetChallenge();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } }).response?.data?.message;
      toast(msg || 'Failed to submit challenge.', 'error');
    }
  };

  const onFeedbackSubmit = async (data: FeedbackForm) => {
    if (!selectedChallenge) return;
    try {
      await evaluateMutation.mutateAsync({
        id: selectedChallenge.challengeId,
        data: { score: Number(data.rating), feedback: data.feedback },
      });
      setSelectedChallenge(null);
      resetFeedback();
      toast('Feedback submitted successfully!', 'success');
    } catch {
      toast('Failed to submit feedback.', 'error');
    }
  };

  return (
    <div className="max-w-[1100px] w-full mx-auto py-9 px-7 max-sm:py-5 max-sm:px-3.5">
      <div className="flex justify-between items-center mb-5">
        <div className="text-[1.65rem] font-extrabold text-slate-900 tracking-tight leading-tight max-sm:text-[1.35rem]" style={{ margin: 0 }}>Challenges</div>
        {user!.userType === 'candidate' && (
          <Button onClick={() => setShowForm(!showForm)} variant={showForm ? 'secondary' : 'default'}>
            {showForm ? '✕ Cancel' : '+ Submit Challenge'}
          </Button>
        )}
      </div>
      {queryError && <Alert variant="destructive" className="mb-4">Failed to load challenges.</Alert>}
      {showForm && (
        <Card className="mb-5">
          <div className="text-[0.95rem] font-bold mb-4 text-slate-900 uppercase tracking-wide flex items-center gap-2 after:content-[''] after:flex-1 after:h-px after:bg-slate-200">Submit a Challenge</div>
          <form onSubmit={handleChallengeSubmit(onChallengeSubmit)}>
            <div className="mb-4">
              <Label>Title</Label>
              <Input {...registerChallenge('title')} />
              <FieldError error={challengeErrors.title} />
            </div>
            <div className="mb-4">
              <Label>Description</Label>
              <Textarea rows={4} {...registerChallenge('description')} />
              <FieldError error={challengeErrors.description} />
            </div>
            <div className="flex gap-3 flex-wrap">
              <div className="mb-4 flex-1">
                <Label>Domain</Label>
                <Select {...registerChallenge('domain')}>
                  {DOMAINS.map((d) => <option key={d}>{d}</option>)}
                </Select>
              </div>
              <div className="mb-4 flex-1">
                <Label>Difficulty</Label>
                <Select {...registerChallenge('difficulty')}>
                  {DIFFICULTIES.map((d) => <option key={d}>{d}</option>)}
                </Select>
              </div>
            </div>
            <div className="mb-4">
              <Label>Upload Solution File (optional)</Label>
              <input
                ref={fileInputRef}
                type="file"
                accept=".py,.js,.ts,.java,.cpp,.c,.go,.rb,.zip,.pdf"
                onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                className="block w-full text-sm text-slate-500 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-indigo-50 file:text-indigo-700 hover:file:bg-indigo-100 mt-1"
              />
              {uploadFile && (
                <p className="text-xs text-emerald-600 mt-1">Selected: {uploadFile.name} ({(uploadFile.size / 1024).toFixed(1)} KB)</p>
              )}
            </div>
            <div className="mb-4">
              <Label>Or GitHub / Solution URL</Label>
              <Input {...registerChallenge('solutionUrl')}
                placeholder="https://github.com/..." />
              <FieldError error={challengeErrors.solutionUrl} />
            </div>
            <Button type="submit" disabled={submitMutation.isPending || uploading}>
              {uploading ? 'Uploading file...' : submitMutation.isPending ? 'Submitting...' : 'Submit Challenge'}
            </Button>
          </form>
        </Card>
      )}
      {selectedChallenge && (
        <Card className="mb-5">
          <div className="text-[0.95rem] font-bold mb-4 text-slate-900 uppercase tracking-wide flex items-center gap-2 after:content-[''] after:flex-1 after:h-px after:bg-slate-200">Review: {selectedChallenge.title}</div>
          <form onSubmit={handleFeedbackSubmit(onFeedbackSubmit)}>
            <div className="mb-4">
              <Label>Rating (1–10)</Label>
              <Input type="number" min={1} max={10} {...registerFeedback('rating')} />
              <FieldError error={feedbackErrors.rating} />
            </div>
            <div className="mb-4">
              <Label>Feedback</Label>
              <Textarea rows={4} {...registerFeedback('feedback')} />
              <FieldError error={feedbackErrors.feedback} />
            </div>
            <div className="flex gap-2.5">
              <Button type="submit" disabled={evaluateMutation.isPending}>
                {evaluateMutation.isPending ? 'Submitting...' : 'Submit Feedback'}
              </Button>
              <Button type="button" variant="secondary"
                onClick={() => setSelectedChallenge(null)}>Cancel</Button>
            </div>
          </form>
        </Card>
      )}
      {loading ? (
        <div className="flex items-center justify-center gap-3 py-20 text-slate-500 text-sm font-medium"><div className="w-[22px] h-[22px] border-[2.5px] border-slate-200 border-t-indigo-500 rounded-full animate-spin shrink-0" />Loading challenges...</div>
      ) : challenges.length === 0 ? (
        <div className="text-center py-20 px-6 text-slate-500">
          <div className="text-[3.2rem] mb-3.5 block">📝</div>
          <h3 className="text-[1.1rem] font-bold text-slate-900 mb-1.5">No challenges yet</h3>
          <p className="text-sm max-w-[300px] mx-auto leading-relaxed">{user!.userType === 'candidate' ? 'Submit your first challenge above.' : 'No challenges submitted yet.'}</p>
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-[18px] max-sm:grid-cols-1">
          {challenges.map((c) => (
            <Card
              key={c.challengeId}
              className={`flex flex-col transition-all hover:shadow-md hover:-translate-y-px ${user!.userType === 'candidate' ? 'cursor-pointer' : ''}`}
              onClick={user!.userType === 'candidate' ? () => setDetailChallenge(c) : undefined}
            >
              <div className="flex justify-between items-start gap-2.5 mb-2">
                <div>
                  <h4 className="m-0">{c.title}</h4>
                  <p className="text-sm mt-1 mb-0 text-slate-500">
                    {c.domain} · <Badge variant={STATUS_VARIANT[c.status] ?? 'secondary'}>{c.status}</Badge>
                  </p>
                </div>
                <Badge variant={DIFFICULTY_VARIANT[c.difficulty ?? ''] ?? 'secondary'}>{c.difficulty}</Badge>
              </div>
              <p className="text-sm mt-2.5 mb-3 text-slate-500">
                {c.description?.slice(0, 120)}{(c.description?.length ?? 0) > 120 ? '…' : ''}
              </p>
              {c.feedback && (
                <div className="bg-gradient-to-br from-emerald-50 to-emerald-100 border border-emerald-200 rounded-lg py-2.5 px-3.5 text-[0.85rem] my-2.5 text-emerald-800">
                  <strong>💬 Feedback</strong> · {c.score}/10 &mdash; {c.feedback}
                </div>
              )}
              <div className="mt-auto pt-3 border-t border-slate-200 flex gap-2 items-center flex-wrap">
                {user!.userType === 'interviewer' && c.status !== 'evaluated' && (
                  <Button size="sm" onClick={(e) => { e.stopPropagation(); setSelectedChallenge(c); }}>✏️ Review</Button>
                )}
                {(c.solutionUrl || c.githubLink) && (
                  <Button variant="ghost" size="sm" asChild onClick={(e) => e.stopPropagation()}>
                    <a href={c.solutionUrl || c.githubLink} target="_blank" rel="noreferrer">🔗 Solution</a>
                  </Button>
                )}
              </div>
              {user!.userType === 'interviewer' && <AnnotationPanel challenge={c} />}
            </Card>
          ))}
        </div>
      )}

      {/* ── Candidate challenge detail modal ──────────────────────────────── */}
      <Modal
        open={!!detailChallenge}
        onClose={() => setDetailChallenge(null)}
        title={detailChallenge?.title}
      >
        {detailChallenge && (
          <div>
            <div className="flex flex-wrap gap-2 mb-4">
              <Badge variant={DIFFICULTY_VARIANT[detailChallenge.difficulty ?? ''] ?? 'secondary'}>
                {detailChallenge.difficulty}
              </Badge>
              <Badge variant={STATUS_VARIANT[detailChallenge.status] ?? 'secondary'}>
                {detailChallenge.status}
              </Badge>
              {detailChallenge.domain && (
                <Badge variant="secondary">{detailChallenge.domain}</Badge>
              )}
            </div>

            {detailChallenge.description && (
              <div className="mb-4">
                <div className="text-xs font-bold text-slate-400 uppercase tracking-wide mb-1.5">Description</div>
                <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap m-0">{detailChallenge.description}</p>
              </div>
            )}

            {(detailChallenge.solutionUrl || detailChallenge.githubLink) && (
              <div className="mb-4">
                <div className="text-xs font-bold text-slate-400 uppercase tracking-wide mb-1.5">Solution</div>
                <a
                  href={detailChallenge.solutionUrl || detailChallenge.githubLink}
                  target="_blank"
                  rel="noreferrer"
                  className="text-indigo-600 text-sm underline underline-offset-2 break-all"
                >
                  {detailChallenge.solutionUrl || detailChallenge.githubLink}
                </a>
              </div>
            )}

            {detailChallenge.feedback && (
              <div className="bg-gradient-to-br from-emerald-50 to-emerald-100 border border-emerald-200 rounded-xl px-4 py-3 mb-4">
                <div className="text-xs font-bold text-emerald-700 uppercase tracking-wide mb-1">
                  Feedback · Score {detailChallenge.score}/10
                </div>
                <p className="text-sm text-emerald-800 leading-relaxed whitespace-pre-wrap m-0">{detailChallenge.feedback}</p>
              </div>
            )}

            <div className="border-t border-slate-100 pt-3 flex flex-col gap-1">
              {detailChallenge.submittedAt && (
                <p className="text-xs text-slate-400 m-0">
                  Submitted: {new Date(detailChallenge.submittedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                </p>
              )}
              {detailChallenge.evaluatedAt && (
                <p className="text-xs text-slate-400 m-0">
                  Evaluated: {new Date(detailChallenge.evaluatedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                </p>
              )}
              {detailChallenge.evaluatorName && (
                <p className="text-xs text-slate-400 m-0">Reviewed by: {detailChallenge.evaluatorName}</p>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
