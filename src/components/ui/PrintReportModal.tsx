'use client';

import React, { useRef, useState } from 'react';
import { Download, Printer, X } from 'lucide-react';
import { downloadTableReportPdf } from '../../lib/pdf';
import { printReportContent } from '../../lib/print';

export interface PrintReportColumn {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  mono?: boolean;
}

export interface PrintReportSummaryItem {
  label: string;
  value: string;
}

interface PrintReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  filename?: string;
  title: string;
  subtitle?: string;
  institutionName: string;
  institutionCode?: string;
  institutionLogoUrl?: string;
  institutionAddress?: string;
  institutionPhone?: string;
  dateRangeLabel?: string;
  generatedBy?: string;
  summaryItems?: PrintReportSummaryItem[];
  columns: PrintReportColumn[];
  rows: Array<Record<string, string | number | null | undefined>>;
  footerNote?: string;
}

export const PrintReportModal: React.FC<PrintReportModalProps> = ({
  isOpen,
  onClose,
  filename,
  title,
  subtitle,
  institutionName,
  institutionCode,
  institutionLogoUrl,
  institutionAddress,
  institutionPhone,
  dateRangeLabel,
  generatedBy,
  summaryItems,
  columns,
  rows,
  footerNote,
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
        filename,
        title,
        subtitle,
        institutionName,
        institutionCode,
        institutionLogoUrl: logoFailed ? undefined : institutionLogoUrl,
        institutionAddress,
        institutionPhone,
        dateRangeLabel,
        generatedBy,
        summaryItems,
        columns,
        rows,
        footerNote,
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
        className="bg-white w-full max-w-5xl rounded-lg border border-slate-200 max-h-[92vh] overflow-y-auto print:max-h-none print:border-0 print:w-full"
      >
        <div className="no-print sticky top-0 z-10 bg-white border-b border-slate-200 px-6 py-3 flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-slate-900">Print &amp; PDF Preview — {title}</p>
            <p className="text-xs text-slate-500">Download the PDF directly or print this formatted report.</p>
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
              <span className="text-slate-500">Period / Filter: </span>
              <span className="font-semibold text-slate-900">{dateRangeLabel || 'All Available Records'}</span>
            </div>
            <div>
              <span className="text-slate-500">Total Records: </span>
              <span className="font-semibold font-mono tabular-nums text-slate-900">{rows.length}</span>
            </div>
            <div className="sm:text-right">
              <span className="text-slate-500">Generated: </span>
              <span className="font-semibold font-mono tabular-nums text-slate-900">{generatedTimestamp}</span>
            </div>
          </div>

          {/* Summary KPI Row */}
          {summaryItems && summaryItems.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {summaryItems.map((item) => (
                <div key={item.label} className="border border-slate-200 rounded-md px-3.5 py-2.5 bg-white">
                  <p className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">{item.label}</p>
                  <p className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">{item.value}</p>
                </div>
              ))}
            </div>
          )}

          {/* Data Table */}
          <div className="border border-slate-200 rounded-md overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-300 text-slate-700">
                  {columns.map((col) => (
                    <th
                      key={col.key}
                      className={`px-3 py-2 font-semibold ${
                        col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                      }`}
                    >
                      {col.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={columns.length} className="px-4 py-8 text-center text-slate-500">
                      No matching records for the selected filters.
                    </td>
                  </tr>
                ) : (
                  rows.map((row, idx) => (
                    <tr key={idx} className="break-inside-avoid">
                      {columns.map((col) => (
                        <td
                          key={col.key}
                          className={`px-3 py-2 align-top text-slate-800 ${
                            col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                          } ${col.mono ? 'font-mono tabular-nums' : ''}`}
                        >
                          {row[col.key] ?? '—'}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Official Footer */}
          <div className="pt-3 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>{footerNote || `${institutionName} — Official System Generated Report`}</span>
            <span>
              {generatedBy ? `Prepared by ${generatedBy} · ` : ''}Page 1
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
