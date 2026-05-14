import React, { useState, useEffect } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { cn } from '@/lib/utils';

const NAV_ITEMS = [
  { to: '/dashboard', icon: '🏠', label: 'Dashboard' },
  { to: '/bookings', icon: '📅', label: 'Bookings' },
  { to: '/challenges', icon: '📝', label: 'Challenges' },
  { to: '/messages', icon: '💬', label: 'Messages' },
  { to: '/profile', icon: '⚙️', label: 'Profile' },
] as const;

const CANDIDATE_ITEM = { to: '/interviewers', icon: '🔍', label: 'Find Interviewers' } as const;
const PAYMENTS_ITEM = { to: '/payments', icon: '💳', label: 'Payments' } as const;

export default function Navbar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);

  useEffect(() => { setOpen(false); }, [location.pathname]);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  if (!user) return null;

  const initials = user.name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase();
  const items = user.userType === 'candidate'
    ? [NAV_ITEMS[0], CANDIDATE_ITEM, ...NAV_ITEMS.slice(1, 3), PAYMENTS_ITEM, ...NAV_ITEMS.slice(3)]
    : NAV_ITEMS;

  return (
    <>
      {/* Mobile top bar */}
      <div className="hidden max-lg:flex fixed top-0 left-0 right-0 h-16 bg-gradient-to-r from-indigo-950 to-indigo-900 z-[201] items-center justify-between px-4 shadow-[0_2px_12px_rgba(0,0,0,0.2)]">
        <NavLink to="/dashboard" className="flex items-center gap-2 text-white font-extrabold no-underline">
          <span>⚡</span> HireSphere
        </NavLink>
        <button
          className="size-[38px] rounded-[9px] bg-white/10 border-none cursor-pointer flex flex-col items-center justify-center gap-[5px]"
          onClick={() => setOpen((v) => !v)}
          aria-label="Toggle menu"
        >
          <span className="block w-5 h-0.5 bg-white rounded-sm transition-all" style={{ transform: open ? 'rotate(45deg) translateY(7px)' : undefined }} />
          <span className="block w-5 h-0.5 bg-white rounded-sm transition-all" style={{ opacity: open ? 0 : 1, transform: open ? 'scaleX(0)' : undefined }} />
          <span className="block w-5 h-0.5 bg-white rounded-sm transition-all" style={{ transform: open ? 'rotate(-45deg) translateY(-7px)' : undefined }} />
        </button>
      </div>

      {/* Overlay */}
      <div
        className={cn('fixed inset-0 bg-black/45 z-[199] lg:hidden', open ? 'block' : 'hidden')}
        onClick={() => setOpen(false)}
      />

      {/* Sidebar */}
      <nav className={cn(
        'w-60 min-h-screen bg-gradient-to-b from-indigo-950 to-indigo-900 flex flex-col pb-6 fixed left-0 top-0 bottom-0 z-[200] transition-transform overflow-hidden',
        'max-lg:-translate-x-full',
        open && 'max-lg:translate-x-0 max-lg:shadow-[4px_0_24px_rgba(0,0,0,0.3)]'
      )}>
        <NavLink to="/dashboard" className="flex items-center gap-2.5 px-[22px] pt-[22px] pb-5 no-underline border-b border-white/[0.08] mb-3" onClick={() => setOpen(false)}>
          <div className="size-9 bg-gradient-to-br from-indigo-400 to-indigo-500 rounded-[10px] grid place-items-center text-[1.1rem] shadow-[0_4px_12px_rgba(99,102,241,0.4)] shrink-0">⚡</div>
          <span className="text-[1.1rem] font-extrabold text-white tracking-tight">HireSphere</span>
        </NavLink>

        <div className="text-[0.68rem] font-bold tracking-[0.1em] uppercase text-white/35 px-[22px] pt-2 pb-1">Navigation</div>

        <ul className="list-none px-2.5 flex-1 flex flex-col gap-0.5">
          {items.map(({ to, icon, label }) => (
            <li key={to}>
              <NavLink
                to={to}
                className={({ isActive }) => cn(
                  'flex items-center gap-2.5 py-2.5 px-3.5 rounded-[10px] no-underline text-white/65 text-sm font-medium transition-all whitespace-nowrap hover:bg-white/10 hover:text-white',
                  isActive && 'bg-gradient-to-br from-indigo-500/50 to-indigo-600/40 text-white shadow-[0_2px_8px_rgba(0,0,0,0.2)]'
                )}
              >
                <span className="text-base w-[22px] text-center shrink-0">{icon}</span>
                {label}
              </NavLink>
            </li>
          ))}
        </ul>

        <div className="px-2.5 pt-3 border-t border-white/[0.08] mt-2">
          <div className="flex items-center gap-2.5 px-3.5 pt-2 pb-3">
            <div className="size-8 rounded-full bg-gradient-to-br from-indigo-400 to-violet-300 grid place-items-center text-[0.8rem] font-bold text-white shrink-0">{initials}</div>
            <div className="min-w-0">
              <div className="text-[0.82rem] font-semibold text-white/90 truncate">{user.name}</div>
              <div className="text-[0.7rem] text-white/40 capitalize">{user.userType}</div>
            </div>
          </div>
          <button
            className="flex items-center gap-2 w-full py-2.5 px-3.5 rounded-[10px] bg-red-500/[0.12] border-none text-red-300 text-[0.82rem] font-medium cursor-pointer transition-colors text-left hover:bg-red-500/25 hover:text-white"
            onClick={handleLogout}
          >
            <span>🚪</span> Sign out
          </button>
        </div>
      </nav>
    </>
  );
}
