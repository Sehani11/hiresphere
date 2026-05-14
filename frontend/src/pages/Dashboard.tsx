import React from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useDashboardStats } from '../hooks/useApi';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

const STATUS_VARIANT: Record<string, 'default' | 'warning' | 'success' | 'destructive' | 'secondary'> = {
  pending: 'warning', accepted: 'success', rejected: 'destructive', completed: 'default',
};

function StatusBadge({ status }: { status: string }) {
  return (
    <Badge variant={STATUS_VARIANT[status] ?? 'secondary'} dot>
      {status.charAt(0).toUpperCase() + status.slice(1)}
    </Badge>
  );
}

const ICON_COLORS: Record<string, string> = { blue: 'bg-indigo-100', green: 'bg-emerald-100', amber: 'bg-amber-100' };
const ACCENT_COLORS: Record<string, string> = { blue: 'bg-indigo-500', green: 'bg-emerald-500', amber: 'bg-amber-500' };

export default function Dashboard() {
  const { user } = useAuth();
  const { data, isLoading: loading } = useDashboardStats();
  const stats = data?.stats ?? { bookings: 0, challenges: 0, messages: 0 };
  const recentBookings = data?.recentBookings ?? [];

  const isCandidate = user!.userType === 'candidate';

  const STAT_CARDS = [
    { icon: '📅', value: stats.bookings, label: 'Total Bookings', color: 'blue' },
    { icon: '📝', value: stats.challenges, label: 'Challenges', color: 'green' },
    { icon: '💬', value: stats.messages, label: 'Conversations', color: 'amber' },
  ];

  return (
    <div className="max-w-[1100px] w-full mx-auto py-9 px-7 max-sm:py-5 max-sm:px-3.5">
      <div className="flex items-start justify-between flex-wrap gap-3 mb-7">
        <div>
          <div className="text-[1.65rem] font-extrabold text-slate-900 tracking-tight leading-tight max-sm:text-[1.35rem]">Hey, {user!.name.split(' ')[0]} 👋</div>
          <div className="text-sm text-slate-500 mt-0.5">
            Here's what's happening on your{' '}
            <Badge variant="default">{user!.userType}</Badge> account
          </div>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-3 py-20 text-slate-500 text-sm font-medium"><div className="w-[22px] h-[22px] border-[2.5px] border-slate-200 border-t-indigo-500 rounded-full animate-spin shrink-0" />Loading your dashboard...</div>
      ) : (
        <>
          {/* Stats */}
          <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-4 mb-7 max-sm:grid-cols-2 max-sm:gap-2.5">
            {STAT_CARDS.map(({ icon, value, label, color }) => (
              <div key={label} className="bg-white border border-slate-200 rounded-[14px] py-[22px] px-5 shadow-sm relative overflow-hidden transition-all hover:shadow-md hover:-translate-y-0.5 max-sm:p-4">
                <div className={`w-[42px] h-[42px] rounded-[11px] grid place-items-center text-[1.2rem] mb-3.5 ${ICON_COLORS[color]}`}>{icon}</div>
                <div className="text-[2.1rem] font-extrabold text-slate-900 tracking-tight leading-none mb-1 max-sm:text-[1.7rem]">{value}</div>
                <div className="text-[0.8rem] text-slate-500 font-medium">{label}</div>
                <div className={`absolute -bottom-4 -right-4 w-20 h-20 rounded-full opacity-[0.07] ${ACCENT_COLORS[color]}`} />
              </div>
            ))}
          </div>

          {/* Quick actions */}
          <Card className="mb-7">
            <div className="text-[0.95rem] font-bold mb-4 text-slate-900 uppercase tracking-wide flex items-center gap-2 after:content-[''] after:flex-1 after:h-px after:bg-slate-200">Quick Actions</div>
            <div className="flex gap-3 flex-wrap">
              {isCandidate ? (
                <>
                  <Link to="/interviewers" className="flex items-center gap-2 py-[11px] px-[18px] rounded-lg text-sm font-semibold no-underline transition-all hover:-translate-y-0.5 bg-gradient-to-br from-indigo-100 to-violet-200 text-indigo-700">🔍 Find Interviewers</Link>
                  <Link to="/challenges" className="flex items-center gap-2 py-[11px] px-[18px] rounded-lg text-sm font-semibold no-underline transition-all hover:-translate-y-0.5 bg-gradient-to-br from-emerald-100 to-emerald-200 text-emerald-800">📝 Submit Challenge</Link>
                  <Link to="/messages" className="flex items-center gap-2 py-[11px] px-[18px] rounded-lg text-sm font-semibold no-underline transition-all hover:-translate-y-0.5 bg-gradient-to-br from-blue-100 to-blue-200 text-blue-800">💬 Messages</Link>
                </>
              ) : (
                <>
                  <Link to="/bookings" className="flex items-center gap-2 py-[11px] px-[18px] rounded-lg text-sm font-semibold no-underline transition-all hover:-translate-y-0.5 bg-gradient-to-br from-indigo-100 to-violet-200 text-indigo-700">📅 Booking Requests</Link>
                  <Link to="/challenges" className="flex items-center gap-2 py-[11px] px-[18px] rounded-lg text-sm font-semibold no-underline transition-all hover:-translate-y-0.5 bg-gradient-to-br from-emerald-100 to-emerald-200 text-emerald-800">📋 Review Challenges</Link>
                  <Link to="/profile" className="flex items-center gap-2 py-[11px] px-[18px] rounded-lg text-sm font-semibold no-underline transition-all hover:-translate-y-0.5 bg-gradient-to-br from-blue-100 to-blue-200 text-blue-800">⚙️ Update Availability</Link>
                </>
              )}
            </div>
          </Card>

          {/* Recent bookings */}
          <div className="text-[0.95rem] font-bold mb-4 text-slate-900 uppercase tracking-wide flex items-center gap-2 after:content-[''] after:flex-1 after:h-px after:bg-slate-200">Recent Bookings</div>
          {recentBookings.length === 0 ? (
            <Card>
              <div className="text-center py-10 px-5 text-slate-500">
                <span className="text-[3.2rem] mb-3.5 block">📅</span>
                <h3 className="text-[1.1rem] font-bold text-slate-900 mb-1.5">No bookings yet</h3>
                <p className="text-sm max-w-[300px] mx-auto leading-relaxed">{isCandidate ? 'Find an interviewer and book your first mock interview.' : 'Your booking requests will show up here.'}</p>
                {isCandidate && (
                  <Button asChild className="mt-4">
                    <Link to="/interviewers">Find Interviewers</Link>
                  </Button>
                )}
              </div>
            </Card>
          ) : (
            <div className="flex flex-col gap-2.5">
              {recentBookings.map((b) => (
                <Card key={b.bookingId}>
                  <div className="flex justify-between items-start gap-4 max-sm:flex-col max-sm:gap-3">
                    <div className="flex items-start gap-3.5 flex-1 min-w-0">
                      <div className="w-[42px] h-[42px] rounded-[11px] bg-gradient-to-br from-indigo-100 to-violet-200 grid place-items-center text-[1.1rem] shrink-0">🎯</div>
                      <div>
                        <h4 className="text-[0.95rem] font-bold mb-1 text-slate-900">{b.interviewType} Interview</h4>
                        <p className="text-[0.82rem] text-slate-500 m-0">
                          {isCandidate ? `With ${b.interviewerName || b.interviewerId}` : `Candidate: ${b.candidateName}`}
                          {' · '}
                          {new Date(b.scheduledAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                        </p>
                      </div>
                    </div>
                    <StatusBadge status={b.status} />
                  </div>
                </Card>
              ))}
              <div className="text-center pt-1">
                <Button asChild variant="ghost" size="sm">
                  <Link to="/bookings">View all bookings →</Link>
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

