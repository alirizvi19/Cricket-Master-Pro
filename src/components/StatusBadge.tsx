import React from 'react';
import { Radio, Clock, CheckCircle2, CalendarClock } from 'lucide-react';

interface StatusBadgeProps {
  status?: string | null;
  className?: string;
}

export default function StatusBadge({ status, className = '' }: StatusBadgeProps) {
  const normalized = (status || 'upcoming').toLowerCase();

  if (normalized === 'live' || normalized === 'ongoing') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-red-500/15 text-red-300 border border-red-500/35 whitespace-nowrap ${className}`}
      >
        <Radio size={12} aria-hidden="true" />
        Live
      </span>
    );
  }

  if (normalized === 'completed') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 whitespace-nowrap ${className}`}
      >
        <CheckCircle2 size={12} aria-hidden="true" />
        Completed
      </span>
    );
  }

  if (normalized === 'innings_completed') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-brand/15 text-amber-300 border border-brand/35 whitespace-nowrap ${className}`}
      >
        <Clock size={12} aria-hidden="true" />
        Innings break
      </span>
    );
  }

  if (normalized === 'scheduled') {
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/35 whitespace-nowrap ${className}`}
      >
        <CalendarClock size={12} aria-hidden="true" />
        Scheduled
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/35 whitespace-nowrap ${className}`}
    >
      <Clock size={12} aria-hidden="true" />
      Upcoming
    </span>
  );
}
