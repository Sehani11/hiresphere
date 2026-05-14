import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useAuth } from '../contexts/AuthContext';
import { useProfile, useUpdateProfile, usePackages, useCreatePackage, useDeletePackage } from '../hooks/useApi';
import { authAPI } from '../services/api';
import { profileSchema, type ProfileForm } from '@/lib/schemas';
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
import { cn } from '@/lib/utils';

const DOMAINS = ['Backend', 'Frontend', 'DevOps', 'AI/ML', 'Mobile', 'System Design', 'Algorithms'];
const INTERVIEWER_LEVELS = ['Senior', 'Staff', 'Principal'];
const CANDIDATE_LEVELS = ['Entry Level', 'Junior', 'Mid-Level', 'Senior'];
const SKILLS = ['React', 'Node.js', 'Python', 'Java', 'Go', 'TypeScript', 'AWS', 'Docker', 'Kubernetes', 'System Design'];
const INTERVIEW_TYPES = ['DSA', 'System Design', 'Behavioral', 'Frontend', 'Backend', 'DevOps'];

const CHIP_BASE = 'inline-flex items-center py-[5px] px-3 rounded-full text-[0.78rem] font-semibold cursor-pointer border-[1.5px] border-slate-200 bg-white text-slate-500 transition-all select-none hover:border-indigo-300 hover:text-indigo-500 hover:bg-violet-50';
const CHIP_ACTIVE = 'bg-gradient-to-br from-indigo-100 to-violet-200 border-indigo-500 text-indigo-700';

// ── Packages manager (interviewer only) ──────────────────────────────────────
function PackagesManager() {
  const { data: packages = [] } = usePackages();
  const createMutation = useCreatePackage();
  const deleteMutation = useDeletePackage();
  const { toast } = useToast();
  const [form, setForm] = useState({ title: '', description: '', sessions: '3', price: '', interviewTypes: [] as string[] });
  const [showForm, setShowForm] = useState(false);

  const toggleType = (t: string) =>
    setForm((f) => ({ ...f, interviewTypes: f.interviewTypes.includes(t) ? f.interviewTypes.filter((x) => x !== t) : [...f.interviewTypes, t] }));

  const handleCreate = async () => {
    if (!form.title || !form.price) { toast('Title and price are required.', 'error'); return; }
    try {
      await createMutation.mutateAsync({ title: form.title, description: form.description, sessions: Number(form.sessions), price: Number(form.price), interviewTypes: form.interviewTypes });
      toast('Package created!', 'success');
      setForm({ title: '', description: '', sessions: '3', price: '', interviewTypes: [] });
      setShowForm(false);
    } catch { toast('Failed to create package.', 'error'); }
  };

  return (
    <Card className="mt-5">
      <div className="text-[0.95rem] font-bold mb-4 text-slate-900 uppercase tracking-wide flex items-center gap-2 after:content-[''] after:flex-1 after:h-px after:bg-slate-200">
        Interview Packages
      </div>
      {packages.length > 0 && (
        <div className="flex flex-col gap-3 mb-4">
          {packages.map((pkg) => (
            <div key={pkg.packageId} className="flex justify-between items-start gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50">
              <div>
                <div className="font-semibold text-slate-900">{pkg.title}</div>
                <div className="text-sm text-slate-500">{pkg.sessions} sessions · ${pkg.price}</div>
                {pkg.description && <div className="text-xs text-slate-400 mt-0.5">{pkg.description}</div>}
              </div>
              <Button size="sm" variant="destructive"
                disabled={deleteMutation.isPending}
                onClick={() => deleteMutation.mutate(pkg.packageId, { onError: () => toast('Failed to delete.', 'error') })}>
                Remove
              </Button>
            </div>
          ))}
        </div>
      )}
      {!showForm ? (
        <Button size="sm" variant="secondary" onClick={() => setShowForm(true)}>+ Add Package</Button>
      ) : (
        <div className="p-4 bg-slate-50 rounded-xl border border-slate-200">
          <div className="mb-3">
            <Label>Package Title *</Label>
            <Input placeholder="e.g. FAANG Prep Bundle" value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} />
          </div>
          <div className="mb-3">
            <Label>Description</Label>
            <Textarea rows={2} placeholder="What's included..." value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
          </div>
          <div className="flex gap-3 mb-3">
            <div className="flex-1">
              <Label>Sessions</Label>
              <Select value={form.sessions} onChange={(e) => setForm((f) => ({ ...f, sessions: e.target.value }))}>
                {['2', '3', '5', '10'].map((n) => <option key={n}>{n}</option>)}
              </Select>
            </div>
            <div className="flex-1">
              <Label>Total Price ($)</Label>
              <Input type="number" min={0} placeholder="150" value={form.price} onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))} />
            </div>
          </div>
          <div className="mb-3">
            <Label>Interview Types</Label>
            <div className="flex flex-wrap gap-2 mt-1.5">
              {INTERVIEW_TYPES.map((t) => (
                <span key={t} className={cn(CHIP_BASE, form.interviewTypes.includes(t) && CHIP_ACTIVE)} onClick={() => toggleType(t)}>{t}</span>
              ))}
            </div>
          </div>
          <div className="flex gap-2">
            <Button size="sm" onClick={handleCreate} disabled={createMutation.isPending}>Create</Button>
            <Button size="sm" variant="ghost" onClick={() => setShowForm(false)}>Cancel</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────
