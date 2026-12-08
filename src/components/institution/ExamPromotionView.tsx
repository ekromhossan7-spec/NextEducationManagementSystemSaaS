'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  CheckSquare,
  Download,
  FileSpreadsheet,
  Pencil,
  Printer,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Square,
} from 'lucide-react';
import { DataTable } from '../ui/DataTable';
import { Modal } from '../ui/Modal';
import { PrintReportModal } from '../ui/PrintReportModal';
import { StatusText } from '../ui/StatusText';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiFetch } from '../../lib/api';
import { exportToExcelXlsx } from '../../lib/excel';
import { downloadTableReportPdf } from '../../lib/pdf';
import type {
  AcademicSessionRecord,
  ClassRecord,
  ExaminationRecord,
  OrganizationRecord,
  PromotionBatchRecord,
  PromotionCandidateRecord,
  PromotionHistoryRecord,
  PromotionRules,
  SectionRecord,
} from '../../types/index';

interface ExamPromotionViewProps {
  sessions: AcademicSessionRecord[];
  classes: ClassRecord[];
  sections: SectionRecord[];
  exams: ExaminationRecord[];
  organization?: OrganizationRecord | null;
  onRefreshParent: () => Promise<void>;
}

interface CandidateDraftRow extends PromotionCandidateRecord {
  selected: boolean;
  decision: 'promoted' | 'repeated' | 'graduated' | 'transferred' | 'withdrawn';
  toClassId: string;
  toSectionId: string;
  toRollNumber: string;
  overrideReason: string;
}

