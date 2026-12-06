'use client';

import { AlertTriangle, CheckCircle2, Clock, XCircle } from 'lucide-react';

interface StatusTextProps {
  status: string | null | undefined;
}

const POSITIVE_STATUSES = new Set(['active', 'approved', 'published', 'paid', 'verified', 'pass', 'reviewed', 'promoted', 'completed']);
const WARNING_STATUSES = new Set(['trial', 'pending', 'submitted', 'partial', 'late', 'planned', 'draft', 'repeated']);
const DANGER_STATUSES = new Set(['expired', 'cancelled', 'failed', 'rejected', 'fail', 'due', 'reversed', 'returned']);

export function StatusText({ status }: StatusTextProps) {
  const raw = status || 'inactive';
  const normalized = raw.toLowerCase();
  const label = raw.charAt(0).toUpperCase() + raw.slice(1).replace(/_/g, ' ');

  if (POSITIVE_STATUSES.has(normalized)) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }

  if (WARNING_STATUSES.has(normalized)) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }

  if (DANGER_STATUSES.has(normalized)) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 whitespace-nowrap">
      <XCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      <span>{label}</span>
    </span>
  );
}
