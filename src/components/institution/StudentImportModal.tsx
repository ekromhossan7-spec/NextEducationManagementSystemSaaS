'use client';

import React, { useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Upload, X } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { ApiError, apiFetch } from '../../lib/api';
import { exportToCsv, type CsvColumnDef } from '../../lib/csv';

interface StudentImportModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: () => Promise<void> | void;
  classes: Array<{ id: number; code: string; name: string }>;
}

interface PreviewRow {
  rowNum: number;
  fullName: string;
  email: string;
  studentCode: string;
  admissionNumber: string;
  className: string;
  errors: string[];
}

interface PreviewResponse {
  validCount: number;
  errorCount: number;
  rows: PreviewRow[];
}

interface ImportedCredentialRow {
  userId: number;
  fullName: string;
  studentCode: string;
  loginUserId: string;
  temporaryPassword: string;
}

export const StudentImportModal: React.FC<StudentImportModalProps> = ({
  open,
  onClose,
  onSuccess,
  classes,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [csvText, setCsvText] = useState('');
  const [step, setStep] = useState<'upload' | 'preview' | 'done'>('upload');
  const [previewData, setPreviewData] = useState<PreviewResponse | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successSummary, setSuccessSummary] = useState<string | null>(null);
  const [importedCredentials, setImportedCredentials] = useState<ImportedCredentialRow[]>([]);

  const handleClose = () => {
    setCsvText('');
    setStep('upload');
    setPreviewData(null);
    setError(null);
    setSuccessSummary(null);
    setImportedCredentials([]);
    onClose();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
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
    const headers = [
      'full_name',
      'email',
      'student_code',
      'admission_number',
      'class_code',
      'section_name',
      'roll_number',
      'gender',
      'date_of_birth',
      'father_name',
      'father_mobile',
      'mother_name',
      'mother_mobile',
      'guardian_phone',
      'present_address',
    ];
    const sample = [
      'Nusrat Jahan',
      '',
      '20260001',
      'ADM-2026-0001',
      classes[0]?.code || 'CLS-06',
      'A',
      '12',
      'Female',
      '2012-05-14',
      'Kamal Hossain',
      '01711000222',
      'Fatema Begum',
      '01711000333',
      '01711000222',
      'Dhaka',
    ];
    const columns: CsvColumnDef<Array<string | number>>[] = headers.map((h, idx) => ({
      header: h,
      accessor: (r: Array<string | number>) => r[idx] ?? '',
    }));
    exportToCsv('students-import-template.csv', columns, [sample]);
  };

  const handleDownloadImportedCredentials = () => {
    if (importedCredentials.length === 0) return;
    const cols: CsvColumnDef<ImportedCredentialRow>[] = [
      { header: 'student_name', accessor: (r) => r.fullName },
      { header: 'student_id', accessor: (r) => r.studentCode },
      { header: 'login_user_id', accessor: (r) => r.loginUserId },
      { header: 'temporary_password', accessor: (r) => r.temporaryPassword },
    ];
    exportToCsv(`student-login-credentials-${new Date().toISOString().slice(0, 10)}.csv`, cols, importedCredentials);
  };

  const handlePreview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!csvText.trim()) {
      setError('Please upload a CSV file or paste CSV rows.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch<PreviewResponse>('/api/org/bulk/preview-students', {
        method: 'POST',
        body: JSON.stringify({ csvText }),
      });
      setPreviewData(res);
      setStep('preview');
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : 'Failed to validate CSV data.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmImport = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch<{
        importedCount: number;
        skippedCount: number;
        generatedCredentials?: ImportedCredentialRow[];
        message: string;
      }>('/api/org/bulk/import-users', {
        method: 'POST',
        body: JSON.stringify({ kind: 'student', csvText }),
      });
      setSuccessSummary(res.message || `Successfully imported ${res.importedCount} student(s).`);
      setImportedCredentials(res.generatedCredentials || []);
      setStep('done');
      await onSuccess();
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : 'Bulk import failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={handleClose} title="Import Students in Bulk" maxWidth="xl">
      {step === 'upload' && (
        <form onSubmit={handlePreview} className="space-y-4">
          <p className="text-xs text-slate-600">
            Upload a CSV spreadsheet or paste rows to admit multiple students simultaneously. Student Email is optional, Student ID is numeric-only (auto-generated if blank), and 8–10 digit Login User IDs &amp; temporary passwords are generated automatically.
          </p>

          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-md p-3">
            <div>
              <p className="text-xs font-medium text-slate-800">CSV Template &amp; Fields</p>
              <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                full_name, email (optional), student_code (digits, optional), admission_number, class_code, section_name, roll_number, gender, guardian_phone, present_address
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
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-700">CSV File or Pasted Data</label>
              <div>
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
              rows={8}
              value={csvText}
              onChange={(e) => {
                setCsvText(e.target.value);
                setError(null);
              }}
              placeholder="Paste CSV rows here..."
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          {error && (
            <div className="flex items-start gap-2 p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !csvText.trim()}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60"
            >
              {submitting ? 'Validating CSV...' : 'Step 1: Validate & Preview'}
            </button>
          </div>
        </form>
      )}

      {step === 'preview' && previewData && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3 text-xs">
            <div>
              <span className="text-slate-500">Valid Rows Ready: </span>
              <span className="font-semibold font-mono tabular-nums text-emerald-700">{previewData.validCount}</span>
            </div>
            <div>
              <span className="text-slate-500">Rows with Errors: </span>
              <span className="font-semibold font-mono tabular-nums text-red-600">{previewData.errorCount}</span>
            </div>
          </div>

          <div className="border border-slate-200 rounded-md max-h-72 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-slate-100 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2">Row</th>
                  <th className="px-3 py-2">Student Name</th>
                  <th className="px-3 py-2">Email (Optional)</th>
                  <th className="px-3 py-2">Student ID</th>
                  <th className="px-3 py-2">Class</th>
                  <th className="px-3 py-2">Validation Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {previewData.rows.map((r, i) => (
                  <tr key={i} className={r.errors.length > 0 ? 'bg-red-50/50' : ''}>
                    <td className="px-3 py-2 font-mono">{r.rowNum}</td>
                    <td className="px-3 py-2 font-medium">{r.fullName || '—'}</td>
                    <td className="px-3 py-2 font-mono">{r.email || 'Optional'}</td>
                    <td className="px-3 py-2 font-mono">{r.studentCode || 'Auto'}</td>
                    <td className="px-3 py-2">{r.className || '—'}</td>
                    <td className="px-3 py-2">
                      {r.errors.length === 0 ? (
                        <span className="text-emerald-700 font-medium">Valid</span>
                      ) : (
                        <span className="text-red-600 font-mono text-[11px]">{r.errors.join('; ')}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {error && (
            <div className="p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="flex justify-between items-center pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setStep('upload')}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
            >
              ← Back &amp; Edit CSV
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting || previewData.validCount === 0}
                onClick={handleConfirmImport}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60"
              >
                {submitting ? 'Importing...' : `Confirm & Import ${previewData.validCount} Student(s)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {step === 'done' && (
        <div className="space-y-4 py-2">
          <div className="text-center">
            <div className="w-12 h-12 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h3 className="text-base font-semibold text-slate-900 mt-3">Student Import Complete</h3>
            <p className="text-xs text-slate-600 mt-1">{successSummary}</p>
          </div>

          {importedCredentials.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-800">
                  Generated Student Login Credentials ({importedCredentials.length})
                </p>
                <button
                  type="button"
                  onClick={handleDownloadImportedCredentials}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Credentials CSV</span>
                </button>
              </div>
              <div className="border border-slate-200 rounded-md max-h-56 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-100 border-b border-slate-200">
                    <tr>
                      <th className="px-3 py-2">Student Name</th>
                      <th className="px-3 py-2">Numeric Student ID</th>
                      <th className="px-3 py-2">Login User ID</th>
                      <th className="px-3 py-2">Temporary Password</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {importedCredentials.map((cred) => (
                      <tr key={cred.userId}>
                        <td className="px-3 py-1.5 font-medium text-slate-900">{cred.fullName}</td>
                        <td className="px-3 py-1.5 font-mono text-slate-700">{cred.studentCode}</td>
                        <td className="px-3 py-1.5 font-mono font-semibold text-blue-700">{cred.loginUserId}</td>
                        <td className="px-3 py-1.5 font-mono text-slate-900">{cred.temporaryPassword}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="pt-2 text-center">
            <button
              type="button"
              onClick={handleClose}
              className="px-5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
};