export function ExamPromotionView({
  sessions,
  classes,
  sections,
  exams,
  organization,
  onRefreshParent,
}: ExamPromotionViewProps) {
  const { user, addToast } = useAuth();
  const [saving, setSaving] = useState(false);
  const [historyTab, setHistoryTab] = useState<'records' | 'batches' | 'promoted'>('records');

  const [promoBatches, setPromoBatches] = useState<PromotionBatchRecord[]>([]);
  const [promoRecords, setPromoRecords] = useState<PromotionHistoryRecord[]>([]);
  const [promotedList, setPromotedList] = useState<PromotionHistoryRecord[]>([]);
  const [promotedLoading, setPromotedLoading] = useState(false);
  const [promotedOrg, setPromotedOrg] = useState<OrganizationRecord | null>(null);
  const [promotedSessionFilter, setPromotedSessionFilter] = useState('');
  const [promotedClassFilter, setPromotedClassFilter] = useState('');
  const [promotedSectionFilter, setPromotedSectionFilter] = useState('');
  const [printPromotedOpen, setPrintPromotedOpen] = useState(false);
  const [pdfExporting, setPdfExporting] = useState(false);
  const [promotionRules, setPromotionRules] = useState<PromotionRules | null>(null);

  const [form, setForm] = useState({
    fromSessionId: '',
    toSessionId: '',
    fromClassId: '',
    toClassId: '',
    sectionId: '',
    examId: '',
    batchNotes: '',
  });
  const [candidates, setCandidates] = useState<CandidateDraftRow[]>([]);
  const [editingRecord, setEditingRecord] = useState<PromotionHistoryRecord | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editForm, setEditForm] = useState({
    decision: 'promoted' as CandidateDraftRow['decision'],
    toClassId: '',
    toSectionId: '',
    toRollNumber: '',
    overrideReason: '',
  });

  const loadHistory = useCallback(async () => {
    try {
      const res = await apiFetch<{
        batches: PromotionBatchRecord[];
        records: PromotionHistoryRecord[];
      }>('/api/org/promotions');
      setPromoBatches(res.batches || []);
      setPromoRecords(res.records || []);
    } catch (err) {
      addToast('error', 'Failed to load promotion history', err instanceof ApiError ? err.message : undefined);
    }
  }, [addToast]);

  const loadPromotedList = useCallback(async () => {
    setPromotedLoading(true);
    try {
      const qs = new URLSearchParams();
      if (promotedSessionFilter) qs.set('sessionId', promotedSessionFilter);
      if (promotedClassFilter) qs.set('classId', promotedClassFilter);
      if (promotedSectionFilter) qs.set('sectionId', promotedSectionFilter);

      const url = qs.toString()
        ? `/api/org/promotions/promoted-list?${qs.toString()}`
        : '/api/org/promotions/promoted-list';
      const res = await apiFetch<{
        records: PromotionHistoryRecord[];
        organization?: OrganizationRecord | null;
      }>(url);
      setPromotedList(res.records || []);
      if (res.organization) setPromotedOrg(res.organization);
    } catch (err) {
      addToast('error', 'Failed to load yearly promoted list', err instanceof ApiError ? err.message : undefined);
    } finally {
      setPromotedLoading(false);
    }
  }, [addToast, promotedSessionFilter, promotedClassFilter, promotedSectionFilter]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    loadPromotedList();
  }, [loadPromotedList]);

  const availableExamsForFilter = exams.filter((ex) => {
    if (form.fromSessionId && String(ex.session_id) !== form.fromSessionId) return false;
    if (form.fromClassId && String(ex.class_id) !== form.fromClassId) return false;
    return true;
  });

  const fromClassSections = sections.filter((s) => !form.fromClassId || String(s.class_id) === form.fromClassId);

  const handleLoadStudents = async () => {
    if (!form.fromSessionId || !form.fromClassId) {
      addToast('error', 'Select Source Session and From Class first');
      return;
    }
    setSaving(true);
    try {
      const qs = new URLSearchParams({
        fromSessionId: form.fromSessionId,
        fromClassId: form.fromClassId,
      });
      if (form.toSessionId) qs.set('toSessionId', form.toSessionId);
      if (form.examId) qs.set('examId', form.examId);
      if (form.sectionId) qs.set('sectionId', form.sectionId);

      const res = await apiFetch<{
        students: PromotionCandidateRecord[];
        promotionRules: PromotionRules;
        selectedExam: { id: number; name: string } | null;
      }>(`/api/org/promotions/preview?${qs.toString()}`);

      setPromotionRules(res.promotionRules);
      if (res.selectedExam && !form.examId) {
        setForm((prev) => ({ ...prev, examId: String(res.selectedExam!.id) }));
      }
      setCandidates(
        (res.students || []).map((st) => ({
          ...st,
          selected: !st.existingPromotion,
          decision: st.suggestedDecision || (st.eligible ? 'promoted' : 'repeated'),
          toClassId: form.toClassId,
          toSectionId: '',
          toRollNumber: st.suggested_roll_number || st.generated_roll_number || st.roll_number || '',
          overrideReason: '',
        }))
      );
    } catch (err) {
      addToast('error', 'Preview failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateRollsByRank = () => {
    setCandidates((prev) => {
      const passedIndices = prev
        .map((c, idx) => ({ c, idx }))
        .filter(({ c }) => c.passFail === 'Pass' || c.decision === 'promoted')
        .sort(
          (a, b) =>
            Number(a.c.merit_rank ?? 999999) - Number(b.c.merit_rank ?? 999999) ||
            Number(b.c.total_obtained ?? 0) - Number(a.c.total_obtained ?? 0) ||
            Number(b.c.gpa ?? 0) - Number(a.c.gpa ?? 0)
        );
      const nextRollMap = new Map<number, string>();
      passedIndices.forEach(({ idx }, rankIdx) => {
        nextRollMap.set(idx, String(rankIdx + 1));
      });
      return prev.map((c, idx) =>
        nextRollMap.has(idx) ? { ...c, toRollNumber: nextRollMap.get(idx)! } : c
      );
    });
    addToast('success', 'Roll numbers generated', 'Assigned sequential roll numbers based on merit ranking.');
  };

  const handleSelectEligibleOnly = () => {
    setCandidates((prev) =>
      prev.map((c) => ({
        ...c,
        selected: !c.existingPromotion && c.eligible,
        decision: c.eligible ? 'promoted' : 'repeated',
      }))
    );
  };

  const handleSelectAll = (checked: boolean) => {
    setCandidates((prev) =>
      prev.map((c) => ({
        ...c,
        selected: c.existingPromotion ? false : checked,
      }))
    );
  };

  const handleExecutePromotion = async () => {
    const selectedRows = candidates.filter((c) => c.selected);
    if (selectedRows.length === 0) {
      addToast('error', 'Select at least one student to process');
      return;
    }
    if (!form.toSessionId || form.fromSessionId === form.toSessionId) {
      addToast(
        'error',
        'Select a Different Target Session',
        '5. To Session cannot be the same as 1. From Session. Select or create the next academic session (e.g., 2028) under Academic Sessions.'
      );
      return;
    }
    if (!form.toClassId) {
      addToast('error', 'Select Default Promotion Class', 'Choose a target class in 6. Promote To Class.');
      return;
    }

    const missingOverride = selectedRows.find(
      (r) => r.decision === 'promoted' && form.examId && !r.eligible && r.overrideReason.trim().length < 3
    );
    if (missingOverride) {
      addToast(
        'error',
        'Override Reason Required',
        `${missingOverride.full_name} did not meet exam promotion criteria. Enter an override reason (3+ chars) or change decision to Repeat.`
      );
      return;
    }

    setSaving(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/org/promotions/execute', {
        method: 'POST',
        body: JSON.stringify({
          fromSessionId: Number(form.fromSessionId),
          toSessionId: Number(form.toSessionId),
          fromClassId: Number(form.fromClassId),
          toClassId: Number(form.toClassId),
          examinationId: form.examId ? Number(form.examId) : null,
          batchNotes: form.batchNotes,
          decisions: selectedRows.map((r) => ({
            studentUserId: r.student_user_id,
            decision: r.decision,
            toClassId: r.toClassId ? Number(r.toClassId) : Number(form.toClassId),
            toSectionId: r.toSectionId ? Number(r.toSectionId) : null,
            toRollNumber: r.toRollNumber,
            overrideReason: r.overrideReason,
          })),
        }),
      });
      addToast('success', 'Promotion completed', res.message);
      setCandidates([]);
      await Promise.all([loadHistory(), loadPromotedList()]);
      await onRefreshParent();
    } catch (err) {
      addToast('error', 'Promotion failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const openEditRecord = (rec: PromotionHistoryRecord) => {
    setEditingRecord(rec);
    setEditForm({
      decision: (['promoted', 'repeated', 'graduated', 'transferred', 'withdrawn'].includes(rec.decision)
        ? rec.decision
        : 'promoted') as CandidateDraftRow['decision'],
      toClassId: String(rec.to_class_id || ''),
      toSectionId: rec.to_section_id ? String(rec.to_section_id) : '',
      toRollNumber: rec.to_roll_number || '',
      overrideReason: rec.override_reason || '',
    });
  };

  const handleSaveEditRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecord) return;
    setEditSaving(true);
    try {
      const res = await apiFetch<{ message: string }>(`/api/org/promotions/records/${editingRecord.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          decision: editForm.decision,
          toClassId: editForm.toClassId ? Number(editForm.toClassId) : editingRecord.to_class_id,
          toSectionId: editForm.toSectionId ? Number(editForm.toSectionId) : null,
          toRollNumber: editForm.toRollNumber,
          overrideReason: editForm.overrideReason,
        }),
      });
      addToast('success', 'Decision updated', res.message);
      setEditingRecord(null);
      await Promise.all([loadHistory(), loadPromotedList()]);
      await onRefreshParent();
    } catch (err) {
      addToast('error', 'Update failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setEditSaving(false);
    }
  };

  const selectedCount = candidates.filter((c) => c.selected).length;
  const eligibleCount = candidates.filter((c) => c.eligible).length;

  const promotedFilterSections = sections.filter(
    (s) => !promotedClassFilter || String(s.class_id) === promotedClassFilter
  );

  const selectedSessionName = promotedSessionFilter
    ? sessions.find((s) => String(s.id) === promotedSessionFilter)?.name || 'Selected Year'
    : 'All Academic Years';
  const selectedClassName = promotedClassFilter
    ? classes.find((c) => String(c.id) === promotedClassFilter)?.name || 'Selected Class'
    : 'All Classes';
  const selectedSectionName = promotedSectionFilter
    ? sections.find((s) => String(s.id) === promotedSectionFilter)?.name || 'Selected Section'
    : 'All Sections';

  const promotedFilterSummary = `${selectedSessionName} · ${selectedClassName} · ${selectedSectionName}`;
  const effectiveOrg = promotedOrg || organization;

  const promotedExportColumns = [
    { key: 'student_code', label: 'Student ID', mono: true },
    { key: 'student_name', label: 'Student Name' },
    { key: 'class_name', label: 'Class' },
    { key: 'section_name', label: 'Section / Branch' },
    { key: 'from_session_name', label: 'Previous Academic Session' },
    { key: 'to_session_name', label: 'Promoted Academic Session' },
    { key: 'promotion_status', label: 'Promotion Status' },
  ];

  const promotedExportRows = promotedList.map((r) => ({
    student_code: r.student_code || `ST-${r.student_user_id}`,
    student_name: r.student_name,
    class_name: r.to_class_name,
    section_name: r.to_section_name || '—',
    from_session_name: r.from_session_name,
    to_session_name: r.to_session_name,
    promotion_status: r.decision === 'promoted' ? 'Promoted' : r.decision,
  }));

  const handleExportPromotedPdf = async () => {
    setPdfExporting(true);
    try {
      const slug = [selectedSessionName, selectedClassName, selectedSectionName]
        .join('-')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      await downloadTableReportPdf({
        filename: `promoted-students-${slug || 'report'}.pdf`,
        title: 'Yearly Promoted Students List',
        subtitle: promotedFilterSummary,
        institutionName: effectiveOrg?.name || 'Academic Institution',
        institutionCode: effectiveOrg?.code,
        institutionLogoUrl: effectiveOrg?.logo_url,
        institutionAddress: effectiveOrg?.address,
        institutionPhone: effectiveOrg?.phone,
        dateRangePrefix: 'Filter',
        dateRangeLabel: promotedFilterSummary,
        totalRecordsLabel: 'Total Promoted',
        totalCount: promotedList.length,
        generatedBy: user?.fullName,
        summaryItems: [
          { label: 'Promoted Academic Year', value: selectedSessionName },
          { label: 'Class', value: selectedClassName },
          { label: 'Section / Branch', value: selectedSectionName },
          { label: 'Total Promoted Students', value: String(promotedList.length) },
        ],
        columns: promotedExportColumns,
        rows: promotedExportRows,
        footerNote: `${effectiveOrg?.name || 'Institution'} — Official Yearly Student Promotion Register`,
      });
      addToast('success', 'PDF downloaded', `Exported ${promotedList.length} promoted student record(s).`);
    } catch (err) {
      addToast('error', 'PDF export failed', err instanceof Error ? err.message : undefined);
    } finally {
      setPdfExporting(false);
    }
  };

  const handleExportPromotedExcel = () => {
    const slug = [selectedSessionName, selectedClassName, selectedSectionName]
      .join('-')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    exportToExcelXlsx({
      filename: `promoted-students-${slug || 'report'}.xlsx`,
      sheetName: 'Promoted Students',
      title: `${effectiveOrg?.name || 'Institution'} — Yearly Promoted Students List`,
      subtitle: `Filters: ${promotedFilterSummary} | Total Promoted: ${promotedList.length} | Generated: ${new Date().toLocaleString()}`,
      columns: promotedExportColumns.map((c) => c.label),
      rows: promotedExportRows.map((r) => [
        r.student_code,
        r.student_name,
        r.class_name,
        r.section_name,
        r.from_session_name,
        r.to_session_name,
        r.promotion_status,
      ]),
    });
    addToast('success', 'Excel (.xlsx) downloaded', `Exported ${promotedList.length} promoted student record(s).`);
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Exam-Result Based Student Promotion</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Evaluate promotion eligibility using centralized manual or online examination results while preserving all historical transcripts.
            </p>
          </div>
          {promotionRules && (
            <div className="text-[11px] bg-slate-50 border border-slate-200 rounded-md px-3 py-1.5 font-mono text-slate-700">
              Rules: Min GPA {promotionRules.minGpa} · Min {promotionRules.minPercentage}% ·{' '}
              {promotionRules.allowWithFailedSubjects
                ? `Max ${promotionRules.maxFailedSubjects} failed subject(s)`
                : 'Must pass all subjects'}
            </div>
          )}
        </div>

        <div className="grid sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">1. From Session</label>
            <select
              value={form.fromSessionId}
              onChange={(e) => {
                const nextFrom = e.target.value;
                setForm({
                  ...form,
                  fromSessionId: nextFrom,
                  toSessionId: form.toSessionId === nextFrom ? '' : form.toSessionId,
                  examId: '',
                });
              }}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="">Select Session</option>
              {sessions.map((s) => (
                <option key={s.id} value={String(s.id)}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">2. From Class</label>
            <select
              value={form.fromClassId}
              onChange={(e) => setForm({ ...form, fromClassId: e.target.value, sectionId: '', examId: '' })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="">Select Class</option>
              {classes.map((c) => (
                <option key={c.id} value={String(c.id)}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">3. Section (Optional)</label>
            <select
              value={form.sectionId}
              onChange={(e) => setForm({ ...form, sectionId: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="">All Sections</option>
              {fromClassSections.map((sec) => (
                <option key={sec.id} value={String(sec.id)}>{sec.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">4. Reference Exam</label>
            <select
              value={form.examId}
              onChange={(e) => setForm({ ...form, examId: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="">Auto / Latest Exam</option>
              {availableExamsForFilter.map((ex) => (
                <option key={ex.id} value={String(ex.id)}>
                  {ex.name} ({ex.approval_status})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">5. To Session</label>
            <select
              value={form.toSessionId}
              onChange={(e) => setForm({ ...form, toSessionId: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="">Select Next Session</option>
              {sessions.map((s) => {
                const isSame = Boolean(form.fromSessionId) && String(s.id) === form.fromSessionId;
                return (
                  <option key={s.id} value={String(s.id)} disabled={isSame}>
                    {s.name}{isSame ? ' (Source Session)' : ''}
                  </option>
                );
              })}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">6. Promote To Class</label>
            <select
              value={form.toClassId}
              onChange={(e) => {
                const nextCls = e.target.value;
                setForm({ ...form, toClassId: nextCls });
                setCandidates((prev) => prev.map((c) => ({ ...c, toClassId: nextCls, toSectionId: '' })));
              }}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
            >
              <option value="">Target Class</option>
              {classes.map((c) => (
                <option key={c.id} value={String(c.id)}>{c.name}</option>
              ))}
            </select>
          </div>
        </div>

        {sessions.length < 2 && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
            You currently only have {sessions.length} academic session. Create the next academic session (e.g. 2028) under <strong>Academic Sessions</strong> before executing promotion.
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <input
            type="text"
            placeholder="Optional promotion batch remarks (e.g., Annual Exam 2026 Promotion)..."
            value={form.batchNotes}
            onChange={(e) => setForm({ ...form, batchNotes: e.target.value })}
            className="flex-1 min-w-[240px] px-3 py-2 text-xs border border-slate-300 rounded-md"
          />
          <button
            type="button"
            disabled={saving}
            onClick={handleLoadStudents}
            className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap cursor-pointer"
          >
            Load Exam-Based Candidates
          </button>
        </div>

        {candidates.length > 0 && (
          <div className="space-y-3 pt-2 border-t border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-slate-900">
                  {selectedCount} of {candidates.length} selected
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-emerald-700 font-medium">{eligibleCount} eligible</span>
                <span className="text-slate-400">·</span>
                <span className="text-rose-700 font-medium">{candidates.length - eligibleCount} not eligible</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleGenerateRollsByRank}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Auto-Generate Rolls by Rank</span>
                </button>
                <button
                  type="button"
                  onClick={handleSelectEligibleOnly}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded cursor-pointer"
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                  <span>Select Eligible &amp; Auto-Map</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectAll(true)}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectAll(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-300 hover:bg-slate-50 rounded cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
              </div>
            </div>

            <div className="border border-slate-200 rounded-md overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                    <th className="px-3 py-2 w-8">Pick</th>
                    <th className="px-3 py-2">Student</th>
                    <th className="px-3 py-2">Exam Outcome &amp; Eligibility</th>
                    <th className="px-3 py-2">Decision</th>
                    <th className="px-3 py-2">Target Class &amp; Section</th>
                    <th className="px-3 py-2">New Roll</th>
                    <th className="px-3 py-2">Override Reason (If Ineligible)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {candidates.map((st, idx) => {
                    const alreadyProcessed = Boolean(st.existingPromotion);
                    const effTargetClassId = st.decision === 'promoted' ? (st.toClassId || form.toClassId) : form.fromClassId;
                    const targetSections = sections.filter((sec) => String(sec.class_id) === effTargetClassId);
                    const needsOverride = Boolean(form.examId) && st.decision === 'promoted' && !st.eligible;

                    return (
                      <tr key={st.student_user_id} className={!st.selected ? 'opacity-60' : undefined}>
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            disabled={alreadyProcessed}
                            checked={st.selected}
                            onChange={(e) => {
                              const next = [...candidates];
                              next[idx] = { ...st, selected: e.target.checked };
                              setCandidates(next);
                            }}
                            className="w-4 h-4 rounded disabled:cursor-not-allowed"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <p className="font-medium text-slate-900">{st.full_name}</p>
                          <p className="text-[11px] font-mono text-slate-500">
                            {st.student_code} · Roll {st.roll_number || '—'}
                            {st.section_name ? ` · Sec ${st.section_name}` : ''}
                          </p>
                          {st.existingPromotion && (
                            <p className="text-[11px] text-amber-700 font-medium mt-0.5">
                              Already processed ({st.existingPromotion.decision}) · Use Edit in History
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusText status={st.passFail} />
                            <span className="font-mono text-slate-800 tabular-nums">
                              {st.gpa !== null ? `GPA ${Number(st.gpa).toFixed(2)} (${st.grade}) · ${st.percentage}%` : 'No Exam Result'}
                            </span>
                          </div>
                          <p className={`text-[11px] mt-0.5 ${st.eligible ? 'text-emerald-700' : 'text-rose-700'}`}>
                            {st.eligibilityReason}
                          </p>
                        </td>
                        <td className="px-3 py-2">
                          <select
                            value={st.decision}
                            onChange={(e) => {
                              const next = [...candidates];
                              next[idx] = {
                                ...st,
                                decision: e.target.value as CandidateDraftRow['decision'],
                              };
                              setCandidates(next);
                            }}
                            className="px-2 py-1 border border-slate-300 rounded bg-white"
                          >
                            <option value="promoted">Promote to Next Class</option>
                            <option value="repeated">Repeat / Retain in Class</option>
                            <option value="graduated">Graduated</option>
                            <option value="transferred">Transferred Out</option>
                            <option value="withdrawn">Withdrawn</option>
                          </select>
                        </td>
                        <td className="px-3 py-2">
                          {st.decision === 'promoted' ? (
                            <div className="flex items-center gap-1.5">
                              <select
                                value={st.toClassId || form.toClassId}
                                onChange={(e) => {
                                  const next = [...candidates];
                                  next[idx] = { ...st, toClassId: e.target.value, toSectionId: '' };
                                  setCandidates(next);
                                }}
                                className="px-2 py-1 border border-slate-300 rounded bg-white"
                              >
                                <option value="">Target Class</option>
                                {classes.map((c) => (
                                  <option key={c.id} value={String(c.id)}>{c.name}</option>
                                ))}
                              </select>
                              <select
                                value={st.toSectionId}
                                onChange={(e) => {
                                  const next = [...candidates];
                                  next[idx] = { ...st, toSectionId: e.target.value };
                                  setCandidates(next);
                                }}
                                className="px-2 py-1 border border-slate-300 rounded bg-white"
                              >
                                <option value="">Section</option>
                                {targetSections.map((sec) => (
                                  <option key={sec.id} value={String(sec.id)}>{sec.name}</option>
                                ))}
                              </select>
                            </div>
                          ) : (
                            <span className="text-slate-400">
                              {st.decision === 'repeated' ? 'Retained in same class' : 'Status update only'}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {st.decision === 'promoted' ? (
                            <input
                              type="text"
                              value={st.toRollNumber}
                              onChange={(e) => {
                                const next = [...candidates];
                                next[idx] = { ...st, toRollNumber: e.target.value };
                                setCandidates(next);
                              }}
                              className="w-16 px-2 py-1 border border-slate-300 rounded font-mono bg-white"
                            />
                          ) : (
                            <span className="font-mono text-slate-500">{st.roll_number || '—'}</span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {needsOverride ? (
                            <div className="flex items-center gap-1">
                              <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              <input
                                type="text"
                                placeholder="Required override reason..."
                                value={st.overrideReason}
                                onChange={(e) => {
                                  const next = [...candidates];
                                  next[idx] = { ...st, overrideReason: e.target.value };
                                  setCandidates(next);
                                }}
                                className="w-44 px-2 py-1 border border-amber-300 bg-amber-50/40 rounded text-xs"
                              />
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                disabled={saving}
                onClick={handleExecutePromotion}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>Execute Promotion ({selectedCount} Students)</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Promotion History & Yearly Promoted List Tabs */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">Promotion &amp; Progression Audit History</h3>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-md">
            <button
              type="button"
              onClick={() => setHistoryTab('records')}
              className={`px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                historyTab === 'records' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Student Records ({promoRecords.length})
            </button>
            <button
              type="button"
              onClick={() => setHistoryTab('promoted')}
              className={`px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                historyTab === 'promoted' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Yearly Promoted List ({promotedList.length})
            </button>
            <button
              type="button"
              onClick={() => setHistoryTab('batches')}
              className={`px-3 py-1 text-xs font-medium rounded cursor-pointer ${
                historyTab === 'batches' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Promotion Batches ({promoBatches.length})
            </button>
          </div>
        </div>

        {historyTab === 'records' ? (
          <DataTable
            data={promoRecords}
            keyExtractor={(r) => r.id}
            emptyTitle="No student promotion records yet"
            columns={[
              {
                key: 'student',
                header: 'Student',
                render: (r) => (
                  <div>
                    <p className="font-medium text-slate-900">{r.student_name}</p>
                    <p className="text-xs font-mono text-slate-500">{r.student_code}</p>
                  </div>
                ),
              },
              {
                key: 'transition',
                header: 'Academic Transition',
                render: (r) => (
                  <div className="text-xs">
                    <p className="font-medium text-slate-900">
                      {r.from_class_name}
                      {r.from_section_name ? ` (${r.from_section_name})` : ''} → {r.to_class_name}
                      {r.to_section_name ? ` (${r.to_section_name})` : ''}
                    </p>
                    <p className="text-slate-500">
                      {r.from_session_name} → {r.to_session_name} · New Roll {r.to_roll_number || '—'}
                    </p>
                  </div>
                ),
              },
              {
                key: 'exam',
                header: 'Exam Outcome Snapshot',
                render: (r) => (
                  <div className="text-xs">
                    <p className="text-slate-800">{r.examination_name || 'Manual / Direct'}</p>
                    {r.gpa !== null && (
                      <p className="font-mono text-slate-500 tabular-nums">
                        GPA {Number(r.gpa).toFixed(2)} ({r.grade}) · {r.pass_fail}
                      </p>
                    )}
                  </div>
                ),
              },
              {
                key: 'decision',
                header: 'Decision',
                render: (r) => (
                  <div>
                    <StatusText status={r.decision} />
                    {Boolean(r.is_override) && (
                      <p className="text-[11px] text-amber-700 mt-0.5">Override: {r.override_reason}</p>
                    )}
                  </div>
                ),
              },
              {
                key: 'actor',
                header: 'Processed By / Date',
                render: (r) => (
                  <div className="text-xs text-slate-600">
                    <p>{r.processed_by_name}</p>
                    <p className="font-mono text-[11px] text-slate-400">
                      {(r.updated_at || r.created_at)?.slice(0, 10)}
                    </p>
                  </div>
                ),
              },
              {
                key: 'actions',
                header: 'Actions',
                align: 'right',
                render: (r) => (
                  <button
                    type="button"
                    disabled={r.batch_status === 'reversed'}
                    onClick={() => openEditRecord(r)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 disabled:opacity-50 rounded cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Edit</span>
                  </button>
                ),
              },
            ]}
          />
        ) : historyTab === 'promoted' ? (
          <div className="space-y-3">
            <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-wrap lg:flex-nowrap items-end justify-between gap-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:flex lg:items-end gap-2.5 w-full lg:w-auto lg:flex-1 min-w-0">
                <div className="min-w-0 lg:flex-1">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1 truncate">Academic Year</label>
                  <select
                    value={promotedSessionFilter}
                    onChange={(e) => setPromotedSessionFilter(e.target.value)}
                    className="w-full h-9 px-2.5 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">All Academic Years</option>
                    {sessions.map((s) => (
                      <option key={s.id} value={String(s.id)}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div className="min-w-0 lg:flex-1">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1 truncate">Class</label>
                  <select
                    value={promotedClassFilter}
                    onChange={(e) => {
                      setPromotedClassFilter(e.target.value);
                      setPromotedSectionFilter('');
                    }}
                    className="w-full h-9 px-2.5 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">All Classes</option>
                    {classes.map((c) => (
                      <option key={c.id} value={String(c.id)}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div className="min-w-0 lg:flex-1">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1 truncate">Section / Branch</label>
                  <select
                    value={promotedSectionFilter}
                    onChange={(e) => setPromotedSectionFilter(e.target.value)}
                    className="w-full h-9 px-2.5 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">All Sections / Branches</option>
                    {promotedFilterSections.map((sec) => (
                      <option key={sec.id} value={String(sec.id)}>{sec.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 shrink-0 w-full sm:w-auto justify-end">
                <button
                  type="button"
                  onClick={() => setPrintPromotedOpen(true)}
                  disabled={promotedLoading}
                  className="inline-flex items-center justify-center gap-1.5 h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <Printer className="w-3.5 h-3.5 shrink-0" />
                  <span>Print</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportPromotedPdf}
                  disabled={promotedLoading || pdfExporting}
                  className="inline-flex items-center justify-center gap-1.5 h-9 px-3 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>{pdfExporting ? 'Generating...' : 'PDF Export'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportPromotedExcel}
                  disabled={promotedLoading}
                  className="inline-flex items-center justify-center gap-1.5 h-9 px-3 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-md whitespace-nowrap cursor-pointer disabled:opacity-50"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                  <span>Excel (.xlsx)</span>
                </button>
              </div>
            </div>

            <DataTable
              data={promotedList}
              loading={promotedLoading}
              keyExtractor={(r) => r.id}
              pageSize={15}
              emptyTitle="No promoted students match the selected filters"
              emptyDescription="Adjust the Academic Year, Class, or Section filter above, or execute a promotion batch."
              columns={[
                {
                  key: 'student_code',
                  header: 'Student ID',
                  render: (r) => (
                    <span className="font-mono text-xs text-slate-700">{r.student_code || `ST-${r.student_user_id}`}</span>
                  ),
                },
                {
                  key: 'student_name',
                  header: 'Student Name',
                  render: (r) => <span className="font-medium text-slate-900">{r.student_name}</span>,
                },
                {
                  key: 'to_class_name',
                  header: 'Class',
                  render: (r) => <span className="text-xs font-medium text-slate-800">{r.to_class_name}</span>,
                },
                {
                  key: 'to_section_name',
                  header: 'Section / Branch',
                  render: (r) => <span className="text-xs text-slate-600">{r.to_section_name || '—'}</span>,
                },
                {
                  key: 'from_session_name',
                  header: 'Previous Academic Session',
                  render: (r) => <span className="text-xs text-slate-600">{r.from_session_name}</span>,
                },
                {
                  key: 'to_session_name',
                  header: 'Promoted Academic Session',
                  render: (r) => <span className="text-xs font-medium text-slate-900">{r.to_session_name}</span>,
                },
                {
                  key: 'decision',
                  header: 'Promotion Status',
                  render: (r) => <StatusText status={r.decision} />,
                },
              ]}
            />
          </div>
        ) : (
          <DataTable
            data={promoBatches}
            keyExtractor={(b) => b.id}
            emptyTitle="No promotion batches executed yet"
            columns={[
              {
                key: 'batch',
                header: 'Batch Transition',
                render: (b) => (
                  <div>
                    <p className="font-medium text-slate-900">
                      {b.from_class_name} → {b.to_class_name}
                    </p>
                    <p className="text-xs text-slate-500">
                      {b.from_session_name} → {b.to_session_name}
                      {b.examination_name ? ` · ${b.examination_name}` : ''}
                    </p>
                  </div>
                ),
              },
              {
                key: 'counts',
                header: 'Promoted / Retained',
                render: (b) => (
                  <span className="font-mono tabular-nums text-xs text-slate-800">
                    {b.total_promoted} promoted · {b.total_repeated} retained/other
                  </span>
                ),
              },
              {
                key: 'status',
                header: 'Status',
                render: (b) => <StatusText status={b.status} />,
              },
              {
                key: 'actions',
                header: 'Actions',
                align: 'right',
                render: (b) =>
                  b.status === 'completed' ? (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await apiFetch(`/api/org/promotions/${b.id}/reverse`, {
                            method: 'POST',
                            body: JSON.stringify({ reason: 'Authorized admin reversal' }),
                          });
                          addToast('info', 'Batch reversed');
                          await Promise.all([loadHistory(), loadPromotedList()]);
                          await onRefreshParent();
                        } catch (err) {
                          addToast('error', 'Reversal failed', err instanceof ApiError ? err.message : undefined);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reverse</span>
                    </button>
                  ) : null,
              },
            ]}
          />
        )}
      </div>

      <Modal
        open={Boolean(editingRecord)}
        onClose={() => setEditingRecord(null)}
        title={editingRecord ? `Edit Promotion Decision — ${editingRecord.student_name}` : 'Edit Promotion Decision'}
        maxWidth="lg"
      >
        {editingRecord && (
          <form onSubmit={handleSaveEditRecord} className="space-y-4">
            <div className="bg-slate-50 border border-slate-200 rounded-md px-3 py-2 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
              <span>
                <strong>{editingRecord.student_name}</strong> ({editingRecord.student_code})
              </span>
              <span className="font-mono text-slate-500">
                {editingRecord.from_session_name} → {editingRecord.to_session_name} · From {editingRecord.from_class_name}
              </span>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Promotion Decision</label>
              <select
                value={editForm.decision}
                onChange={(e) => {
                  const nextDecision = e.target.value as CandidateDraftRow['decision'];
                  setEditForm((prev) => ({
                    ...prev,
                    decision: nextDecision,
                    toClassId: nextDecision === 'promoted' ? (prev.toClassId || String(editingRecord.to_class_id)) : String(editingRecord.from_class_id),
                    toSectionId: '',
                  }));
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="promoted">Promote to Next Class</option>
                <option value="repeated">Repeat / Retain in Class</option>
                <option value="graduated">Graduated</option>
                <option value="transferred">Transferred Out</option>
                <option value="withdrawn">Withdrawn</option>
              </select>
            </div>

            {editForm.decision === 'promoted' ? (
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Target Class</label>
                  <select
                    value={editForm.toClassId}
                    onChange={(e) => setEditForm({ ...editForm, toClassId: e.target.value, toSectionId: '' })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    {classes.map((c) => (
                      <option key={c.id} value={String(c.id)}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Target Section</label>
                  <select
                    value={editForm.toSectionId}
                    onChange={(e) => setEditForm({ ...editForm, toSectionId: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">No / Default Section</option>
                    {sections
                      .filter((s) => String(s.class_id) === editForm.toClassId)
                      .map((sec) => (
                        <option key={sec.id} value={String(sec.id)}>{sec.name}</option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">New Roll Number</label>
                  <input
                    type="text"
                    value={editForm.toRollNumber}
                    onChange={(e) => setEditForm({ ...editForm, toRollNumber: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
                  />
                </div>
              </div>
            ) : editForm.decision === 'repeated' ? (
              <div className="bg-amber-50 border border-amber-200 rounded-md px-3 py-2 text-xs text-amber-800">
                Retained students remain in <strong>{editingRecord.from_class_name}</strong> ({editingRecord.from_session_name}) and are not moved to {editingRecord.to_session_name}.
              </div>
            ) : null}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Override / Update Reason {editForm.decision === 'promoted' && editingRecord.examination_id ? '(Required if exam-ineligible)' : '(Optional)'}
              </label>
              <input
                type="text"
                placeholder="Reason for decision or override..."
                value={editForm.overrideReason}
                onChange={(e) => setEditForm({ ...editForm, overrideReason: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditingRecord(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={editSaving}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
              >
                {editSaving ? 'Saving...' : 'Save Decision'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <PrintReportModal
        isOpen={printPromotedOpen}
        onClose={() => setPrintPromotedOpen(false)}
        filename={`promoted-students-${selectedSessionName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`}
        title="Yearly Promoted Students List"
        subtitle={promotedFilterSummary}
        institutionName={effectiveOrg?.name || 'Academic Institution'}
        institutionCode={effectiveOrg?.code}
        institutionLogoUrl={effectiveOrg?.logo_url}
        institutionAddress={effectiveOrg?.address}
        institutionPhone={effectiveOrg?.phone}
        dateRangeLabel={promotedFilterSummary}
        generatedBy={user?.fullName}
        summaryItems={[
          { label: 'Academic Year', value: selectedSessionName },
          { label: 'Class', value: selectedClassName },
          { label: 'Section / Branch', value: selectedSectionName },
          { label: 'Promoted Students', value: String(promotedList.length) },
        ]}
        columns={promotedExportColumns}
        rows={promotedExportRows}
        footerNote={`${effectiveOrg?.name || 'Institution'} — Official Yearly Student Promotion Register`}
      />
    </div>
  );
}
