'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, Bell, ChevronDown, ChevronUp, Info, Megaphone, Pin, X } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import type { PlatformAnnouncementRecord } from '../../types/index';

const CATEGORY_META: Record<
  string,
  {
    label: string;
    container: string;
    badge: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  pinned: {
    label: 'Pinned Notice',
    container: 'bg-indigo-50/70 border-indigo-200 text-slate-900',
    badge: 'bg-indigo-100 text-indigo-800 border-indigo-200',
    icon: Pin,
  },
  important: {
    label: 'Important Notice',
    container: 'bg-rose-50/70 border-rose-200 text-slate-900',
    badge: 'bg-rose-100 text-rose-800 border-rose-200',
    icon: Megaphone,
  },
  warning: {
    label: 'Warning Notice',
    container: 'bg-amber-50/80 border-amber-200 text-slate-900',
    badge: 'bg-amber-100 text-amber-800 border-amber-200',
    icon: AlertTriangle,
  },
  general: {
    label: 'General Information',
    container: 'bg-sky-50/70 border-sky-200 text-slate-900',
    badge: 'bg-sky-100 text-sky-800 border-sky-200',
    icon: Info,
  },
  normal: {
    label: 'Platform Announcement',
    container: 'bg-white border-slate-200 text-slate-900',
    badge: 'bg-slate-100 text-slate-700 border-slate-200',
    icon: Bell,
  },
};

export const AnnouncementBanner: React.FC = () => {
  const [announcements, setAnnouncements] = useState<PlatformAnnouncementRecord[]>([]);
  const [dismissedIds, setDismissedIds] = useState<number[]>([]);
  const [expandedAll, setExpandedAll] = useState(false);

  useEffect(() => {
    let active = true;
    apiFetch<{ announcements: PlatformAnnouncementRecord[] }>('/api/org/announcements')
      .then((res) => {
        if (active) setAnnouncements(res.announcements || []);
      })
      .catch(() => {
        // Silent fallback if no announcements available
      });
    return () => {
      active = false;
    };
  }, []);

  const visible = announcements.filter((item) => !dismissedIds.includes(item.id));
  if (visible.length === 0) return null;

  const displayed = expandedAll ? visible : visible.slice(0, 2);

  return (
    <div className="space-y-2.5" aria-label="Institution Announcements">
      {displayed.map((item) => {
        const key = item.is_pinned ? 'pinned' : item.display_category || 'normal';
        const meta = CATEGORY_META[key] || CATEGORY_META.normal;
        const IconComponent = meta.icon;

        return (
          <div
            key={item.id}
            className={`border rounded-lg px-4 py-3 flex items-start justify-between gap-3 ${meta.container}`}
          >
            <div className="flex items-start gap-3 min-w-0">
              <div className={`mt-0.5 p-1.5 rounded-md border shrink-0 ${meta.badge}`}>
                <IconComponent className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${meta.badge}`}>
                    {meta.label}
                  </span>
                  {item.priority === 'urgent' || item.priority === 'high' ? (
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-rose-700">
                      {item.priority} priority
                    </span>
                  ) : null}
                  <h4 className="text-sm font-semibold text-slate-900">{item.title}</h4>
                </div>
                <p className="text-xs text-slate-700 mt-1 whitespace-pre-line leading-relaxed">{item.message}</p>
                <p className="text-[11px] text-slate-500 mt-1.5 font-mono tabular-nums">
                  {item.publish_date ? `Effective ${item.publish_date}` : `Posted ${String(item.created_at).slice(0, 10)}`}
                  {item.expiry_date ? ` · Expires ${item.expiry_date}` : ''}
                  {item.created_by_name ? ` · By ${item.created_by_name}` : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDismissedIds((prev) => [...prev, item.id])}
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-white/70 shrink-0 cursor-pointer"
              title="Dismiss from view"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}

      {visible.length > 2 && (
        <button
          type="button"
          onClick={() => setExpandedAll((v) => !v)}
          className="text-xs font-medium text-blue-700 hover:text-blue-800 inline-flex items-center gap-1 cursor-pointer"
        >
          {expandedAll ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              Show fewer notices
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              View {visible.length - 2} more announcement(s)
            </>
          )}
        </button>
      )}
    </div>
  );
};
