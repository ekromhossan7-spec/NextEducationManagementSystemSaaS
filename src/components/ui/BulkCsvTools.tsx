'use client';

import React, { useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { Modal } from './Modal';
import { ApiError, apiFetch } from '../../lib/api';
import { countCsvRows, exportToCsv, type CsvColumnDef } from '../../lib/csv';

interface CsvExportButtonProps<T> {
  label?: string;
  filename: string;
  columns: CsvColumnDef<T>[];
  rows: T[];
  disabled?: boolean;
}

export function CsvExportButton<T>({
  label = 'Export CSV',
  filename,
  columns,
  rows,
  disabled = false,
}: CsvExportButtonProps<T>) {
  return (
    <button
      type="button"
      disabled={disabled || rows.length === 0}
      onClick={() => exportToCsv(filename, columns, rows)}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap disabled:opacity-50"
    >
      <Download className="w-3.5 h-3.5" />
      <span>{label}</span>
    </button>
  );
}

export interface BulkImportResponse {
  importedCount?: number;
  skippedCount?: number;
  errors?: string[];
  message?: string;
}

interface BulkImportModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  endpoint: string;
  templateFilename: string;
  templateHeaders: string[];
  sampleRow: Array<string | number>;
  extraPayload?: Record<string, unknown>;
  onSuccess: () => Promise<void> | void;
  extraContent?: React.ReactNode;
}

export function BulkImportModal({
  open,
  onClose,
  title,
  description,
  endpoint,
  templateFilename,
  templateHeaders,
  sampleRow,
  extraPayload,
  onSuccess,
  extraContent,
}: BulkImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [csvText, setCsvText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BulkImportResponse | null>(null);

  const rowCount = countCsvRows(csvText);

  const handleClose = () => {
    setCsvText('');
    setError(null);
    setResult(null);
    onClose();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setResult(null);
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => {
      setError('Could not read the selected CSV file.');
    };
    reader.readAsText(file);
  };

  const handleDownloadTemplate = () => {
    const columns: CsvColumnDef<Array<string | number>>[] = templateHeaders.map((header, idx) => ({
      header,
      accessor: (row) => row[idx] ?? '',
    }));
    exportToCsv(templateFilename, columns, [sampleRow]);
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!csvText.trim()) {
      setError('Please upload a CSV file or paste CSV data before importing.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setResult(null);
    try {
      const res = await apiFetch<BulkImportResponse>(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          ...(extraPayload || {}),
          csvText,
        }),
      });
      setResult(res);
      await onSuccess();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Bulk import failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={handleClose} title={title} maxWidth="lg">
      <form onSubmit={handleImport} className="space-y-4">
        <p className="text-xs text-slate-600">{description}</p>

        {extraContent}

        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-md p-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-800">Expected CSV Headers</p>
            <p className="text-[11px] font-mono text-slate-500 mt-0.5 break-all">
              {templateHeaders.join(', ')}
            </p>
          </div>
          <button
            type="button"
            onClick={handleDownloadTemplate}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-white border border-blue-200 hover:bg-blue-50 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Download Template</span>
          </button>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-medium text-slate-700">
              Upload CSV File or Paste CSV Rows
            </label>
            <div className="flex items-center gap-2">
              {csvText.trim() && (
                <span className="text-[11px] font-mono tabular-nums text-slate-600">
                  {rowCount} {rowCount === 1 ? 'data row' : 'data rows'} detected
                </span>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Choose .csv File</span>
              </button>
            </div>
          </div>

          <textarea
            rows={7}
            value={csvText}
            onChange={(e) => {
              setCsvText(e.target.value);
              setError(null);
            }}
            placeholder={`${templateHeaders.join(',')}\n${sampleRow.join(',')}`}
            className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          />
        </div>

        {error && (
          <div className="flex items-start gap-2 p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-700">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {result && (
          <div className="space-y-2 p-3 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
            <div className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>{result.message || 'Import processed.'}</span>
            </div>
            <div className="flex gap-4 font-mono tabular-nums text-[11px] text-emerald-800">
              <span>Imported: {result.importedCount ?? 0}</span>
              <span>Skipped: {result.skippedCount ?? 0}</span>
            </div>
            {Array.isArray(result.errors) && result.errors.length > 0 && (
              <div className="mt-2 bg-white/80 border border-emerald-200 rounded p-2 max-h-32 overflow-y-auto space-y-1 text-[11px] text-amber-800 font-mono">
                {result.errors.map((errLine, idx) => (
                  <p key={idx}>{errLine}</p>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
          >
            Close
          </button>
          <button
            type="submit"
            disabled={submitting || !csvText.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{submitting ? 'Importing...' : 'Run Bulk Import'}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
}
