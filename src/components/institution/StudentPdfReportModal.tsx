'use client';

import React, { useRef, useState } from 'react';
import { Download, Printer, X } from 'lucide-react';
import { downloadTableReportPdf } from '../../lib/pdf';
import { printReportContent } from '../../lib/print';

interface StudentPdfReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  institutionName: string;
  institutionCode?: string;
  institutionLogoUrl?: string;
  institutionAddress?: string;
  institutionPhone?: string;
  filtersSummary?: string;
  totalCount: number;
  students: Array<Record<string, unknown>>;
}

export const StudentPdfReportModal: React.FC<StudentPdfReportModalProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  institutionName,
  institutionCode,
  institutionLogoUrl,
  institutionAddress,
  institutionPhone,
  filtersSummary,
  totalCount,
  students,
}) => {
  const [logoFailed, setLogoFailed] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const printRootRef = useRef<HTMLDivElement>(null);

  if (!isOpen) return null;

  const generatedTimestamp = new Date().toLocaleString();
  const initials = (institutionName || 'ED')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase();

  const handleDownloadPdf = async () => {
    setDownloading(true);
    try {
      await downloadTableReportPdf({
        filename: `student-report-${new Date().toISOString().slice(0, 10)}`,
        title,
        subtitle,
        institutionName,
        institutionCode,
        institutionLogoUrl: logoFailed ? undefined : institutionLogoUrl,
        institutionAddress,
        institutionPhone,
        dateRangePrefix: 'Applied Filters',
        dateRangeLabel: filtersSummary || 'All Active Students',
        totalRecordsLabel: 'Total Students',
        totalCount,
        columns: [
          { key: 'student_code', label: 'Student ID', mono: true },
          { key: 'admission_number', label: 'Admission No', mono: true },
          { key: 'full_name', label: 'Student Name' },
          { key: 'class_section', label: 'Class / Section' },
          { key: 'roll_number', label: 'Roll', mono: true },
          { key: 'guardian_contact', label: 'Guardian Contact', mono: true },
          { key: 'status', label: 'Status' },
        ],
        rows: students.map((st) => ({
          student_code: String(st.student_code || '—'),
          admission_number: String(st.admission_number || '—'),
          full_name: String(st.full_name || '—'),
          class_section: `${String(st.class_name || 'Unassigned')}${st.section_name ? ` (${String(st.section_name)})` : ''}`,
          roll_number: String(st.roll_number || '—'),
          guardian_contact: String(st.guardian_phone || st.father_mobile || st.mobile || '—'),
          status: String(st.status || 'active'),
        })),
        footerNote: `${institutionName} — Official Student Information & Admission Record`,
      });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto print:static print:bg-white print:p-0">
      <div
        ref={printRootRef}
        id="print-report-root"
        className="bg-white w-full max-w-6xl rounded-lg border border-slate-200 max-h-[92vh] overflow-y-auto print:max-h-none print:border-0 print:w-full"
      >
        <div className="no-print sticky top-0 z-10 bg-white border-b border-slate-200 px-6 py-3 flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-slate-900">Student Report Print &amp; PDF Preview</p>
            <p className="text-xs text-slate-500">Download the PDF directly or print this formatted student report.</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloading}
              className="px-3.5 py-2 rounded-md bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-4 h-4" />
              {downloading ? 'Generating PDF...' : 'Download PDF'}
            </button>
            <button
              type="button"
              onClick={() =>
                printReportContent({
                  targetElement: printRootRef.current,
                  onFallbackPdf: handleDownloadPdf,
                })
              }
              className="px-3.5 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              Print
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-md border border-slate-200 hover:bg-slate-100 text-slate-600 cursor-pointer"
              aria-label="Close print preview"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 sm:p-8 space-y-5 text-slate-900">
          {/* Official Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b-2 border-slate-900 pb-4">
            <div className="flex items-center gap-3.5">
              {institutionLogoUrl && !logoFailed ? (
                <img
                  src={institutionLogoUrl}
                  alt={institutionName}
                  referrerPolicy="no-referrer"
                  onError={() => setLogoFailed(true)}
                  className="w-12 h-12 rounded-md object-contain border border-slate-200 bg-white p-1 shrink-0"
                />
              ) : (
                <div className="w-12 h-12 rounded-md bg-slate-900 text-white font-bold text-sm flex items-center justify-center shrink-0">
                  {initials || 'ED'}
                </div>
              )}
              <div>
                <h1 className="text-lg font-bold tracking-tight text-slate-900">
                  {institutionName}
                  {institutionCode ? <span className="ml-2 font-mono text-xs font-medium text-slate-500">({institutionCode})</span> : null}
                </h1>
                {(institutionAddress || institutionPhone) && (
                  <p className="text-xs text-slate-500 mt-0.5">
                    {[institutionAddress, institutionPhone].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>
            </div>
            <div className="sm:text-right">
              <p className="text-base font-bold uppercase tracking-wide text-slate-900">{title}</p>
              {subtitle && <p className="text-xs text-slate-600 mt-0.5">{subtitle}</p>}
            </div>
          </div>

          {/* Metadata Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-md px-4 py-2.5 text-xs">
            <div>
              <span className="text-slate-500">Applied Filters: </span>
              <span className="font-semibold text-slate-900">{filtersSummary || 'All Active Students'}</span>
            </div>
            <div>
              <span className="text-slate-500">Total Students: </span>
              <span className="font-semibold font-mono tabular-nums text-slate-900">{totalCount}</span>
            </div>
            <div className="sm:text-right">
              <span className="text-slate-500">Generated: </span>
              <span className="font-semibold font-mono tabular-nums text-slate-900">{generatedTimestamp}</span>
            </div>
          </div>

          {/* Data Table */}
          <div className="border border-slate-200 rounded-md overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-300 text-slate-700">
                  <th className="px-3 py-2 font-semibold">Student ID</th>
                  <th className="px-3 py-2 font-semibold">Admission No</th>
                  <th className="px-3 py-2 font-semibold">Student Name</th>
                  <th className="px-3 py-2 font-semibold">Class / Section</th>
                  <th className="px-3 py-2 font-semibold">Roll</th>
                  <th className="px-3 py-2 font-semibold">Guardian Contact</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {students.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      No matching student records for the selected filters.
                    </td>
                  </tr>
                ) : (
                  students.map((st, idx) => (
                    <tr key={idx} className="break-inside-avoid">
                      <td className="px-3 py-2 font-mono tabular-nums text-slate-900">{String(st.student_code || '—')}</td>
                      <td className="px-3 py-2 font-mono tabular-nums text-slate-900">{String(st.admission_number || '—')}</td>
                      <td className="px-3 py-2 font-medium text-slate-900">{String(st.full_name || '—')}</td>
                      <td className="px-3 py-2 text-slate-800">
                        {String(st.class_name || 'Unassigned')}
                        {st.section_name ? ` (${String(st.section_name)})` : ''}
                      </td>
                      <td className="px-3 py-2 font-mono tabular-nums text-slate-800">{String(st.roll_number || '—')}</td>
                      <td className="px-3 py-2 font-mono tabular-nums text-slate-800">
                        {String(st.guardian_phone || st.father_mobile || st.mobile || '—')}
                      </td>
                      <td className="px-3 py-2 capitalize text-slate-700">{String(st.status || 'active')}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Official Footer */}
          <div className="pt-3 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>{institutionName} — Official Student Information &amp; Admission Record</span>
            <span>Page 1 of 1</span>
          </div>
        </div>
      </div>
    </div>
  );
};
