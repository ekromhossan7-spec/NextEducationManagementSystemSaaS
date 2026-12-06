'use client';

import { useMemo } from 'react';
import { Check, X } from 'lucide-react';

export interface AttendanceDayRecord {
  date: string;
  status: 'present' | 'absent';
  className?: string;
  sessionName?: string;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

interface MonthMatrixCell {
  iso: string;
  day: number;
  inRange: boolean;
}

function buildMonthGrid(year: number, month: number, minDate?: string, maxDate?: string): Array<MonthMatrixCell | null> {
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  const cells: Array<MonthMatrixCell | null> = [];

  for (let i = 0; i < firstWeekday; i++) {
    cells.push(null);
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${year}-${mm}-${String(d).padStart(2, '0')}`;
    const inRange = (!minDate || iso >= minDate) && (!maxDate || iso <= maxDate);
    cells.push({ iso, day: d, inRange });
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  return cells;
}

function getMonthsInWindow(fromDate: string, toDate: string): Array<{ year: number; month: number }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate) || fromDate > toDate) {
    const now = new Date();
    return [{ year: now.getUTCFullYear(), month: now.getUTCMonth() + 1 }];
  }
  const [startY, startM] = fromDate.split('-').map(Number);
  const [endY, endM] = toDate.split('-').map(Number);
  const months: Array<{ year: number; month: number }> = [];
  let y = startY;
  let m = startM;
  while ((y < endY || (y === endY && m <= endM)) && months.length < 18) {
    months.push({ year: y, month: m });
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return months;
}

interface AttendanceCalendarProps {
  records: AttendanceDayRecord[];
  mode: 'monthly' | 'yearly' | 'range';
  year: number;
  month: number;
  fromDate?: string;
  toDate?: string;
}

export function AttendanceCalendar({
  records,
  mode,
  year,
  month,
  fromDate,
  toDate,
}: AttendanceCalendarProps) {
  const statusByDate = useMemo(() => {
    const map = new Map<string, AttendanceDayRecord>();
    for (const r of records) {
      map.set(r.date, r);
    }
    return map;
  }, [records]);

  const monthsToRender = useMemo(() => {
    if (mode === 'monthly') {
      return [{ year, month }];
    }
    if (fromDate && toDate) {
      return getMonthsInWindow(fromDate, toDate);
    }
    return Array.from({ length: 12 }, (_, idx) => ({ year, month: idx + 1 }));
  }, [mode, year, month, fromDate, toDate]);

  const isSingleMonth = monthsToRender.length === 1;

  return (
    <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Attendance Calendar
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {isSingleMonth
              ? `${MONTH_NAMES[monthsToRender[0].month - 1]} ${monthsToRender[0].year}`
              : `${fromDate || `${year}-01-01`} to ${toDate || `${year}-12-31`}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded bg-emerald-600 inline-flex items-center justify-center text-white">
              <Check className="w-2.5 h-2.5" />
            </span>
            <span className="font-medium text-emerald-800">Present</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded bg-red-600 inline-flex items-center justify-center text-white">
              <X className="w-2.5 h-2.5" />
            </span>
            <span className="font-medium text-red-800">Absent</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3.5 h-3.5 rounded bg-slate-100 border border-slate-300 inline-block" />
            <span>No Record</span>
          </span>
        </div>
      </div>

      {isSingleMonth ? (
        <div className="p-4 sm:p-5">
          <div className="grid grid-cols-7 gap-1.5 sm:gap-2 mb-2">
            {WEEKDAYS.map((wd) => (
              <div
                key={wd}
                className="text-center text-[11px] font-semibold text-slate-500 py-1"
              >
                {wd}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
            {buildMonthGrid(
              monthsToRender[0].year,
              monthsToRender[0].month,
              mode === 'range' ? fromDate : undefined,
              mode === 'range' ? toDate : undefined
            ).map((cell, idx) => {
              if (!cell) {
                return <div key={`empty-${idx}`} className="min-h-[54px] sm:min-h-[68px] rounded-md bg-slate-50/60" />;
              }
              const rec = statusByDate.get(cell.iso);
              const isPresent = rec?.status === 'present';
              const isAbsent = rec?.status === 'absent';

              return (
                <div
                  key={cell.iso}
                  title={
                    rec
                      ? `${cell.iso}: ${isPresent ? 'Present' : 'Absent'}${rec.className ? ` (${rec.className})` : ''}`
                      : cell.iso
                  }
                  className={`min-h-[54px] sm:min-h-[68px] rounded-md border p-1.5 sm:p-2 flex flex-col justify-between transition-colors ${
                    !cell.inRange
                      ? 'bg-slate-50 border-slate-100 text-slate-300'
                      : isPresent
                        ? 'bg-emerald-600 border-emerald-700 text-white'
                        : isAbsent
                          ? 'bg-red-600 border-red-700 text-white'
                          : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs sm:text-sm font-mono font-semibold tabular-nums">
                      {cell.day}
                    </span>
                    {isPresent && <Check className="w-3.5 h-3.5 shrink-0" />}
                    {isAbsent && <X className="w-3.5 h-3.5 shrink-0" />}
                  </div>
                  {rec && (
                    <span className="text-[10px] sm:text-[11px] font-medium truncate">
                      {isPresent ? 'Present' : 'Absent'}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {monthsToRender.map((m) => {
            const cells = buildMonthGrid(
              m.year,
              m.month,
              mode === 'range' ? fromDate : undefined,
              mode === 'range' ? toDate : undefined
            );
            const prefix = `${m.year}-${String(m.month).padStart(2, '0')}-`;
            const monthRecords = records.filter((r) => r.date.startsWith(prefix));
            const mPresent = monthRecords.filter((r) => r.status === 'present').length;
            const mAbsent = monthRecords.filter((r) => r.status === 'absent').length;

            return (
              <div
                key={`${m.year}-${m.month}`}
                className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/30"
              >
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <h3 className="text-xs font-semibold text-slate-900">
                    {MONTH_NAMES[m.month - 1]} {m.year}
                  </h3>
                  <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums">
                    <span className="text-emerald-700 font-semibold">{mPresent}P</span>
                    <span className="text-slate-300" aria-hidden="true">/</span>
                    <span className="text-red-700 font-semibold">{mAbsent}A</span>
                  </div>
                </div>

                <div className="grid grid-cols-7 gap-1 mb-1">
                  {WEEKDAYS.map((wd) => (
                    <div
                      key={wd}
                      className="text-center text-[10px] font-medium text-slate-400"
                    >
                      {wd.slice(0, 2)}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-1">
                  {cells.map((cell, idx) => {
                    if (!cell) {
                      return <div key={`m-empty-${idx}`} className="h-7" />;
                    }
                    const rec = statusByDate.get(cell.iso);
                    const isPresent = rec?.status === 'present';
                    const isAbsent = rec?.status === 'absent';
                    return (
                      <div
                        key={cell.iso}
                        title={
                          rec
                            ? `${cell.iso}: ${isPresent ? 'Present' : 'Absent'}`
                            : cell.iso
                        }
                        className={`h-7 rounded flex items-center justify-center text-[11px] font-mono tabular-nums font-medium border ${
                          !cell.inRange
                            ? 'bg-transparent border-transparent text-slate-300'
                            : isPresent
                              ? 'bg-emerald-600 border-emerald-700 text-white font-semibold'
                              : isAbsent
                                ? 'bg-red-600 border-red-700 text-white font-semibold'
                                : 'bg-white border-slate-200 text-slate-600'
                        }`}
                      >
                        {cell.day}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
