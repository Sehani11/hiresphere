import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useInterviewers } from '../hooks/useApi';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Alert } from '@/components/ui/alert';

const DOMAINS = ['', 'Backend', 'Frontend', 'DevOps', 'AI/ML', 'Mobile'];
const LEVELS = ['', 'Senior', 'Staff', 'Principal'];
const INTERVIEW_TYPES = ['', 'DSA', 'System Design', 'Behavioral', 'Frontend', 'Backend', 'DevOps'];
const MIN_RATINGS = ['', '3', '4', '4.5'];

function StarRating({ value, count }: { value?: number; count?: number }) {
  if (!value) return <span className="text-xs text-slate-400">No ratings yet</span>;
  const full = Math.floor(value);
  const half = value - full >= 0.5;
  return (
    <span className="flex items-center gap-1 text-xs">
      {Array.from({ length: 5 }).map((_, i) => (
        <span key={i} className={i < full ? 'text-amber-400' : (i === full && half ? 'text-amber-300' : 'text-slate-200')}>★</span>
      ))}
      <span className="text-slate-500 ml-0.5">{value.toFixed(1)}{count ? ` (${count})` : ''}</span>
    </span>
  );
}

export default function SearchInterviewers() {
  const [filters, setFilters] = useState({ domain: '', experienceLevel: '', interviewType: '', search: '', availability: '', minRating: '' });
  const navigate = useNavigate();

  const params: Record<string, string> = {};
  if (filters.domain) params.domain = filters.domain;
  if (filters.experienceLevel) params.experienceLevel = filters.experienceLevel;
  if (filters.interviewType) params.interviewType = filters.interviewType;
  if (filters.search) params.search = filters.search;
  if (filters.availability) params.availability = filters.availability;
  if (filters.minRating) params.minRating = filters.minRating;

  const { data: interviewers = [], isLoading: loading, error: queryError } = useInterviewers(params);
  const error = queryError ? 'Failed to load interviewers. Make sure the services are running.' : '';

  const handleFilter = (key: keyof typeof filters, value: string) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <div className="max-w-[1100px] w-full mx-auto py-9 px-7 max-sm:py-5 max-sm:px-3.5">
      <div className="text-[1.65rem] font-extrabold text-slate-900 tracking-tight leading-tight max-sm:text-[1.35rem]">Find Interviewers</div>
      <div className="flex items-end gap-3.5 flex-wrap my-6 bg-white rounded-[14px] p-[18px] border border-slate-200 shadow-sm max-sm:p-3.5 max-sm:gap-2.5">
        <div className="flex flex-col gap-1.5 min-w-[150px] flex-1 max-sm:min-w-full">
          <label className="text-[0.78rem] font-semibold uppercase tracking-wide text-slate-500">Search</label>
          <Input placeholder="Name, skills..."
            value={filters.search} onChange={(e) => handleFilter('search', e.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5 min-w-[150px] flex-1 max-sm:min-w-full">
          <label className="text-[0.78rem] font-semibold uppercase tracking-wide text-slate-500">Domain</label>
          <Select value={filters.domain}
            onChange={(e) => handleFilter('domain', e.target.value)}>
            {DOMAINS.map((d) => <option key={d} value={d}>{d || 'All domains'}</option>)}
          </Select>
        </div>
        <div className="flex flex-col gap-1.5 min-w-[150px] flex-1 max-sm:min-w-full">
          <label className="text-[0.78rem] font-semibold uppercase tracking-wide text-slate-500">Experience Level</label>
          <Select value={filters.experienceLevel}
            onChange={(e) => handleFilter('experienceLevel', e.target.value)}>
            {LEVELS.map((l) => <option key={l} value={l}>{l || 'All levels'}</option>)}
          </Select>
        </div>
        <div className="flex flex-col gap-1.5 min-w-[150px] flex-1 max-sm:min-w-full">
          <label className="text-[0.78rem] font-semibold uppercase tracking-wide text-slate-500">Interview Type</label>
          <Select value={filters.interviewType}
            onChange={(e) => handleFilter('interviewType', e.target.value)}>
            {INTERVIEW_TYPES.map((t) => <option key={t} value={t}>{t || 'All types'}</option>)}
          </Select>
        </div>
        <div className="flex flex-col gap-1.5 min-w-[150px] flex-1 max-sm:min-w-full">
          <label className="text-[0.78rem] font-semibold uppercase tracking-wide text-slate-500">Availability</label>
          <Input placeholder="e.g. weekends, evenings..."
            value={filters.availability} onChange={(e) => handleFilter('availability', e.target.value)} />
        </div>
        <div className="flex flex-col gap-1.5 min-w-[130px] flex-1 max-sm:min-w-full">
          <label className="text-[0.78rem] font-semibold uppercase tracking-wide text-slate-500">Min Rating</label>
          <Select value={filters.minRating}
            onChange={(e) => handleFilter('minRating', e.target.value)}>
            {MIN_RATINGS.map((r) => <option key={r} value={r}>{r ? `${r}+ stars` : 'Any rating'}</option>)}
          </Select>
        </div>
        <Button variant="secondary" size="sm" onClick={() => {
          setFilters({ domain: '', experienceLevel: '', interviewType: '', search: '', availability: '', minRating: '' });
        }}>Clear</Button>
      </div>
      {error && <Alert variant="destructive">{error}</Alert>}
      {loading ? (
        <div className="flex items-center justify-center gap-3 py-20 text-slate-500 text-sm font-medium"><div className="w-[22px] h-[22px] border-[2.5px] border-slate-200 border-t-indigo-500 rounded-full animate-spin shrink-0" />Loading interviewers...</div>
      ) : interviewers.length === 0 ? (
        <div className="text-center py-20 px-6 text-slate-500">
          <div className="text-[3.2rem] mb-3.5 block">🔍</div>
          <h3 className="text-[1.1rem] font-bold text-slate-900 mb-1.5">No interviewers found</h3>
          <p className="text-sm max-w-[300px] mx-auto leading-relaxed">Try adjusting your filters or check back later.</p>
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-[18px] max-sm:grid-cols-1">
          {interviewers.map((iv) => {
            const initials = iv.name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase();
            const availText = Array.isArray(iv.availability)
              ? iv.availability.join(', ')
              : iv.availability ?? '';
            return (
              <Card key={iv.userId} className="cursor-pointer flex flex-col transition-all hover:shadow-[0_8px_30px_rgba(99,102,241,0.16)] hover:-translate-y-[3px]"
                onClick={() => navigate(`/interviewers/${iv.userId}`)}>
                <div className="flex items-start gap-3 mb-3">
                  <div className="w-[46px] h-[46px] rounded-xl bg-gradient-to-br from-indigo-400 to-violet-300 grid place-items-center text-[1.1rem] font-bold text-white shrink-0">{initials}</div>
                  <div className="flex-1 min-w-0">
                    <div className="text-base font-bold mb-0.5 text-slate-900">{iv.name}</div>
                    <div className="text-[0.8rem] text-slate-500 flex flex-wrap gap-1">
                      {iv.domain && <Badge variant="default" className="mr-1">{iv.domain}</Badge>}
                      {iv.experienceLevel && <Badge variant="secondary">{iv.experienceLevel}</Badge>}
                    </div>
                  </div>
                </div>
                <StarRating value={iv.avgRating} count={iv.ratingCount} />
                <div className="flex flex-wrap gap-[5px] my-2.5">
                  {(iv.specializations ?? []).slice(0, 4).map((s) => (
                    <Badge key={s} variant="secondary">{s}</Badge>
                  ))}
                </div>
                <div className="text-[0.85rem] text-slate-500 mb-2 leading-relaxed flex-1">
                  {iv.bio?.slice(0, 90)}{(iv.bio?.length ?? 0) > 90 ? '…' : ''}
                </div>
                {availText && (
                  <div className="text-[0.75rem] text-emerald-600 mb-2 flex items-center gap-1">
                    <span>🕐</span><span className="truncate">{availText.slice(0, 60)}{availText.length > 60 ? '…' : ''}</span>
                  </div>
                )}
                <div className="flex justify-between items-center mt-auto pt-3 border-t border-slate-200 gap-2">
                  {iv.hourlyRate
                    ? <span className="text-base font-bold text-indigo-500">${iv.hourlyRate}<span className="font-normal text-xs">/hr</span></span>
                    : <span className="text-base font-bold text-emerald-600">Free</span>
                  }
                  <div className="flex gap-1.5">
                    <Button size="sm"
                      onClick={(e) => { e.stopPropagation(); navigate(`/interviewers/${iv.userId}`); }}>
                      Book
                    </Button>
                    <Button variant="ghost" size="sm"
                      onClick={(e) => { e.stopPropagation(); navigate(`/messages/${iv.userId}`, { state: { name: iv.name } }); }}>
                      💬
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