export default function ProfilePage() {
  const { user, login } = useAuth();
  const { data: profile, isLoading: loading, error: queryError } = useProfile();
  const updateMutation = useUpdateProfile();
  const { toast } = useToast();

  const { register, handleSubmit, formState: { errors }, reset, watch, setValue } = useForm<ProfileForm>({
    resolver: zodResolver(profileSchema),
  });

  const isCandidate = user!.userType === 'candidate';

  // watched chip arrays
  const skills = watch('skills') ?? [];
  const specializations = watch('specializations') ?? [];
  const interviewTypes = watch('interviewTypes') ?? [];

  useEffect(() => {
    if (profile) {
      // Derive firstName/lastName from the stored name when they haven't been
      // saved individually yet (e.g. accounts created before this feature).
      const sourceName = profile.name ?? user?.name ?? '';
      const spaceIdx = sourceName.indexOf(' ');
      const derivedFirst = spaceIdx === -1 ? sourceName : sourceName.slice(0, spaceIdx);
      const derivedLast = spaceIdx === -1 ? '' : sourceName.slice(spaceIdx + 1);

      reset({
        firstName: profile.firstName || derivedFirst,
        lastName: profile.lastName || derivedLast,
        bio: profile.bio ?? '',
        domain: profile.domain ?? '',
        experienceLevel: profile.experienceLevel ?? '',
        experience: String(profile.experience ?? ''),
        hourlyRate: String(profile.hourlyRate ?? ''),
        skills: (profile.skills as string[] | undefined) ?? [],
        specializations: profile.specializations ?? [],
        interviewTypes: profile.interviewTypes ?? [],
        linkedIn: profile.linkedIn ?? '',
        github: (profile as unknown as { github?: string }).github ?? '',
        availability: Array.isArray(profile.availability)
          ? (profile.availability as string[]).join('\n')
          : (profile.availability ?? ''),
      });
    }
  }, [profile, reset, user?.name]);

  const toggle = (field: 'skills' | 'specializations' | 'interviewTypes', value: string) => {
    const current = (field === 'skills' ? skills : field === 'specializations' ? specializations : interviewTypes);
    setValue(field, current.includes(value) ? current.filter((x) => x !== value) : [...current, value]);
  };

  const onSubmit = async (data: ProfileForm) => {
    try {
      const combinedName = [data.firstName?.trim(), data.lastName?.trim()].filter(Boolean).join(' ');
      let nextToken: string | null = null;
      if (combinedName && combinedName !== user!.name) {
        const nameRes = await authAPI.updateName(combinedName);
        nextToken = nameRes.data.token ?? null;
      }
      const payload = {
        ...data,
        name: combinedName || user!.name,
        experience: data.experience ? Number(data.experience) : undefined,
        hourlyRate: data.hourlyRate ? Number(data.hourlyRate) : undefined,
      };
      const r = await updateMutation.mutateAsync(payload);
      const updatedUser = r.data.profile;
      const tokenForLogin = nextToken ?? localStorage.getItem('hiresphere_token');
      if (tokenForLogin) {
        login(tokenForLogin, { ...user!, ...(updatedUser ?? {}), name: combinedName || user!.name });
      }
      toast('Profile updated successfully!', 'success');
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } }).response?.data?.message;
      toast(msg || 'Failed to update profile.', 'error');
    }
  };

  if (loading) return (
    <div className="flex items-center justify-center gap-3 py-20 text-slate-500 text-sm font-medium">
      <div className="w-[22px] h-[22px] border-[2.5px] border-slate-200 border-t-indigo-500 rounded-full animate-spin shrink-0" />
      Loading profile...
    </div>
  );

  return (
    <div className="max-w-[1100px] w-full mx-auto py-9 px-7 max-sm:py-5 max-sm:px-3.5">
      <div className="text-[1.65rem] font-extrabold text-slate-900 tracking-tight leading-tight mb-7 max-sm:text-[1.35rem]">My Profile</div>
      {queryError && <Alert variant="destructive" className="mb-4">Failed to load profile.</Alert>}

      <div className="flex gap-6 flex-wrap">
        {/* Account summary */}
        <Card className="flex-1 min-w-[240px]">
          <div className="text-[0.95rem] font-bold mb-4 text-slate-900 uppercase tracking-wide flex items-center gap-2 after:content-[''] after:flex-1 after:h-px after:bg-slate-200">Account</div>
          <p><strong>Name:</strong> {user!.name}</p>
          <p><strong>Email:</strong> {user!.email}</p>
          <p><strong>Type:</strong> <Badge variant="default">{user!.userType}</Badge></p>
        </Card>

        {/* Profile details form */}
        <Card className="flex-[3] min-w-[300px]">
          <div className="text-[0.95rem] font-bold mb-4 text-slate-900 uppercase tracking-wide flex items-center gap-2 after:content-[''] after:flex-1 after:h-px after:bg-slate-200">
            Profile Details
          </div>
          <form onSubmit={handleSubmit(onSubmit)}>

            {/* ── Candidate fields ───────────────────────────────── */}
            {isCandidate && (
              <>
                <div className="flex gap-3 flex-wrap">
                  <div className="mb-4 flex-1">
                    <Label>First Name</Label>
                    <Input {...register('firstName')} placeholder="Jane" />
                  </div>
                  <div className="mb-4 flex-1">
                    <Label>Last Name</Label>
                    <Input {...register('lastName')} placeholder="Smith" />
                  </div>
                </div>

                <div className="mb-4">
                  <Label>Bio</Label>
                  <Textarea rows={3} {...register('bio')} placeholder="Tell interviewers about yourself, your goals, what you're preparing for..." />
                </div>

                <div className="flex gap-3 flex-wrap">
                  <div className="mb-4 flex-1">
                    <Label>Target Domain</Label>
                    <Select {...register('domain')}>
                      <option value="">Select domain</option>
                      {DOMAINS.map((d) => <option key={d}>{d}</option>)}
                    </Select>
                  </div>
                  <div className="mb-4 flex-1">
                    <Label>Experience Level</Label>
                    <Select {...register('experienceLevel')}>
                      <option value="">Select level</option>
                      {CANDIDATE_LEVELS.map((l) => <option key={l}>{l}</option>)}
                    </Select>
                  </div>
                </div>

                <div className="mb-4">
                  <Label>Skills</Label>
                  <div className="flex flex-wrap gap-2 mt-1.5">
                    {SKILLS.map((s) => (
                      <span key={s} className={cn(CHIP_BASE, skills.includes(s) && CHIP_ACTIVE)} onClick={() => toggle('skills', s)}>{s}</span>
                    ))}
                  </div>
                </div>

                <div className="mb-4">
                  <Label>Interview Types to Practice</Label>
                  <div className="flex flex-wrap gap-2 mt-1.5">
                    {INTERVIEW_TYPES.map((t) => (
                      <span key={t} className={cn(CHIP_BASE, interviewTypes.includes(t) && CHIP_ACTIVE)} onClick={() => toggle('interviewTypes', t)}>{t}</span>
                    ))}
                  </div>
                </div>

                <div className="flex gap-3 flex-wrap">
                  <div className="mb-4 flex-1">
                    <Label>LinkedIn URL</Label>
                    <Input type="url" {...register('linkedIn')} placeholder="https://linkedin.com/in/..." />
                    <FieldError error={errors.linkedIn} />
                  </div>
                  <div className="mb-4 flex-1">
                    <Label>GitHub URL</Label>
                    <Input type="url" {...register('github')} placeholder="https://github.com/..." />
                    <FieldError error={errors.github} />
                  </div>
                </div>
              </>
            )}

            {/* ── Interviewer fields ─────────────────────────────── */}
            {!isCandidate && (
              <>
                <div className="flex gap-3 flex-wrap">
                  <div className="mb-4 flex-1">
                    <Label>First Name</Label>
                    <Input {...register('firstName')} placeholder="Jane" />
                  </div>
                  <div className="mb-4 flex-1">
                    <Label>Last Name</Label>
                    <Input {...register('lastName')} placeholder="Smith" />
                  </div>
                </div>

                <div className="mb-4">
                  <Label>Bio</Label>
                  <Textarea rows={3} {...register('bio')} placeholder="Your background, expertise, what candidates can expect from your sessions..." />
                </div>

                <div className="flex gap-3 flex-wrap">
                  <div className="mb-4 flex-1">
                    <Label>Domain</Label>
                    <Select {...register('domain')}>
                      <option value="">Select domain</option>
                      {DOMAINS.map((d) => <option key={d}>{d}</option>)}
                    </Select>
                  </div>
                  <div className="mb-4 flex-1">
                    <Label>Experience Level</Label>
                    <Select {...register('experienceLevel')}>
                      <option value="">Select level</option>
                      {INTERVIEWER_LEVELS.map((l) => <option key={l}>{l}</option>)}
                    </Select>
                  </div>
                </div>

                <div className="flex gap-3 flex-wrap">
                  <div className="mb-4 flex-1">
                    <Label>Years of Experience</Label>
                    <Input type="number" min={0} {...register('experience')} placeholder="8" />
                  </div>
                  <div className="mb-4 flex-1">
                    <Label>Hourly Rate ($)</Label>
                    <Input type="number" min={0} {...register('hourlyRate')} placeholder="50" />
                  </div>
                </div>

                <div className="mb-4">
                  <Label>Specializations</Label>
                  <div className="flex flex-wrap gap-2 mt-1.5">
                    {SKILLS.map((s) => (
                      <span key={s} className={cn(CHIP_BASE, specializations.includes(s) && CHIP_ACTIVE)} onClick={() => toggle('specializations', s)}>{s}</span>
                    ))}
                  </div>
                </div>

                <div className="mb-4">
                  <Label>Interview Types Offered</Label>
                  <div className="flex flex-wrap gap-2 mt-1.5">
                    {INTERVIEW_TYPES.map((t) => (
                      <span key={t} className={cn(CHIP_BASE, interviewTypes.includes(t) && CHIP_ACTIVE)} onClick={() => toggle('interviewTypes', t)}>{t}</span>
                    ))}
                  </div>
                </div>

                <div className="mb-4">
                  <Label>LinkedIn URL</Label>
                  <Input type="url" {...register('linkedIn')} placeholder="https://linkedin.com/in/..." />
                  <FieldError error={errors.linkedIn} />
                </div>

                <div className="mb-4">
                  <Label>Availability Notes</Label>
                  <Textarea rows={2} {...register('availability')} placeholder="e.g. Weekdays 6–8pm EST, weekends flexible" />
                </div>
              </>
            )}

            <Button type="submit" disabled={updateMutation.isPending}>
              {updateMutation.isPending ? 'Saving...' : 'Save Changes'}
            </Button>
          </form>
        </Card>
      </div>

      {!isCandidate && <PackagesManager />}
    </div>
  );
}
