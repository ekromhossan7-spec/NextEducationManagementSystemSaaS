'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardEdit,
  Download,
  FileCheck2,
  FileText,
  Globe,
  Hash,
  Laptop,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Settings2,
  Trash2,
  Upload,
} from 'lucide-react';
import { BulkImportModal, CsvExportButton } from '../ui/BulkCsvTools';
import { DataTable } from '../ui/DataTable';
import { ConfirmDialog, Modal } from '../ui/Modal';
import { StatusText } from '../ui/StatusText';
import { useAuth } from '../../context/AuthContext';
import { useUiConfig } from '../../context/ThemeUiContext';
import { ApiError, apiFetch } from '../../lib/api';
import type { CsvColumnDef } from '../../lib/csv';
import { downloadAllStudentMarksheetsPdf, downloadStudentMarksheetPdf } from '../../lib/pdf';
import { printReportContent } from '../../lib/print';
import type {
  AcademicSessionRecord,
  ClassRecord,
  ClassSubjectRecord,
  ExaminationRecord,
  OrganizationRecord,
  PromotionRules,
  ResultRecord,
  SectionRecord,
  SubjectRecord,
} from '../../types/index';
import { ExamPromotionView } from './ExamPromotionView';
import { ExamTabulationView } from './ExamTabulationView';
import { OnlineExamManagerModal } from './OnlineExamManagerModal';

export type ExamModuleView = 'exams' | 'marks' | 'results' | 'tabulation' | 'promotions';

interface ExaminationModuleProps {
  initialView?: ExamModuleView;
}

interface MarksSheetEntry {
  student_user_id: number;
  full_name: string;
  student_code: string;
  roll_number: string;
  section_id: number | null;
  section_name: string | null;
  obtained_marks: number | null;
  theory_marks: number | null;
  practical_marks: number | null;
  source_type: string;
  remarks: string;
  mark_status: string | null;
  online_attempt_status: string | null;
  online_score: number | null;
}

interface StudentExamSubjectEntry {
  subject_id: number;
  subject_name: string;
  subject_code: string;
  full_marks: number;
  pass_marks: number;
  theory_full_marks: number | null;
  practical_full_marks: number;
  has_practical: number;
  is_optional?: number | boolean;
  subject_type?: string;
  exam_date: string;
  obtained_marks: number | null;
  theory_marks: number | null;
  practical_marks: number | null;
  source_type: string;
  remarks: string;
  mark_status: string | null;
  online_attempt_status: string | null;
  online_score: number | null;
}

interface StudentExamRosterItem {
  student_user_id: number;
  full_name: string;
  student_code: string;
  login_user_id?: string;
  roll_number: string;
  section_id: number | null;
  section_name: string | null;
}

interface RevisionRecord {
  id: number;
  examination_id: number;
  examination_name: string;
  student_name: string;
  subject_name: string;
  previous_marks: number;
  new_marks: number;
  reason: string;
  revised_by_name: string;
  created_at: string;
}

interface GeneratedRollEntry {
  student_user_id: number;
  student_name: string;
  student_code: string;
  section_name: string | null;
  previous_roll_number: string;
  generated_roll_number: string;
  merit_rank: number | null;
  total_obtained: number;
  total_full: number;
  percentage: number;
  gpa: number;
  grade: string;
  pass_fail: string;
}

export function ExaminationModule({ initialView = 'exams' }: ExaminationModuleProps) {
  const { user, addToast } = useAuth();
  const { t } = useUiConfig();
  const [view, setView] = useState<ExamModuleView>(initialView);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [organization, setOrganization] = useState<OrganizationRecord | null>(null);
  const [enableMeritRank, setEnableMeritRank] = useState(true);
  const [sessions, setSessions] = useState<AcademicSessionRecord[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [sections, setSections] = useState<SectionRecord[]>([]);
  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);
  const [subjectAssignments, setSubjectAssignments] = useState<ClassSubjectRecord[]>([]);
  const [exams, setExams] = useState<ExaminationRecord[]>([]);
  const [results, setResults] = useState<ResultRecord[]>([]);
  const [revisions, setRevisions] = useState<RevisionRecord[]>([]);
  const [promotionRules, setPromotionRules] = useState<PromotionRules>({
    minGpa: 1.0,
    minPercentage: 33,
    allowWithFailedSubjects: false,
    maxFailedSubjects: 0,
    requirePublishedExam: false,
  });

  // Filters on Exams list
  const [examSessionFilter, setExamSessionFilter] = useState('');
  const [examClassFilter, setExamClassFilter] = useState('');
  const [examModeFilter, setExamModeFilter] = useState('');

  // Exam create/edit modal & delete confirmation
  const [examModalOpen, setExamModalOpen] = useState(false);
  const [editingExamId, setEditingExamId] = useState<number | null>(null);
  const [deleteExamTarget, setDeleteExamTarget] = useState<ExaminationRecord | null>(null);
  const [deletingExam, setDeletingExam] = useState(false);
  const [examForm, setExamForm] = useState({
    sessionId: '',
    classId: '',
    sectionId: '',
    name: '',
    category: 'half_yearly',
    deliveryMode: 'offline' as 'offline' | 'online' | 'hybrid',
    onlineDurationMinutes: '45',
    onlineInstructions: '',
    isOnlinePublished: false,
    startDate: '',
    endDate: '',
    resultPublishDate: '',
    weightage: '50',
    status: 'active' as 'active' | 'disabled',
  });

  // Promotion rules modal
  const [rulesModalOpen, setRulesModalOpen] = useState(false);
  const [rulesDraft, setRulesDraft] = useState<PromotionRules>(promotionRules);

  // Add exam subject modal
  const [examSubjTarget, setExamSubjTarget] = useState<ExaminationRecord | null>(null);
  const [examSubjForm, setExamSubjForm] = useState({
    subjectId: '',
    fullMarks: '100',
    passMarks: '33',
    hasPractical: false,
    theoryFullMarks: '70',
    practicalFullMarks: '30',
    isOptional: false,
    examDate: '',
  });

  // Online exam manager modal
  const [onlineExamTarget, setOnlineExamTarget] = useState<ExaminationRecord | null>(null);

  // Marks entry state (Subject-Based & Student-Based)
  const [markEntryMode, setMarkEntryMode] = useState<'subject' | 'student'>('subject');
  const [marksExamId, setMarksExamId] = useState('');
  const [marksSectionId, setMarksSectionId] = useState('');
  const [marksSubjectId, setMarksSubjectId] = useState('');
  const [marksSheet, setMarksSheet] = useState<MarksSheetEntry[]>([]);
  const [marksSubjectMeta, setMarksSubjectMeta] = useState<{
    full_marks: number;
    pass_marks: number;
    has_practical: number;
    theory_full_marks: number;
    practical_full_marks: number;
  }>({ full_marks: 100, pass_marks: 33, has_practical: 0, theory_full_marks: 100, practical_full_marks: 0 });
  const [marksInput, setMarksInput] = useState<Record<number, string>>({});
  const [theoryInput, setTheoryInput] = useState<Record<number, string>>({});
  const [practicalInput, setPracticalInput] = useState<Record<number, string>>({});
  const [remarksInput, setRemarksInput] = useState<Record<number, string>>({});
  const [bulkMarksOpen, setBulkMarksOpen] = useState(false);
  const [bulkMarksAction, setBulkMarksAction] = useState<'draft' | 'submitted'>('draft');

  // Student-Based Mark Entry state
  const [studentRoster, setStudentRoster] = useState<StudentExamRosterItem[]>([]);
  const [selectedStudentUserId, setSelectedStudentUserId] = useState('');
  const [studentSubjectsSheet, setStudentSubjectsSheet] = useState<StudentExamSubjectEntry[]>([]);
  const [stuMarksInput, setStuMarksInput] = useState<Record<number, string>>({});
  const [stuTheoryInput, setStuTheoryInput] = useState<Record<number, string>>({});
  const [stuPracticalInput, setStuPracticalInput] = useState<Record<number, string>>({});
  const [stuRemarksInput, setStuRemarksInput] = useState<Record<number, string>>({});
  const [loadingStudentSheet, setLoadingStudentSheet] = useState(false);

  // Results filter, report card preview & revision modal
  const [resultSessionFilter, setResultSessionFilter] = useState('');
  const [resultClassFilter, setResultClassFilter] = useState('');
  const [resultSectionFilter, setResultSectionFilter] = useState('');
  const [resultExamFilter, setResultExamFilter] = useState('');
  const [reportCardTarget, setReportCardTarget] = useState<ResultRecord | null>(null);
  const [bulkPdfModalOpen, setBulkPdfModalOpen] = useState(false);
  const [generatingBulkPdf, setGeneratingBulkPdf] = useState(false);
  const [weightedSessionId, setWeightedSessionId] = useState('');
  const [weightedClassId, setWeightedClassId] = useState('');
  const [weightedResults, setWeightedResults] = useState<
    Array<{
      student_user_id: number;
      student_name: string;
      student_code: string;
      roll_number: string;
      final_percentage: number;
      final_gpa: number;
      final_grade: string;
      pass_fail: string;
    }>
  >([]);
  const [reviseModalOpen, setReviseModalOpen] = useState(false);
  const [reviseForm, setReviseForm] = useState({
    examinationId: '',
    studentUserId: '',
    subjectId: '',
    newMarks: '',
    reason: '',
  });

  // Post-publication roll number generation & editable review state
  const [rollModalOpen, setRollModalOpen] = useState(false);
  const [rollModalExam, setRollModalExam] = useState<{
    id: number;
    name: string;
    class_name?: string;
    session_name?: string;
  } | null>(null);
  const [rollModalRows, setRollModalRows] = useState<GeneratedRollEntry[]>([]);
  const [rollModalLoading, setRollModalLoading] = useState(false);
  const [rollModalSaving, setRollModalSaving] = useState(false);
  const [rollStartNumber, setRollStartNumber] = useState('1');
  const [applyRollsToProfiles, setApplyRollsToProfiles] = useState(true);

  // Inline editable roll numbers on Results view (keyed by `${examination_id}:${student_user_id}`)
  const [inlineRollDrafts, setInlineRollDrafts] = useState<Record<string, string>>({});
  const [savingInlineRolls, setSavingInlineRolls] = useState(false);

  const canAdminExam = Boolean(
    user?.roles?.some((r) => ['org_owner', 'org_admin', 'academic_admin'].includes(r)) ||
      ['org_owner', 'org_admin', 'academic_admin'].includes(user?.primaryRole || '')
  );

  useEffect(() => {
    setView(initialView);
  }, [initialView]);

  const loadBase = useCallback(async () => {
    setLoading(true);
    try {
      const [sessRes, clsRes, secRes, subjRes, exRes, resData, settingsRes] = await Promise.all([
        apiFetch<{ sessions: AcademicSessionRecord[] }>('/api/org/sessions'),
        apiFetch<{ classes: ClassRecord[] }>('/api/org/classes'),
        apiFetch<{ sections: SectionRecord[] }>('/api/org/sections'),
        apiFetch<{ subjects: SubjectRecord[]; assignments?: ClassSubjectRecord[] }>('/api/org/subjects'),
        apiFetch<{ examinations: ExaminationRecord[] }>('/api/org/examinations'),
        apiFetch<{
          organization?: OrganizationRecord;
          enableMeritRank?: boolean;
          results: ResultRecord[];
          revisions?: RevisionRecord[];
        }>('/api/org/results'),
        apiFetch<{
          organization: OrganizationRecord;
          settings: { promotionRules?: PromotionRules; enableMeritRank?: boolean };
        }>('/api/org/settings'),
      ]);

      setSessions(sessRes.sessions || []);
      setClasses(clsRes.classes || []);
      setSections(secRes.sections || []);
      setSubjects(subjRes.subjects || []);
      setSubjectAssignments(subjRes.assignments || []);
      setExams(exRes.examinations || []);
      setResults(resData.results || []);
      setRevisions(resData.revisions || []);
      setOrganization(resData.organization || settingsRes.organization || null);
      setEnableMeritRank(resData.enableMeritRank ?? settingsRes.settings?.enableMeritRank ?? true);
      if (settingsRes.settings?.promotionRules) {
        setPromotionRules(settingsRes.settings.promotionRules);
        setRulesDraft(settingsRes.settings.promotionRules);
      }

      if (!marksExamId && exRes.examinations?.length) {
        const firstEligible =
          exRes.examinations.find((ex) => (ex.subjects || []).length > 0) || exRes.examinations[0];
        if (firstEligible) {
          setMarksExamId(String(firstEligible.id));
          if (firstEligible.subjects?.[0]) {
            setMarksSubjectId(String(firstEligible.subjects[0].subject_id));
          }
        }
      }
    } catch (err) {
      addToast('error', 'Failed to load exams', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [addToast, marksExamId]);

  useEffect(() => {
    loadBase();
  }, [loadBase]);

  const loadMarksSheet = useCallback(async () => {
    if (!marksExamId || !marksSubjectId) {
      setMarksSheet([]);
      return;
    }
    try {
      const qs = new URLSearchParams({
        examinationId: marksExamId,
        subjectId: marksSubjectId,
      });
      if (marksSectionId) qs.set('sectionId', marksSectionId);

      const data = await apiFetch<{
        examSubject: {
          full_marks: number;
          pass_marks: number;
          has_practical: number;
          theory_full_marks: number | null;
          practical_full_marks: number;
        };
        entries: MarksSheetEntry[];
      }>(`/api/org/marks?${qs.toString()}`);

      const full = Number(data.examSubject.full_marks || 100);
      const hasPrac = Number(data.examSubject.has_practical || 0);
      const pracFull = Number(data.examSubject.practical_full_marks || 0);
      const theoFull = Number(data.examSubject.theory_full_marks ?? full - pracFull);

      setMarksSubjectMeta({
        full_marks: full,
        pass_marks: Number(data.examSubject.pass_marks || 33),
        has_practical: hasPrac,
        theory_full_marks: theoFull,
        practical_full_marks: pracFull,
      });
      setMarksSheet(data.entries || []);

      const initMarks: Record<number, string> = {};
      const initTheo: Record<number, string> = {};
      const initPrac: Record<number, string> = {};
      const initRem: Record<number, string> = {};
      for (const e of data.entries || []) {
        const total = e.obtained_marks !== null && e.obtained_marks !== undefined ? String(e.obtained_marks) : '0';
        const theo =
          e.theory_marks !== null && e.theory_marks !== undefined
            ? String(e.theory_marks)
            : e.obtained_marks !== null
              ? String(e.obtained_marks)
              : '0';
        const prac = e.practical_marks !== null && e.practical_marks !== undefined ? String(e.practical_marks) : '0';
        initMarks[e.student_user_id] = total;
        initTheo[e.student_user_id] = theo;
        initPrac[e.student_user_id] = prac;
        initRem[e.student_user_id] = e.remarks || '';
      }
      setMarksInput(initMarks);
      setTheoryInput(initTheo);
      setPracticalInput(initPrac);
      setRemarksInput(initRem);
    } catch (err) {
      setMarksSheet([]);
      addToast('error', 'Marks access error', err instanceof ApiError ? err.message : undefined);
    }
  }, [marksExamId, marksSubjectId, marksSectionId, addToast]);

  const loadExamStudentRoster = useCallback(async () => {
    if (!marksExamId) {
      setStudentRoster([]);
      setSelectedStudentUserId('');
      return;
    }
    try {
      const qs = new URLSearchParams();
      if (marksSectionId) qs.set('sectionId', marksSectionId);
      const res = await apiFetch<{ students: StudentExamRosterItem[] }>(
        `/api/org/examinations/${marksExamId}/students${qs.toString() ? `?${qs.toString()}` : ''}`
      );
      const list = res.students || [];
      setStudentRoster(list);
      setSelectedStudentUserId((prev) =>
        prev && list.some((s) => String(s.student_user_id) === prev)
          ? prev
          : list[0]
            ? String(list[0].student_user_id)
            : ''
      );
    } catch (err) {
      setStudentRoster([]);
      setSelectedStudentUserId('');
      addToast('error', 'Failed to load students', err instanceof ApiError ? err.message : undefined);
    }
  }, [marksExamId, marksSectionId, addToast]);

  const loadStudentMarksSheet = useCallback(async () => {
    if (!marksExamId || !selectedStudentUserId) {
      setStudentSubjectsSheet([]);
      return;
    }
    setLoadingStudentSheet(true);
    try {
      const qs = new URLSearchParams({
        examinationId: marksExamId,
        studentUserId: selectedStudentUserId,
      });
      const res = await apiFetch<{ subjects: StudentExamSubjectEntry[] }>(
        `/api/org/marks-by-student?${qs.toString()}`
      );
      const subs = res.subjects || [];
      setStudentSubjectsSheet(subs);
      const initMarks: Record<number, string> = {};
      const initTheo: Record<number, string> = {};
      const initPrac: Record<number, string> = {};
      const initRem: Record<number, string> = {};
      for (const s of subs) {
        const total = s.obtained_marks !== null && s.obtained_marks !== undefined ? String(s.obtained_marks) : '0';
        const theo =
          s.theory_marks !== null && s.theory_marks !== undefined
            ? String(s.theory_marks)
            : s.obtained_marks !== null && s.obtained_marks !== undefined
              ? String(s.obtained_marks)
              : '0';
        const prac = s.practical_marks !== null && s.practical_marks !== undefined ? String(s.practical_marks) : '0';
        initMarks[s.subject_id] = total;
        initTheo[s.subject_id] = theo;
        initPrac[s.subject_id] = prac;
        initRem[s.subject_id] = s.remarks || '';
      }
      setStuMarksInput(initMarks);
      setStuTheoryInput(initTheo);
      setStuPracticalInput(initPrac);
      setStuRemarksInput(initRem);
    } catch (err) {
      setStudentSubjectsSheet([]);
      addToast('error', 'Failed to load student marks', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoadingStudentSheet(false);
    }
  }, [marksExamId, selectedStudentUserId, addToast]);

  useEffect(() => {
    if (view === 'marks') {
      if (markEntryMode === 'subject') {
        loadMarksSheet();
      } else {
        loadExamStudentRoster();
      }
    }
  }, [view, markEntryMode, loadMarksSheet, loadExamStudentRoster]);

  useEffect(() => {
    if (view === 'marks' && markEntryMode === 'student') {
      loadStudentMarksSheet();
    }
  }, [view, markEntryMode, loadStudentMarksSheet]);

  const validateMarksRow = (studentUserId: number): string | null => {
    if (marksSubjectMeta.has_practical) {
      const th = Number(theoryInput[studentUserId] ?? 0);
      const pr = Number(practicalInput[studentUserId] ?? 0);
      if (!Number.isFinite(th) || th < 0 || th > marksSubjectMeta.theory_full_marks) {
        return `Theory max ${marksSubjectMeta.theory_full_marks}`;
      }
      if (!Number.isFinite(pr) || pr < 0 || pr > marksSubjectMeta.practical_full_marks) {
        return `Practical max ${marksSubjectMeta.practical_full_marks}`;
      }
      if (th + pr > marksSubjectMeta.full_marks) {
        return `Total exceeds ${marksSubjectMeta.full_marks}`;
      }
    } else {
      const val = Number(marksInput[studentUserId] ?? 0);
      if (!Number.isFinite(val) || val < 0 || val > marksSubjectMeta.full_marks) {
        return `Must be 0–${marksSubjectMeta.full_marks}`;
      }
    }
    return null;
  };

  const validateStudentSubjectRow = (sub: StudentExamSubjectEntry): string | null => {
    const full = Number(sub.full_marks || 100);
    if (Number(sub.has_practical || 0) === 1) {
      const pracFull = Number(sub.practical_full_marks || 0);
      const theoFull = Number(sub.theory_full_marks ?? full - pracFull);
      const th = Number(stuTheoryInput[sub.subject_id] ?? 0);
      const pr = Number(stuPracticalInput[sub.subject_id] ?? 0);
      if (!Number.isFinite(th) || th < 0 || th > theoFull) return `Theory max ${theoFull}`;
      if (!Number.isFinite(pr) || pr < 0 || pr > pracFull) return `Practical max ${pracFull}`;
      if (th + pr > full) return `Total exceeds ${full}`;
    } else {
      const val = Number(stuMarksInput[sub.subject_id] ?? 0);
      if (!Number.isFinite(val) || val < 0 || val > full) {
        return `Must be 0–${full}`;
      }
    }
    return null;
  };

  const hasInvalidMarks = marksSheet.some((row) => validateMarksRow(row.student_user_id) !== null);
  const hasInvalidStudentMarks = studentSubjectsSheet.some((sub) => validateStudentSubjectRow(sub) !== null);

  const handleSaveMarks = async (action: 'draft' | 'submitted' | 'approved') => {
    if (!marksExamId || !marksSubjectId) return;
    if (hasInvalidMarks) {
      addToast('error', 'Invalid marks detected', 'Please ensure all marks stay within configured subject limits.');
      return;
    }
    setSaving(true);
    try {
      const entries = marksSheet.map((s) => {
        if (marksSubjectMeta.has_practical) {
          const th = Number(theoryInput[s.student_user_id] ?? 0);
          const pr = Number(practicalInput[s.student_user_id] ?? 0);
          return {
            studentUserId: s.student_user_id,
            theoryMarks: th,
            practicalMarks: pr,
            obtainedMarks: Math.round((th + pr) * 100) / 100,
            remarks: remarksInput[s.student_user_id] || '',
          };
        }
        return {
          studentUserId: s.student_user_id,
          obtainedMarks: Number(marksInput[s.student_user_id] ?? 0),
          remarks: remarksInput[s.student_user_id] || '',
        };
      });

      const res = await apiFetch<{ message: string }>('/api/org/marks', {
        method: 'POST',
        body: JSON.stringify({
          examinationId: Number(marksExamId),
          subjectId: Number(marksSubjectId),
          action,
          entries,
        }),
      });
      addToast('success', 'Marks saved', res.message);
      await loadMarksSheet();
      await loadBase();
    } catch (err) {
      addToast('error', 'Failed to save marks', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveStudentMarks = async (action: 'draft' | 'submitted' | 'approved') => {
    if (!marksExamId || !selectedStudentUserId || studentSubjectsSheet.length === 0) return;
    if (hasInvalidStudentMarks) {
      addToast('error', 'Invalid marks detected', 'Please ensure every subject mark stays within 0–100 limits.');
      return;
    }
    setSaving(true);
    try {
      const entries = studentSubjectsSheet.map((sub) => {
        if (Number(sub.has_practical || 0) === 1) {
          const th = Number(stuTheoryInput[sub.subject_id] ?? 0);
          const pr = Number(stuPracticalInput[sub.subject_id] ?? 0);
          return {
            subjectId: sub.subject_id,
            theoryMarks: th,
            practicalMarks: pr,
            obtainedMarks: Math.round((th + pr) * 100) / 100,
            remarks: stuRemarksInput[sub.subject_id] || '',
          };
        }
        return {
          subjectId: sub.subject_id,
          obtainedMarks: Number(stuMarksInput[sub.subject_id] ?? 0),
          remarks: stuRemarksInput[sub.subject_id] || '',
        };
      });

      const res = await apiFetch<{ message: string }>('/api/org/marks/student-bulk', {
        method: 'POST',
        body: JSON.stringify({
          examinationId: Number(marksExamId),
          studentUserId: Number(selectedStudentUserId),
          action,
          entries,
        }),
      });
      addToast('success', 'Student marks saved', res.message);
      await loadStudentMarksSheet();
      await loadBase();
    } catch (err) {
      addToast('error', 'Failed to save student marks', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const openRollNumberModal = useCallback(
    async (examId: number) => {
      setRollModalOpen(true);
      setRollModalLoading(true);
      try {
        const data = await apiFetch<{
          exam: { id: number; name: string; class_name?: string; session_name?: string };
          students: GeneratedRollEntry[];
        }>(`/api/org/examinations/${examId}/roll-numbers`);
        setRollModalExam(data.exam);
        setRollModalRows(data.students || []);
      } catch (err) {
        addToast('error', 'Failed to load roll numbers', err instanceof ApiError ? err.message : undefined);
        setRollModalOpen(false);
      } finally {
        setRollModalLoading(false);
      }
    },
    [addToast]
  );

  const handleAutoGenerateModalRolls = () => {
    const startVal = Math.max(1, parseInt(rollStartNumber, 10) || 1);
    let counter = startVal;
    setRollModalRows((prev) =>
      prev.map((row) => {
        if (row.pass_fail === 'Pass') {
          const assigned = String(counter);
          counter++;
          return { ...row, generated_roll_number: assigned };
        }
        return row;
      })
    );
  };

  const handleSaveModalRolls = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rollModalExam) return;
    setRollModalSaving(true);
    try {
      const res = await apiFetch<{ message: string }>(`/api/org/examinations/${rollModalExam.id}/roll-numbers`, {
        method: 'PUT',
        body: JSON.stringify({
          applyToStudentProfiles: applyRollsToProfiles,
          entries: rollModalRows.map((r) => ({
            studentUserId: r.student_user_id,
            rollNumber: r.generated_roll_number.trim(),
          })),
        }),
      });
      addToast('success', 'Roll numbers saved', res.message);
      setRollModalOpen(false);
      setInlineRollDrafts({});
      await loadBase();
    } catch (err) {
      addToast('error', 'Failed to save roll numbers', err instanceof ApiError ? err.message : undefined);
    } finally {
      setRollModalSaving(false);
    }
  };

  const handleSaveInlineResultRolls = async () => {
    const dirtyEntries = Object.entries(inlineRollDrafts);
    if (dirtyEntries.length === 0) return;
    setSavingInlineRolls(true);
    try {
      const byExam = new Map<number, Array<{ studentUserId: number; rollNumber: string }>>();
      for (const [key, rollNumber] of dirtyEntries) {
        const [examIdStr, studentIdStr] = key.split(':');
        const eid = Number(examIdStr);
        const sid = Number(studentIdStr);
        if (!eid || !sid) continue;
        if (!byExam.has(eid)) byExam.set(eid, []);
        byExam.get(eid)!.push({ studentUserId: sid, rollNumber: rollNumber.trim() });
      }
      for (const [eid, entries] of byExam.entries()) {
        await apiFetch<{ message: string }>(`/api/org/examinations/${eid}/roll-numbers`, {
          method: 'PUT',
          body: JSON.stringify({ applyToStudentProfiles: true, entries }),
        });
      }
      addToast('success', 'Roll numbers updated', 'Saved edited student roll numbers.');
      setInlineRollDrafts({});
      await loadBase();
    } catch (err) {
      addToast('error', 'Failed to save roll numbers', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSavingInlineRolls(false);
    }
  };

  const handleWorkflow = async (examId: number, stage: string) => {
    setSaving(true);
    try {
      const res = await apiFetch<{ message: string; published?: boolean }>(`/api/org/examinations/${examId}/workflow`, {
        method: 'POST',
        body: JSON.stringify({ stage }),
      });
      addToast('success', 'Workflow updated', res.message);
      await loadBase();
      if (stage === 'published') {
        await openRollNumberModal(examId);
      }
    } catch (err) {
      addToast('error', 'Workflow failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const openCreateExamModal = () => {
    const activeSes = sessions.find((s) => s.status === 'active') || sessions[0];
    setEditingExamId(null);
    setExamForm({
      sessionId: activeSes ? String(activeSes.id) : '',
      classId: classes[0] ? String(classes[0].id) : '',
      sectionId: '',
      name: '',
      category: 'half_yearly',
      deliveryMode: 'offline',
      onlineDurationMinutes: '45',
      onlineInstructions: '',
      isOnlinePublished: false,
      startDate: '',
      endDate: '',
      resultPublishDate: '',
      weightage: '50',
      status: 'active',
    });
    setExamModalOpen(true);
  };

  const openEditExamModal = (ex: ExaminationRecord) => {
    setEditingExamId(ex.id);
    setExamForm({
      sessionId: String(ex.session_id),
      classId: String(ex.class_id),
      sectionId: ex.section_id ? String(ex.section_id) : '',
      name: ex.name,
      category: ex.category || 'half_yearly',
      deliveryMode: (ex.delivery_mode || 'offline') as 'offline' | 'online' | 'hybrid',
      onlineDurationMinutes: String(ex.online_duration_minutes || 45),
      onlineInstructions: ex.online_instructions || '',
      isOnlinePublished: Boolean(ex.is_online_published),
      startDate: ex.start_date || '',
      endDate: ex.end_date || '',
      resultPublishDate: ex.result_publish_date || '',
      weightage: String(ex.weightage ?? 50),
      status: (ex.status || 'active') as 'active' | 'disabled',
    });
    setExamModalOpen(true);
  };

  const handleDeleteExam = async () => {
    if (!deleteExamTarget) return;
    setDeletingExam(true);
    try {
      const res = await apiFetch<{ message: string }>(`/api/org/examinations/${deleteExamTarget.id}`, {
        method: 'DELETE',
      });
      addToast('success', 'Examination deleted', res.message || `${deleteExamTarget.name} was deleted.`);
      setDeleteExamTarget(null);
      if (marksExamId === String(deleteExamTarget.id)) {
        setMarksExamId('');
        setMarksSubjectId('');
        setMarksSheet([]);
      }
      await loadBase();
    } catch (err) {
      addToast('error', 'Failed to delete examination', err instanceof ApiError ? err.message : undefined);
    } finally {
      setDeletingExam(false);
    }
  };

  const getAssignedSubjectsForExam = useCallback(
    (exam: ExaminationRecord | undefined, sectionIdFilter?: string) => {
      if (!exam) return [];
      const examSubjects = exam.subjects || [];
      if (canAdminExam) return examSubjects;
      if (!user?.id) return [];

      const effectiveSecId = sectionIdFilter
        ? Number(sectionIdFilter)
        : exam.section_id
          ? Number(exam.section_id)
          : null;

      return examSubjects.filter((sub) =>
        subjectAssignments.some(
          (a) =>
            Number(a.teacher_id) === Number(user.id) &&
            Number(a.class_id) === Number(exam.class_id) &&
            Number(a.subject_id) === Number(sub.subject_id) &&
            (!a.session_id || Number(a.session_id) === Number(exam.session_id)) &&
            (!effectiveSecId || !a.section_id || Number(a.section_id) === effectiveSecId)
        )
      );
    },
    [canAdminExam, subjectAssignments, user?.id]
  );

  const markEntryExams = canAdminExam
    ? exams
    : exams.filter((ex) => getAssignedSubjectsForExam(ex).length > 0);
  const selectedMarksExam =
    markEntryExams.find((e) => String(e.id) === marksExamId) ||
    (canAdminExam ? exams.find((e) => String(e.id) === marksExamId) : undefined);
  const markEntrySubjects = getAssignedSubjectsForExam(selectedMarksExam, marksSectionId);
  const markEntryClasses = canAdminExam
    ? classes
    : classes.filter((c) => markEntryExams.some((ex) => String(ex.class_id) === String(c.id)));

  useEffect(() => {
    if (view !== 'marks' || loading) return;

    if (markEntryExams.length === 0) {
      if (marksExamId) setMarksExamId('');
      if (marksSubjectId) setMarksSubjectId('');
      return;
    }

    if (!marksExamId || !markEntryExams.some((e) => String(e.id) === marksExamId)) {
      const nextExam = markEntryExams[0];
      const nextSubjects = getAssignedSubjectsForExam(nextExam);
      setMarksExamId(String(nextExam.id));
      setMarksSubjectId(nextSubjects[0] ? String(nextSubjects[0].subject_id) : '');
      return;
    }

    if (markEntrySubjects.length === 0) {
      if (marksSubjectId) setMarksSubjectId('');
    } else if (!marksSubjectId || !markEntrySubjects.some((s) => String(s.subject_id) === marksSubjectId)) {
      setMarksSubjectId(String(markEntrySubjects[0].subject_id));
    }
  }, [
    view,
    loading,
    markEntryExams,
    markEntrySubjects,
    marksExamId,
    marksSubjectId,
    getAssignedSubjectsForExam,
  ]);

  const marksClassSections = sections.filter((s) =>
    selectedMarksExam ? String(s.class_id) === String(selectedMarksExam.class_id) : false
  );

  const filteredExams = exams.filter((ex) => {
    if (examSessionFilter && String(ex.session_id) !== examSessionFilter) return false;
    if (examClassFilter && String(ex.class_id) !== examClassFilter) return false;
    if (examModeFilter && (ex.delivery_mode || 'offline') !== examModeFilter) return false;
    return true;
  });

  const selectedResultSection = sections.find((s) => String(s.id) === resultSectionFilter);

  const filteredResults = results.filter((r) => {
    if (resultSessionFilter && String(r.session_id) !== resultSessionFilter) return false;
    if (resultClassFilter && String(r.class_id) !== resultClassFilter) return false;
    if (resultSectionFilter) {
      const directIdMatch = String(r.section_id || '') === resultSectionFilter;
      const fallbackNameMatch = Boolean(
        selectedResultSection &&
          r.section_name &&
          r.section_name.trim().toLowerCase() === selectedResultSection.name.trim().toLowerCase() &&
          String(r.class_id) === String(selectedResultSection.class_id)
      );
      if (!directIdMatch && !fallbackNameMatch) return false;
    }
    if (resultExamFilter && String(r.examination_id) !== resultExamFilter) return false;
    return true;
  });

  const sortedFilteredResults = [...filteredResults].sort((a, b) => {
    if (a.examination_id !== b.examination_id) {
      return a.examination_id - b.examination_id;
    }
    const aRollRaw =
      (a.generated_roll_number && String(a.generated_roll_number).trim()) ||
      String(a.roll_number || '').trim();
    const bRollRaw =
      (b.generated_roll_number && String(b.generated_roll_number).trim()) ||
      String(b.roll_number || '').trim();
    const aNum = /^\d+$/.test(aRollRaw) ? Number(aRollRaw) : Number.MAX_SAFE_INTEGER;
    const bNum = /^\d+$/.test(bRollRaw) ? Number(bRollRaw) : Number.MAX_SAFE_INTEGER;
    if (aNum !== bNum) return aNum - bNum;
    if (aRollRaw !== bRollRaw) return aRollRaw.localeCompare(bRollRaw);
    const aRank = a.merit_rank ?? Number.MAX_SAFE_INTEGER;
    const bRank = b.merit_rank ?? Number.MAX_SAFE_INTEGER;
    if (aRank !== bRank) return aRank - bRank;
    return String(a.student_name || '').localeCompare(String(b.student_name || ''));
  });

  const resolvedBulkMarksheetResults = sortedFilteredResults.map((r) => {
    const key = `${r.examination_id}:${r.student_user_id}`;
    const draftRoll = inlineRollDrafts[key];
    if (draftRoll !== undefined && draftRoll.trim() !== '') {
      return {
        ...r,
        generated_roll_number: draftRoll.trim(),
        roll_number: draftRoll.trim(),
      };
    }
    return r;
  });

  const resultFilterExams = exams.filter((ex) => {
    if (resultSessionFilter && String(ex.session_id) !== resultSessionFilter) return false;
    if (resultClassFilter && String(ex.class_id) !== resultClassFilter) return false;
    return true;
  });

  const resultClassSections = sections.filter(
    (s) => !resultClassFilter || String(s.class_id) === resultClassFilter
  );

  const examModalSections = sections.filter((s) => String(s.class_id) === examForm.classId);

  return (
    <div className="space-y-4">

      {/* VIEW 1: EXAMINATIONS (UNIFIED ONLINE + MANUAL/OFFLINE) */}
      {view === 'exams' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={examSessionFilter}
                onChange={(e) => setExamSessionFilter(e.target.value)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="">All Sessions</option>
                {sessions.map((s) => (
                  <option key={s.id} value={String(s.id)}>{s.name}</option>
                ))}
              </select>
              <select
                value={examClassFilter}
                onChange={(e) => setExamClassFilter(e.target.value)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="">All Classes</option>
                {classes.map((c) => (
                  <option key={c.id} value={String(c.id)}>{c.name}</option>
                ))}
              </select>
              <select
                value={examModeFilter}
                onChange={(e) => setExamModeFilter(e.target.value)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
              >
                <option value="">All Exam Modes</option>
                <option value="offline">Manual / Offline</option>
                <option value="online">Online Exam</option>
                <option value="hybrid">Hybrid (Online + Offline)</option>
              </select>
            </div>

            {canAdminExam && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRulesDraft(promotionRules);
                    setRulesModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                >
                  <Settings2 className="w-3.5 h-3.5" />
                  <span>Promotion Rules</span>
                </button>
                <button
                  type="button"
                  onClick={openCreateExamModal}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create Examination</span>
                </button>
              </div>
            )}
          </div>

          <div className="grid gap-4">
            {filteredExams.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-500">
                No examinations match the selected filters.
              </div>
            ) : (
              filteredExams.map((ex) => {
                const mode = ex.delivery_mode || 'offline';
                const isOnlineCapable = mode === 'online' || mode === 'hybrid';
                return (
                  <div key={ex.id} className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-semibold text-slate-900">{ex.name}</h3>
                          <StatusText status={ex.approval_status} />
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded border ${
                              mode === 'online'
                                ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                : mode === 'hybrid'
                                  ? 'bg-purple-50 text-purple-800 border-purple-200'
                                  : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}
                          >
                            {isOnlineCapable ? <Globe className="w-3 h-3" /> : <FileText className="w-3 h-3" />}
                            <span>
                              {mode === 'online' ? 'Online Exam' : mode === 'hybrid' ? 'Hybrid Exam' : 'Manual / Offline'}
                            </span>
                          </span>
                          {isOnlineCapable && Boolean(ex.is_online_published) && (
                            <span className="px-2 py-0.5 text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                              Online Open ({ex.online_duration_minutes || 45}m)
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 mt-1 tabular-nums">
                          {ex.class_name}
                          {ex.section_name ? ` (${ex.section_name})` : ''} · Session {ex.session_name} · Weightage{' '}
                          {ex.weightage}% · {ex.start_date || 'TBD'} → {ex.end_date || 'TBD'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {canAdminExam && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditExamModal(ex)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteExamTarget(ex)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Delete</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const defaultSubj = subjects[0];
                                setExamSubjTarget(ex);
                                setExamSubjForm({
                                  subjectId: defaultSubj ? String(defaultSubj.id) : '',
                                  fullMarks: '100',
                                  passMarks: '33',
                                  hasPractical: false,
                                  theoryFullMarks: '70',
                                  practicalFullMarks: '30',
                                  isOptional: String(defaultSubj?.subject_type || '').toLowerCase() === 'optional',
                                  examDate: '',
                                });
                              }}
                              className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                            >
                              + Add Subject
                            </button>
                          </>
                        )}

                        {isOnlineCapable && (
                          <button
                            type="button"
                            onClick={() => setOnlineExamTarget(ex)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded cursor-pointer"
                          >
                            <Laptop className="w-3.5 h-3.5" />
                            <span>Questions &amp; Online Grading</span>
                          </button>
                        )}

                        {canAdminExam && ex.approval_status === 'published' && (
                          <button
                            type="button"
                            onClick={() => openRollNumberModal(ex.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded cursor-pointer"
                          >
                            <Hash className="w-3.5 h-3.5" />
                            <span>Edit Roll Numbers</span>
                          </button>
                        )}

                        {canAdminExam && ex.approval_status !== 'published' && (
                          <>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleWorkflow(ex.id, 'reviewed')}
                              className="px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 rounded cursor-pointer"
                            >
                              Mark Reviewed
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleWorkflow(ex.id, 'approved')}
                              className="px-2.5 py-1.5 text-xs font-medium text-blue-800 bg-blue-50 hover:bg-blue-100 rounded cursor-pointer"
                            >
                              Approve Results
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleWorkflow(ex.id, 'published')}
                              className="px-2.5 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded cursor-pointer"
                            >
                              Publish Results
                            </button>
                          </>
                        )}

                        {(canAdminExam || getAssignedSubjectsForExam(ex).length > 0) && (
                          <button
                            type="button"
                            onClick={() => {
                              const allowed = getAssignedSubjectsForExam(ex);
                              setMarksExamId(String(ex.id));
                              setMarksSectionId('');
                              setMarksSubjectId(allowed[0] ? String(allowed[0].subject_id) : '');
                              setView('marks');
                            }}
                            className="px-2.5 py-1.5 text-xs font-medium text-blue-700 border border-blue-200 hover:bg-blue-50 rounded cursor-pointer"
                          >
                            Enter Marks
                          </button>
                        )}
                      </div>
                    </div>

                    {ex.subjects && ex.subjects.length > 0 && (
                      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-3 border-t border-slate-100">
                        {ex.subjects.map((sub) => (
                          <div
                            key={sub.id}
                            className="px-3 py-2 bg-slate-50 border border-slate-200 rounded text-xs flex items-start justify-between gap-2"
                          >
                            <div>
                              <p className="font-medium text-slate-900">
                                {sub.subject_name}{' '}
                                {(Boolean(sub.is_optional) || String(sub.subject_type || '').toLowerCase() === 'optional') && (
                                  <span className="text-[10px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded ml-1">
                                    4th / Optional
                                  </span>
                                )}
                              </p>
                              <p className="text-slate-500 font-mono tabular-nums mt-0.5">
                                Full {sub.full_marks} · Pass {sub.pass_marks}
                                {Boolean(sub.has_practical) &&
                                  ` (Th ${sub.theory_full_marks ?? 0} + Pr ${sub.practical_full_marks ?? 0})`}
                              </p>
                            </div>
                            {canAdminExam && ex.approval_status !== 'published' && (
                              <button
                                type="button"
                                title="Remove subject from exam"
                                onClick={async () => {
                                  try {
                                    await apiFetch(`/api/org/examinations/${ex.id}/subjects/${sub.subject_id}`, {
                                      method: 'DELETE',
                                    });
                                    addToast('info', 'Subject removed');
                                    await loadBase();
                                  } catch (err) {
                                    addToast('error', 'Remove failed', err instanceof ApiError ? err.message : undefined);
                                  }
                                }}
                                className="p-1 text-slate-400 hover:text-rose-600 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* VIEW 2: UNIFIED MANUAL & ONLINE MARK ENTRY */}
      {view === 'marks' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          {/* Mark Entry Workflow Mode Switcher */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Examination Mark Entry</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Every subject is graded out of <span className="font-semibold text-slate-700">100 Full Marks</span>. Switch between Subject-Based and Student-Based entry at any time.
              </p>
            </div>
            <div className="inline-flex rounded-md border border-slate-300 bg-slate-50 p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setMarkEntryMode('subject')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  markEntryMode === 'subject'
                    ? 'bg-blue-700 text-white shadow-sm'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                Subject-Based Mark Entry
              </button>
              <button
                type="button"
                onClick={() => setMarkEntryMode('student')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  markEntryMode === 'student'
                    ? 'bg-blue-700 text-white shadow-sm'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                Student-Based Mark Entry
              </button>
            </div>
          </div>

          {markEntryMode === 'subject' ? (
            <>
              <div className="grid sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Examination</label>
                  <select
                    value={marksExamId ?? ''}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setMarksExamId(nextId);
                      setMarksSectionId('');
                      const found = markEntryExams.find((x) => String(x.id) === nextId);
                      const allowed = getAssignedSubjectsForExam(found);
                      setMarksSubjectId(allowed[0] ? String(allowed[0].subject_id) : '');
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">Select examination</option>
                    {markEntryExams.map((ex) => (
                      <option key={ex.id} value={String(ex.id)}>
                        {ex.name} — {ex.class_name} ({(ex.delivery_mode || 'offline').toUpperCase()} · {ex.approval_status})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Section Filter (Optional)</label>
                  <select
                    value={marksSectionId}
                    onChange={(e) => setMarksSectionId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">All Sections</option>
                    {marksClassSections.map((sec) => (
                      <option key={sec.id} value={String(sec.id)}>{sec.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Subject</label>
                  <select
                    value={marksSubjectId ?? ''}
                    onChange={(e) => setMarksSubjectId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">
                      {markEntrySubjects.length === 0 ? 'No assigned subjects' : 'Select subject'}
                    </option>
                    {markEntrySubjects.map((sub) => (
                      <option key={sub.subject_id} value={String(sub.subject_id)}>
                        {sub.subject_name} (Full: {sub.full_marks}, Pass: {sub.pass_marks}
                        {sub.has_practical ? `, Th ${sub.theory_full_marks} + Pr ${sub.practical_full_marks}` : ''})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {marksSheet.length === 0 ? (
                <p className="text-sm text-slate-500 py-8 text-center">
                  {!canAdminExam && markEntryExams.length === 0
                    ? 'No examination subjects are currently assigned to you for mark entry.'
                    : 'Select an examination and subject assigned to you to record or review student marks.'}
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                    <div className="text-xs text-slate-600 flex flex-wrap items-center gap-2">
                      <span className="font-medium text-slate-900">
                        Full Marks: {marksSubjectMeta.full_marks} · Pass Marks: {marksSubjectMeta.pass_marks}
                      </span>
                      {Boolean(marksSubjectMeta.has_practical) && (
                        <span className="px-2 py-0.5 bg-blue-50 text-blue-800 border border-blue-200 rounded font-mono">
                          Theory Max {marksSubjectMeta.theory_full_marks} + Practical Max {marksSubjectMeta.practical_full_marks}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <CsvExportButton
                        label="Export Marks Sheet CSV"
                        filename={`marks-sheet-${marksExamId}-${marksSubjectId}.csv`}
                        columns={[
                          { header: 'student_code', accessor: (m) => m.student_code },
                          { header: 'full_name', accessor: (m) => m.full_name },
                          { header: 'roll_number', accessor: (m) => m.roll_number || '' },
                          ...(marksSubjectMeta.has_practical
                            ? [
                                { header: 'theory_marks', accessor: (m: MarksSheetEntry) => theoryInput[m.student_user_id] ?? m.theory_marks ?? 0 },
                                { header: 'practical_marks', accessor: (m: MarksSheetEntry) => practicalInput[m.student_user_id] ?? m.practical_marks ?? 0 },
                              ]
                            : []),
                          { header: 'obtained_marks', accessor: (m) => marksInput[m.student_user_id] ?? m.obtained_marks ?? 0 },
                          { header: 'remarks', accessor: (m) => remarksInput[m.student_user_id] ?? m.remarks ?? '' },
                        ]}
                        rows={marksSheet}
                      />
                      <button
                        type="button"
                        onClick={() => setBulkMarksOpen(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Import Marks CSV</span>
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto border border-slate-200 rounded-md">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                          <th className="px-4 py-2.5">Roll / ID</th>
                          <th className="px-4 py-2.5">Student Name</th>
                          {marksSubjectMeta.has_practical ? (
                            <>
                              <th className="px-4 py-2.5">Theory (Max {marksSubjectMeta.theory_full_marks})</th>
                              <th className="px-4 py-2.5">Practical (Max {marksSubjectMeta.practical_full_marks})</th>
                              <th className="px-4 py-2.5">Total ({marksSubjectMeta.full_marks})</th>
                            </>
                          ) : (
                            <th className="px-4 py-2.5">Obtained (Max {marksSubjectMeta.full_marks})</th>
                          )}
                          <th className="px-4 py-2.5">Remarks</th>
                          <th className="px-4 py-2.5">Source &amp; Stage</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-sm">
                        {marksSheet.map((row) => {
                          const errMsg = validateMarksRow(row.student_user_id);
                          const computedTotal = marksSubjectMeta.has_practical
                            ? Math.round(
                                (Number(theoryInput[row.student_user_id] ?? 0) +
                                  Number(practicalInput[row.student_user_id] ?? 0)) *
                                  100
                              ) / 100
                            : Number(marksInput[row.student_user_id] ?? 0);

                          return (
                            <tr key={row.student_user_id} className={errMsg ? 'bg-rose-50/40' : undefined}>
                              <td className="px-4 py-2 font-mono text-xs text-slate-600">
                                {row.roll_number || '—'} · {row.student_code}
                                {row.section_name ? <span className="block text-slate-400">Sec {row.section_name}</span> : null}
                              </td>
                              <td className="px-4 py-2 font-medium text-slate-900">{row.full_name}</td>

                              {marksSubjectMeta.has_practical ? (
                                <>
                                  <td className="px-4 py-2">
                                    <input
                                      type="number"
                                      min={0}
                                      max={marksSubjectMeta.theory_full_marks}
                                      step="0.5"
                                      value={theoryInput[row.student_user_id] ?? '0'}
                                      onChange={(e) => {
                                        const v = e.target.value;
                                        setTheoryInput((prev) => ({ ...prev, [row.student_user_id]: v }));
                                        const pr = Number(practicalInput[row.student_user_id] ?? 0);
                                        setMarksInput((prev) => ({
                                          ...prev,
                                          [row.student_user_id]: String(Math.round((Number(v || 0) + pr) * 100) / 100),
                                        }));
                                      }}
                                      className="w-24 px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
                                    />
                                  </td>
                                  <td className="px-4 py-2">
                                    <input
                                      type="number"
                                      min={0}
                                      max={marksSubjectMeta.practical_full_marks}
                                      step="0.5"
                                      value={practicalInput[row.student_user_id] ?? '0'}
                                      onChange={(e) => {
                                        const v = e.target.value;
                                        setPracticalInput((prev) => ({ ...prev, [row.student_user_id]: v }));
                                        const th = Number(theoryInput[row.student_user_id] ?? 0);
                                        setMarksInput((prev) => ({
                                          ...prev,
                                          [row.student_user_id]: String(Math.round((th + Number(v || 0)) * 100) / 100),
                                        }));
                                      }}
                                      className="w-24 px-2.5 py-1.5 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
                                    />
                                  </td>
                                  <td className="px-4 py-2 font-mono font-semibold tabular-nums">
                                    <span className={errMsg ? 'text-rose-700' : 'text-slate-900'}>{computedTotal}</span>
                                    {errMsg && <span className="block text-[11px] font-sans text-rose-600">{errMsg}</span>}
                                  </td>
                                </>
                              ) : (
                                <td className="px-4 py-2">
                                  <input
                                    type="number"
                                    min={0}
                                    max={marksSubjectMeta.full_marks}
                                    step="0.5"
                                    value={marksInput[row.student_user_id] ?? '0'}
                                    onChange={(e) =>
                                      setMarksInput((prev) => ({ ...prev, [row.student_user_id]: e.target.value }))
                                    }
                                    className={`w-28 px-2.5 py-1.5 text-sm font-mono tabular-nums border rounded-md ${
                                      errMsg ? 'border-rose-500 bg-rose-50 text-rose-900' : 'border-slate-300'
                                    }`}
                                  />
                                  {errMsg && <p className="text-[11px] text-rose-600 mt-0.5">{errMsg}</p>}
                                </td>
                              )}

                              <td className="px-4 py-2">
                                <input
                                  type="text"
                                  placeholder="Optional note"
                                  value={remarksInput[row.student_user_id] ?? ''}
                                  onChange={(e) =>
                                    setRemarksInput((prev) => ({ ...prev, [row.student_user_id]: e.target.value }))
                                  }
                                  className="w-36 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                                />
                              </td>
                              <td className="px-4 py-2">
                                <div className="flex flex-col gap-1">
                                  <div className="flex items-center gap-1.5">
                                    <StatusText status={row.mark_status || 'draft'} />
                                    <span className="px-1.5 py-0.5 text-[10px] font-mono uppercase bg-slate-100 text-slate-600 rounded">
                                      {row.source_type || 'manual'}
                                    </span>
                                  </div>
                                  {row.online_attempt_status && (
                                    <span className="text-[11px] text-indigo-700 font-mono">
                                      Online: {row.online_score} ({row.online_attempt_status})
                                    </span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {hasInvalidMarks && (
                    <div className="flex items-center gap-2 px-3 py-2 bg-rose-50 border border-rose-200 rounded-md text-xs text-rose-800">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>One or more mark entries exceed the configured full marks. Fix highlighted entries before saving.</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                    <button
                      type="button"
                      disabled={saving || hasInvalidMarks}
                      onClick={() => handleSaveMarks('draft')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md disabled:opacity-50 cursor-pointer"
                    >
                      <ClipboardEdit className="w-3.5 h-3.5" />
                      <span>{t('exams.saveMarksButton', 'Save Draft Marks')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={saving || hasInvalidMarks}
                      onClick={() => handleSaveMarks('submitted')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 cursor-pointer"
                    >
                      <FileCheck2 className="w-3.5 h-3.5" />
                      <span>Submit for Review</span>
                    </button>
                    {canAdminExam && (
                      <button
                        type="button"
                        disabled={saving || hasInvalidMarks}
                        onClick={() => handleSaveMarks('approved')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Approve Marks</span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </>
          ) : (
            <>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">1. Examination</label>
                  <select
                    value={marksExamId ?? ''}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setMarksExamId(nextId);
                      setMarksSectionId('');
                      setSelectedStudentUserId('');
                      const found = markEntryExams.find((x) => String(x.id) === nextId);
                      const allowed = getAssignedSubjectsForExam(found);
                      setMarksSubjectId(allowed[0] ? String(allowed[0].subject_id) : '');
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">Select examination</option>
                    {markEntryExams.map((ex) => (
                      <option key={ex.id} value={String(ex.id)}>
                        {ex.name} — {ex.class_name} ({ex.approval_status})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">2. Class</label>
                  <select
                    value={selectedMarksExam ? String(selectedMarksExam.class_id) : ''}
                    onChange={(e) => {
                      const clsId = e.target.value;
                      const matchingExam = markEntryExams.find((x) => String(x.class_id) === clsId);
                      if (matchingExam) {
                        setMarksExamId(String(matchingExam.id));
                        setMarksSectionId('');
                        setSelectedStudentUserId('');
                        const allowed = getAssignedSubjectsForExam(matchingExam);
                        setMarksSubjectId(allowed[0] ? String(allowed[0].subject_id) : '');
                      } else {
                        setMarksExamId('');
                        setStudentRoster([]);
                        setSelectedStudentUserId('');
                        setStudentSubjectsSheet([]);
                        addToast('info', 'No examination for selected class', 'No examination with assigned subjects was found for that class.');
                      }
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">Select class</option>
                    {markEntryClasses.map((c) => (
                      <option key={c.id} value={String(c.id)}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Section Filter (Optional)</label>
                  <select
                    value={marksSectionId}
                    onChange={(e) => setMarksSectionId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">All Sections</option>
                    {marksClassSections.map((sec) => (
                      <option key={sec.id} value={String(sec.id)}>{sec.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">3. Individual Student</label>
                  <select
                    value={selectedStudentUserId}
                    onChange={(e) => setSelectedStudentUserId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">Select student</option>
                    {studentRoster.map((st) => (
                      <option key={st.student_user_id} value={String(st.student_user_id)}>
                        {st.roll_number ? `Roll ${st.roll_number} · ` : ''}{st.full_name} ({st.student_code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {loadingStudentSheet ? (
                <div className="h-44 bg-slate-50 border border-slate-200 rounded-md animate-pulse" />
              ) : !marksExamId || !selectedStudentUserId ? (
                <p className="text-sm text-slate-500 py-8 text-center">
                  Select an examination, class, and individual student to enter marks across all subjects on a single sheet.
                </p>
              ) : studentSubjectsSheet.length === 0 ? (
                <p className="text-sm text-slate-500 py-8 text-center">
                  No subjects are configured (or assigned to you) for this examination yet. Add subjects in the Examination tab first.
                </p>
              ) : (
                <>
                  {(() => {
                    const activeStudent = studentRoster.find((s) => String(s.student_user_id) === selectedStudentUserId);
                    const totalFull = studentSubjectsSheet.reduce((acc, s) => acc + Number(s.full_marks || 100), 0);
                    const totalObtained = studentSubjectsSheet.reduce((acc, s) => {
                      if (Number(s.has_practical || 0) === 1) {
                        return acc + Number(stuTheoryInput[s.subject_id] ?? 0) + Number(stuPracticalInput[s.subject_id] ?? 0);
                      }
                      return acc + Number(stuMarksInput[s.subject_id] ?? 0);
                    }, 0);
                    const pct = totalFull > 0 ? ((totalObtained / totalFull) * 100).toFixed(1) : '0.0';
                    return (
                      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-md px-4 py-2.5 text-xs">
                        <div className="flex flex-wrap items-center gap-2 text-slate-700">
                          <span className="font-semibold text-slate-900">{activeStudent?.full_name}</span>
                          <span className="font-mono text-slate-500">ID: {activeStudent?.student_code}</span>
                          {activeStudent?.roll_number && (
                            <span className="font-mono text-slate-500">Roll: {activeStudent.roll_number}</span>
                          )}
                          {activeStudent?.section_name && (
                            <span className="text-slate-500">Section: {activeStudent.section_name}</span>
                          )}
                        </div>
                        <div className="font-mono font-semibold text-slate-900 tabular-nums">
                          Total: {Math.round(totalObtained * 100) / 100} / {totalFull} ({pct}%)
                        </div>
                      </div>
                    );
                  })()}

                  <div className="overflow-x-auto border border-slate-200 rounded-md">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                          <th className="px-4 py-2.5">Subject</th>
                          <th className="px-4 py-2.5 text-right">Full Marks</th>
                          <th className="px-4 py-2.5 text-right">Pass Marks</th>
                          <th className="px-4 py-2.5">Obtained Marks</th>
                          <th className="px-4 py-2.5">Remarks</th>
                          <th className="px-4 py-2.5">Source &amp; Stage</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-sm">
                        {studentSubjectsSheet.map((sub) => {
                          const errMsg = validateStudentSubjectRow(sub);
                          const hasPrac = Number(sub.has_practical || 0) === 1;
                          const full = Number(sub.full_marks || 100);
                          const pracMax = Number(sub.practical_full_marks || 0);
                          const theoMax = Number(sub.theory_full_marks ?? full - pracMax);
                          const totalVal = hasPrac
                            ? Math.round((Number(stuTheoryInput[sub.subject_id] ?? 0) + Number(stuPracticalInput[sub.subject_id] ?? 0)) * 100) / 100
                            : Number(stuMarksInput[sub.subject_id] ?? 0);

                          return (
                            <tr key={sub.subject_id} className={errMsg ? 'bg-rose-50/40' : undefined}>
                              <td className="px-4 py-2.5">
                                <p className="font-medium text-slate-900">
                                  {sub.subject_name}{' '}
                                  {(Boolean(sub.is_optional) || String(sub.subject_type || '').toLowerCase() === 'optional') && (
                                    <span className="text-[10px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded ml-1">
                                      4th / Optional
                                    </span>
                                  )}
                                </p>
                                <p className="text-[11px] font-mono text-slate-500">
                                  {sub.subject_code}
                                  {hasPrac ? ` · Th ${theoMax} + Pr ${pracMax}` : ''}
                                </p>
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono font-semibold text-slate-700 tabular-nums">
                                {full}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono text-slate-500 tabular-nums">
                                {sub.pass_marks}
                              </td>
                              <td className="px-4 py-2.5">
                                {hasPrac ? (
                                  <div className="flex flex-wrap items-center gap-2">
                                    <div className="flex items-center gap-1">
                                      <span className="text-[11px] text-slate-500">Th:</span>
                                      <input
                                        type="number"
                                        min={0}
                                        max={theoMax}
                                        step="0.5"
                                        value={stuTheoryInput[sub.subject_id] ?? '0'}
                                        onChange={(e) => {
                                          const v = e.target.value;
                                          setStuTheoryInput((prev) => ({ ...prev, [sub.subject_id]: v }));
                                          const pr = Number(stuPracticalInput[sub.subject_id] ?? 0);
                                          setStuMarksInput((prev) => ({
                                            ...prev,
                                            [sub.subject_id]: String(Math.round((Number(v || 0) + pr) * 100) / 100),
                                          }));
                                        }}
                                        className="w-20 px-2 py-1 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
                                      />
                                    </div>
                                    <div className="flex items-center gap-1">
                                      <span className="text-[11px] text-slate-500">Pr:</span>
                                      <input
                                        type="number"
                                        min={0}
                                        max={pracMax}
                                        step="0.5"
                                        value={stuPracticalInput[sub.subject_id] ?? '0'}
                                        onChange={(e) => {
                                          const v = e.target.value;
                                          setStuPracticalInput((prev) => ({ ...prev, [sub.subject_id]: v }));
                                          const th = Number(stuTheoryInput[sub.subject_id] ?? 0);
                                          setStuMarksInput((prev) => ({
                                            ...prev,
                                            [sub.subject_id]: String(Math.round((th + Number(v || 0)) * 100) / 100),
                                          }));
                                        }}
                                        className="w-20 px-2 py-1 text-sm font-mono tabular-nums border border-slate-300 rounded-md"
                                      />
                                    </div>
                                    <span className={`font-mono text-xs font-semibold ${errMsg ? 'text-rose-700' : 'text-slate-700'}`}>
                                      = {totalVal}
                                    </span>
                                  </div>
                                ) : (
                                  <input
                                    type="number"
                                    min={0}
                                    max={full}
                                    step="0.5"
                                    value={stuMarksInput[sub.subject_id] ?? '0'}
                                    onChange={(e) =>
                                      setStuMarksInput((prev) => ({ ...prev, [sub.subject_id]: e.target.value }))
                                    }
                                    className={`w-28 px-2.5 py-1.5 text-sm font-mono tabular-nums border rounded-md ${
                                      errMsg ? 'border-rose-500 bg-rose-50 text-rose-900' : 'border-slate-300'
                                    }`}
                                  />
                                )}
                                {errMsg && <p className="text-[11px] text-rose-600 mt-0.5">{errMsg}</p>}
                              </td>
                              <td className="px-4 py-2.5">
                                <input
                                  type="text"
                                  placeholder="Optional note"
                                  value={stuRemarksInput[sub.subject_id] ?? ''}
                                  onChange={(e) =>
                                    setStuRemarksInput((prev) => ({ ...prev, [sub.subject_id]: e.target.value }))
                                  }
                                  className="w-36 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                                />
                              </td>
                              <td className="px-4 py-2.5">
                                <div className="flex flex-col gap-1">
                                  <div className="flex items-center gap-1.5">
                                    <StatusText status={sub.mark_status || 'draft'} />
                                    <span className="px-1.5 py-0.5 text-[10px] font-mono uppercase bg-slate-100 text-slate-600 rounded">
                                      {sub.source_type || 'manual'}
                                    </span>
                                  </div>
                                  {sub.online_attempt_status && (
                                    <span className="text-[11px] text-indigo-700 font-mono">
                                      Online: {sub.online_score} ({sub.online_attempt_status})
                                    </span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {hasInvalidStudentMarks && (
                    <div className="flex items-center gap-2 px-3 py-2 bg-rose-50 border border-rose-200 rounded-md text-xs text-rose-800">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>One or more subject mark entries exceed Full Marks (100). Fix highlighted entries before saving.</span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                    <button
                      type="button"
                      disabled={saving || hasInvalidStudentMarks}
                      onClick={() => handleSaveStudentMarks('draft')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md disabled:opacity-50 cursor-pointer"
                    >
                      <ClipboardEdit className="w-3.5 h-3.5" />
                      <span>Save All Marks (Draft)</span>
                    </button>
                    <button
                      type="button"
                      disabled={saving || hasInvalidStudentMarks}
                      onClick={() => handleSaveStudentMarks('submitted')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 cursor-pointer"
                    >
                      <FileCheck2 className="w-3.5 h-3.5" />
                      <span>Submit All Marks for Review</span>
                    </button>
                    {canAdminExam && (
                      <button
                        type="button"
                        disabled={saving || hasInvalidStudentMarks}
                        onClick={() => handleSaveStudentMarks('approved')}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Approve All Marks</span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* VIEW 3: CENTRALIZED RESULTS, REPORT CARDS & REVISIONS */}
      {view === 'results' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={resultSessionFilter}
                onChange={(e) => {
                  setResultSessionFilter(e.target.value);
                  setResultExamFilter('');
                }}
                className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-md"
              >
                <option value="">All Sessions</option>
                {sessions.map((s) => (
                  <option key={s.id} value={String(s.id)}>{s.name}</option>
                ))}
              </select>
              <select
                value={resultClassFilter}
                onChange={(e) => {
                  setResultClassFilter(e.target.value);
                  setResultSectionFilter('');
                  setResultExamFilter('');
                }}
                className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-md"
              >
                <option value="">All Classes</option>
                {classes.map((c) => (
                  <option key={c.id} value={String(c.id)}>{c.name}</option>
                ))}
              </select>
              <select
                value={resultSectionFilter}
                onChange={(e) => setResultSectionFilter(e.target.value)}
                className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-md"
              >
                <option value="">All Sections</option>
                {resultClassSections.map((sec) => (
                  <option key={sec.id} value={String(sec.id)}>{sec.name}</option>
                ))}
              </select>
              <select
                value={resultExamFilter ?? ''}
                onChange={(e) => setResultExamFilter(e.target.value)}
                className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-md"
              >
                <option value="">All Examinations</option>
                {resultFilterExams.map((ex) => (
                  <option key={ex.id} value={String(ex.id)}>
                    {ex.name} ({ex.class_name})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={loading || resolvedBulkMarksheetResults.length === 0}
                onClick={() => {
                  setReportCardTarget(null);
                  setBulkPdfModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed rounded-md cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>All Results – Print / Download PDF</span>
              </button>
              <CsvExportButton
                label="Export Results CSV"
                filename="exam-results-export.csv"
                columns={[
                  { header: 'merit_rank', accessor: (r) => r.merit_rank ?? '' },
                  { header: 'student_code', accessor: (r) => r.student_code },
                  { header: 'student_name', accessor: (r) => r.student_name },
                  { header: 'roll_number', accessor: (r) => r.roll_number || '' },
                  { header: 'section_name', accessor: (r) => r.section_name || '' },
                  { header: 'class_name', accessor: (r) => r.class_name },
                  { header: 'session_name', accessor: (r) => r.session_name },
                  { header: 'examination_name', accessor: (r) => r.examination_name },
                  { header: 'total_obtained', accessor: (r) => r.total_obtained },
                  { header: 'total_full', accessor: (r) => r.total_full },
                  { header: 'percentage', accessor: (r) => r.percentage },
                  { header: 'gpa', accessor: (r) => Number(r.gpa).toFixed(2) },
                  { header: 'grade', accessor: (r) => r.grade },
                  { header: 'pass_fail', accessor: (r) => r.pass_fail },
                  { header: 'status', accessor: (r) => r.status },
                ] as CsvColumnDef<ResultRecord>[]}
                rows={filteredResults}
              />
              {canAdminExam && Object.keys(inlineRollDrafts).length > 0 && (
                <button
                  type="button"
                  disabled={savingInlineRolls}
                  onClick={handleSaveInlineResultRolls}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {savingInlineRolls
                      ? 'Saving Rolls...'
                      : `Save Roll Edits (${Object.keys(inlineRollDrafts).length})`}
                  </span>
                </button>
              )}
              {canAdminExam && (() => {
                const targetPublishedExam =
                  (resultExamFilter
                    ? exams.find((ex) => String(ex.id) === resultExamFilter && ex.approval_status === 'published')
                    : null) ||
                  exams.find(
                    (ex) =>
                      ex.approval_status === 'published' &&
                      filteredResults.some((r) => r.examination_id === ex.id)
                  );
                if (!targetPublishedExam) return null;
                return (
                  <button
                    type="button"
                    onClick={() => openRollNumberModal(targetPublishedExam.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-md cursor-pointer"
                  >
                    <Hash className="w-3.5 h-3.5" />
                    <span>Edit Roll Numbers by Rank</span>
                  </button>
                );
              })()}
              {canAdminExam && (
                <button
                  type="button"
                  onClick={() => {
                    setReviseForm({
                      examinationId: resultExamFilter || (exams[0] ? String(exams[0].id) : ''),
                      studentUserId: filteredResults[0] ? String(filteredResults[0].student_user_id) : '',
                      subjectId: subjects[0] ? String(subjects[0].id) : '',
                      newMarks: '',
                      reason: '',
                    });
                    setReviseModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-md cursor-pointer"
                >
                  <Award className="w-3.5 h-3.5" />
                  <span>Authorized Result Revision</span>
                </button>
              )}
            </div>
          </div>

          <DataTable
            data={filteredResults}
            loading={loading}
            keyExtractor={(r) => r.id}
            columns={[
              {
                key: 'rank',
                header: 'Rank',
                render: (r) => (
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {enableMeritRank && r.merit_rank ? `#${r.merit_rank}` : '—'}
                  </span>
                ),
              },
              {
                key: 'student',
                header: 'Student',
                render: (r) => (
                  <div>
                    <p className="font-medium text-slate-900">{r.student_name}</p>
                    <p className="text-xs font-mono text-slate-500">
                      {r.student_code} · Prev Roll {r.previous_roll_number || r.roll_number || '—'}
                      {r.section_name ? ` · Sec ${r.section_name}` : ''}
                    </p>
                  </div>
                ),
              },
              {
                key: 'roll_number',
                header: 'Roll Number',
                render: (r) => {
                  const key = `${r.examination_id}:${r.student_user_id}`;
                  const currentVal =
                    inlineRollDrafts[key] !== undefined
                      ? inlineRollDrafts[key]
                      : r.generated_roll_number !== undefined && r.generated_roll_number !== ''
                        ? r.generated_roll_number
                        : r.roll_number || '';
                  if (canAdminExam && r.status === 'published') {
                    return (
                      <input
                        type="text"
                        value={currentVal}
                        onChange={(e) =>
                          setInlineRollDrafts((prev) => ({
                            ...prev,
                            [key]: e.target.value,
                          }))
                        }
                        placeholder="Roll"
                        aria-label={`Roll number for ${r.student_name}`}
                        className="w-20 px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                    );
                  }
                  return (
                    <span className="font-mono text-xs text-slate-700 tabular-nums">
                      {currentVal || '—'}
                    </span>
                  );
                },
              },
              {
                key: 'exam',
                header: 'Examination',
                render: (r) => (
                  <div>
                    <p className="text-sm text-slate-800">{r.examination_name}</p>
                    <p className="text-xs text-slate-500">
                      {r.class_name} · {r.session_name} · {(r.delivery_mode || 'offline').toUpperCase()}
                    </p>
                  </div>
                ),
              },
              {
                key: 'score',
                header: 'Total / %',
                align: 'right',
                render: (r) => (
                  <span className="font-mono tabular-nums text-slate-900">
                    {r.total_obtained}/{r.total_full} ({r.percentage}%)
                  </span>
                ),
              },
              {
                key: 'gpa',
                header: 'GPA / Grade',
                align: 'right',
                render: (r) => (
                  <div>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      {Number(r.gpa).toFixed(2)} ({r.grade})
                    </span>
                    {Number(r.optional_bonus_gpa || 0) > 0 && (
                      <span className="block text-[10px] font-mono text-indigo-700">
                        Base {Number(r.base_gpa ?? r.gpa).toFixed(2)} + Opt {Number(r.optional_bonus_gpa).toFixed(2)}
                      </span>
                    )}
                  </div>
                ),
              },
              {
                key: 'status',
                header: 'Outcome / Stage',
                render: (r) => (
                  <div className="flex flex-col gap-0.5">
                    <StatusText status={r.pass_fail} />
                    <span className="text-[11px] text-slate-400 capitalize">{r.status}</span>
                  </div>
                ),
              },
              {
                key: 'actions',
                header: 'Report Card',
                align: 'right',
                render: (r) => (
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setBulkPdfModalOpen(false);
                        setReportCardTarget(r);
                      }}
                      className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded whitespace-nowrap cursor-pointer"
                    >
                      Report Card
                    </button>
                    <button
                      type="button"
                      title="Download Marksheet PDF"
                      onClick={() =>
                        downloadStudentMarksheetPdf({
                          organization,
                          student: {
                            full_name: r.student_name,
                            student_code: r.student_code,
                            admission_number: r.admission_number,
                            roll_number: r.roll_number,
                          },
                          result: r,
                          enableMeritRank,
                        })
                      }
                      className="p-1.5 text-slate-600 hover:text-slate-900 border border-slate-200 rounded cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ),
              },
            ]}
          />

          {/* Revision Audit Trail */}
          {canAdminExam && revisions.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
                <h2 className="text-sm font-semibold text-slate-900">Recent Authorized Result Revisions</h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-600 bg-slate-50/30">
                      <th className="px-4 py-2">Date</th>
                      <th className="px-4 py-2">Student</th>
                      <th className="px-4 py-2">Examination &amp; Subject</th>
                      <th className="px-4 py-2 text-right">Marks Change</th>
                      <th className="px-4 py-2">Reason</th>
                      <th className="px-4 py-2">Revised By</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {revisions.slice(0, 15).map((rev) => (
                      <tr key={rev.id}>
                        <td className="px-4 py-2 font-mono text-slate-500">{rev.created_at?.slice(0, 10)}</td>
                        <td className="px-4 py-2 font-medium text-slate-900">{rev.student_name}</td>
                        <td className="px-4 py-2 text-slate-700">
                          {rev.examination_name} · {rev.subject_name}
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums">
                          {rev.previous_marks} → <span className="font-semibold text-blue-700">{rev.new_marks}</span>
                        </td>
                        <td className="px-4 py-2 text-slate-600">{rev.reason}</td>
                        <td className="px-4 py-2 text-slate-600">{rev.revised_by_name}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Weighted Final Session Calculation */}
          <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Weighted Final Session Result</h2>
                <p className="text-xs text-slate-500">
                  Combine Half-Yearly, Final, and Test exam weightages into a consolidated session GPA.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={weightedSessionId ?? ''}
                  onChange={(e) => setWeightedSessionId(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="">Session</option>
                  {sessions.map((s) => (
                    <option key={s.id} value={String(s.id)}>{s.name}</option>
                  ))}
                </select>
                <select
                  value={weightedClassId ?? ''}
                  onChange={(e) => setWeightedClassId(e.target.value)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                >
                  <option value="">Class</option>
                  {classes.map((c) => (
                    <option key={c.id} value={String(c.id)}>{c.name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={async () => {
                    if (!weightedSessionId || !weightedClassId) return;
                    try {
                      const data = await apiFetch<{ weightedResults: typeof weightedResults }>(
                        `/api/org/results/weighted?sessionId=${weightedSessionId}&classId=${weightedClassId}`
                      );
                      setWeightedResults(data.weightedResults);
                    } catch (err) {
                      addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
                    }
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                >
                  Compute Weighted Summary
                </button>
              </div>
            </div>

            {weightedResults.length > 0 && (
              <div className="overflow-x-auto border border-slate-200 rounded-md">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                      <th className="px-3 py-2">Student</th>
                      <th className="px-3 py-2 text-right">Weighted %</th>
                      <th className="px-3 py-2 text-right">Final GPA</th>
                      <th className="px-3 py-2 text-right">Grade</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {weightedResults.map((w) => (
                      <tr key={w.student_user_id}>
                        <td className="px-3 py-2 font-medium text-slate-900">
                          {w.student_name} ({w.student_code})
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{w.final_percentage}%</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">{w.final_gpa.toFixed(2)}</td>
                        <td className="px-3 py-2 text-right font-mono font-semibold">{w.final_grade}</td>
                        <td className="px-3 py-2"><StatusText status={w.pass_fail} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* VIEW 4: CLASS & SECTION TABULATION SHEET */}
      {view === 'tabulation' && (
        <ExamTabulationView
          sessions={sessions}
          classes={classes}
          sections={sections}
          exams={exams}
        />
      )}

      {/* VIEW 5: EXAM-RESULT BASED STUDENT PROMOTION */}
      {view === 'promotions' && canAdminExam && (
        <ExamPromotionView
          sessions={sessions}
          classes={classes}
          sections={sections}
          exams={exams}
          organization={organization}
          onRefreshParent={loadBase}
        />
      )}

      {/* Create / Edit Examination Modal */}
      <Modal
        open={examModalOpen}
        onClose={() => setExamModalOpen(false)}
        title={editingExamId ? 'Edit Examination Configuration' : 'Create Examination'}
        maxWidth="lg"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            try {
              const payload = {
                sessionId: Number(examForm.sessionId),
                classId: Number(examForm.classId),
                sectionId: examForm.sectionId ? Number(examForm.sectionId) : null,
                name: examForm.name,
                category: examForm.category,
                deliveryMode: examForm.deliveryMode,
                onlineDurationMinutes: Number(examForm.onlineDurationMinutes || 45),
                onlineInstructions: examForm.onlineInstructions,
                isOnlinePublished: examForm.isOnlinePublished,
                startDate: examForm.startDate,
                endDate: examForm.endDate,
                resultPublishDate: examForm.resultPublishDate,
                weightage: Number(examForm.weightage || 100),
                status: examForm.status,
              };
              if (editingExamId) {
                await apiFetch(`/api/org/examinations/${editingExamId}`, {
                  method: 'PATCH',
                  body: JSON.stringify(payload),
                });
                addToast('success', 'Examination updated');
              } else {
                await apiFetch('/api/org/examinations', {
                  method: 'POST',
                  body: JSON.stringify(payload),
                });
                addToast('success', 'Examination created');
              }
              setExamModalOpen(false);
              await loadBase();
            } catch (err) {
              addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-4"
        >
          {editingExamId && exams.find((e) => e.id === editingExamId)?.approval_status === 'published' && (
            <div className="bg-blue-50 border border-blue-200 rounded-md px-3 py-2 text-xs text-blue-900">
              This examination is already completed/published. Updating these details preserves all recorded marks, results, and student promotion history.
            </div>
          )}
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Academic Session</label>
              <select
                required
                disabled={Boolean(editingExamId)}
                value={examForm.sessionId ?? ''}
                onChange={(e) => setExamForm({ ...examForm, sessionId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-100"
              >
                {sessions.map((s) => (
                  <option key={s.id} value={String(s.id)}>{s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Class</label>
              <select
                required
                disabled={Boolean(editingExamId)}
                value={examForm.classId ?? ''}
                onChange={(e) => setExamForm({ ...examForm, classId: e.target.value, sectionId: '' })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-100"
              >
                {classes.map((c) => (
                  <option key={c.id} value={String(c.id)}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Section (Optional)</label>
              <select
                value={examForm.sectionId}
                onChange={(e) => setExamForm({ ...examForm, sectionId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">All Sections</option>
                {examModalSections.map((sec) => (
                  <option key={sec.id} value={String(sec.id)}>{sec.name}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Examination Name</label>
              <input
                type="text"
                required
                value={examForm.name}
                onChange={(e) => setExamForm({ ...examForm, name: e.target.value })}
                placeholder="Half-Yearly Examination 2026"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
              <select
                value={examForm.category || 'half_yearly'}
                onChange={(e) => setExamForm({ ...examForm, category: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="class_test">Class Test</option>
                <option value="monthly">Monthly Exam</option>
                <option value="half_yearly">Half-Yearly Exam</option>
                <option value="final">Annual / Final Exam</option>
                <option value="pre_test">Pre-Test / Test Exam</option>
              </select>
            </div>
          </div>

          <div className="grid sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Examination Mode</label>
              <select
                value={examForm.deliveryMode}
                onChange={(e) =>
                  setExamForm({ ...examForm, deliveryMode: e.target.value as 'offline' | 'online' | 'hybrid' })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="offline">Manual / Paper-Based</option>
                <option value="online">Online Examination</option>
                <option value="hybrid">Hybrid (Online + Manual)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Start Date</label>
              <input
                type="date"
                value={examForm.startDate}
                onChange={(e) => setExamForm({ ...examForm, startDate: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">End Date</label>
              <input
                type="date"
                value={examForm.endDate}
                onChange={(e) => setExamForm({ ...examForm, endDate: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Weightage %</label>
              <input
                type="number"
                required
                min={1}
                max={100}
                value={examForm.weightage}
                onChange={(e) => setExamForm({ ...examForm, weightage: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md tabular-nums"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Result Publish Date (Optional)</label>
              <input
                type="date"
                value={examForm.resultPublishDate}
                onChange={(e) => setExamForm({ ...examForm, resultPublishDate: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            {editingExamId && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Record Status</label>
                <select
                  value={examForm.status}
                  onChange={(e) => setExamForm({ ...examForm, status: e.target.value as 'active' | 'disabled' })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="active">Active</option>
                  <option value="disabled">Disabled</option>
                </select>
              </div>
            )}
          </div>

          {(examForm.deliveryMode === 'online' || examForm.deliveryMode === 'hybrid') && (
            <div className="bg-indigo-50/50 border border-indigo-200 rounded-lg p-3.5 space-y-3">
              <div className="grid sm:grid-cols-2 gap-3 items-center">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Online Duration (Minutes)</label>
                  <input
                    type="number"
                    min={5}
                    max={300}
                    value={examForm.onlineDurationMinutes}
                    onChange={(e) => setExamForm({ ...examForm, onlineDurationMinutes: e.target.value })}
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md bg-white tabular-nums"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs font-medium text-slate-800 pt-4 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={examForm.isOnlinePublished}
                    onChange={(e) => setExamForm({ ...examForm, isOnlinePublished: e.target.checked })}
                    className="w-4 h-4 rounded"
                  />
                  <span>Publish Online Exam Portal for Students</span>
                </label>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Instructions for Students</label>
                <input
                  type="text"
                  placeholder="Read every question carefully before submitting..."
                  value={examForm.onlineInstructions}
                  onChange={(e) => setExamForm({ ...examForm, onlineInstructions: e.target.value })}
                  className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
                />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setExamModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
            >
              {editingExamId ? 'Save Changes' : 'Create Exam'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Configure Exam Subject Modal (Standard 100 Full Marks per Subject) */}
      <Modal
        open={Boolean(examSubjTarget)}
        onClose={() => setExamSubjTarget(null)}
        title={`Configure Subject: ${examSubjTarget?.name || ''}`}
        maxWidth="sm"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!examSubjTarget) return;
            const theoryVal = Number(examSubjForm.theoryFullMarks || 0);
            const pracVal = Number(examSubjForm.practicalFullMarks || 0);
            if (examSubjForm.hasPractical && theoryVal + pracVal !== 100) {
              addToast('error', 'Full Marks must equal 100', 'Theory Full Marks + Practical Full Marks must equal 100.');
              return;
            }
            setSaving(true);
            try {
              await apiFetch(`/api/org/examinations/${examSubjTarget.id}/subjects`, {
                method: 'POST',
                body: JSON.stringify({
                  subjectId: Number(examSubjForm.subjectId),
                  fullMarks: 100,
                  passMarks: Number(examSubjForm.passMarks),
                  hasPractical: examSubjForm.hasPractical,
                  theoryFullMarks: examSubjForm.hasPractical ? theoryVal : 100,
                  practicalFullMarks: examSubjForm.hasPractical ? pracVal : 0,
                  isOptional: examSubjForm.isOptional,
                  examDate: examSubjForm.examDate,
                }),
              });
              addToast('success', 'Subject added to exam');
              setExamSubjTarget(null);
              await loadBase();
            } catch (err) {
              addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-4"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Subject</label>
            <select
              required
              value={examSubjForm.subjectId ?? ''}
              onChange={(e) => {
                const chosen = subjects.find((s) => String(s.id) === e.target.value);
                setExamSubjForm({
                  ...examSubjForm,
                  subjectId: e.target.value,
                  isOptional: String(chosen?.subject_type || '').toLowerCase() === 'optional',
                });
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              {subjects.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {s.name} ({s.code}){String(s.subject_type || '').toLowerCase() === 'optional' ? ' — Optional' : ''}
                </option>
              ))}
            </select>
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={examSubjForm.isOptional}
              onChange={(e) => setExamSubjForm({ ...examSubjForm, isOptional: e.target.checked })}
              className="w-4 h-4 rounded"
            />
            <span>4th (Optional) Subject — bonus points above GP 2.00, failure does not fail overall exam</span>
          </label>

          <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={examSubjForm.hasPractical}
              onChange={(e) => setExamSubjForm({ ...examSubjForm, hasPractical: e.target.checked })}
              className="w-4 h-4 rounded"
            />
            <span>Split Marks into Theory + Practical / Additional (Total = 100)</span>
          </label>

          {examSubjForm.hasPractical ? (
            <div className="space-y-2">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Theory Full</label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={99}
                    value={examSubjForm.theoryFullMarks}
                    onChange={(e) => {
                      const th = Number(e.target.value || 0);
                      setExamSubjForm({
                        ...examSubjForm,
                        theoryFullMarks: e.target.value,
                        practicalFullMarks: Number.isFinite(th) && th >= 0 && th <= 100 ? String(100 - th) : examSubjForm.practicalFullMarks,
                      });
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Practical Full</label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={99}
                    value={examSubjForm.practicalFullMarks}
                    onChange={(e) => {
                      const pr = Number(e.target.value || 0);
                      setExamSubjForm({
                        ...examSubjForm,
                        practicalFullMarks: e.target.value,
                        theoryFullMarks: Number.isFinite(pr) && pr >= 0 && pr <= 100 ? String(100 - pr) : examSubjForm.theoryFullMarks,
                      });
                    }}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Pass Marks</label>
                  <input
                    type="number"
                    required
                    min={0}
                    max={100}
                    value={examSubjForm.passMarks}
                    onChange={(e) => setExamSubjForm({ ...examSubjForm, passMarks: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
              </div>
              {Number(examSubjForm.theoryFullMarks || 0) + Number(examSubjForm.practicalFullMarks || 0) !== 100 && (
                <p className="text-xs text-rose-600">Theory + Practical marks must equal 100.</p>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Marks (Fixed)</label>
                <input
                  type="number"
                  readOnly
                  value="100"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-slate-100 text-slate-700 font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Pass Marks</label>
                <input
                  type="number"
                  required
                  min={0}
                  max={100}
                  value={examSubjForm.passMarks}
                  onChange={(e) => setExamSubjForm({ ...examSubjForm, passMarks: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md tabular-nums"
                />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setExamSubjTarget(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md cursor-pointer">
              Save Subject
            </button>
          </div>
        </form>
      </Modal>

      {/* Promotion Eligibility Rules Modal */}
      <Modal
        open={rulesModalOpen}
        onClose={() => setRulesModalOpen(false)}
        title="Exam Promotion Eligibility Rules"
        description="Configure institution-wide automatic eligibility checks used during exam-based student promotion."
        maxWidth="sm"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            try {
              await apiFetch('/api/org/settings', {
                method: 'PATCH',
                body: JSON.stringify({ promotionRules: rulesDraft }),
              });
              addToast('success', 'Promotion rules saved');
              setRulesModalOpen(false);
              await loadBase();
            } catch (err) {
              addToast('error', 'Failed to save rules', err instanceof ApiError ? err.message : undefined);
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Minimum GPA (5.0)</label>
              <input
                type="number"
                step="0.1"
                min={0}
                max={5}
                value={rulesDraft.minGpa}
                onChange={(e) => setRulesDraft({ ...rulesDraft, minGpa: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Minimum Percentage %</label>
              <input
                type="number"
                step="1"
                min={0}
                max={100}
                value={rulesDraft.minPercentage}
                onChange={(e) => setRulesDraft({ ...rulesDraft, minPercentage: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md tabular-nums"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={rulesDraft.allowWithFailedSubjects}
              onChange={(e) => setRulesDraft({ ...rulesDraft, allowWithFailedSubjects: e.target.checked })}
              className="w-4 h-4 rounded"
            />
            <span>Allow conditional promotion with failed subjects</span>
          </label>

          {rulesDraft.allowWithFailedSubjects && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Maximum Allowed Failed Subjects</label>
              <input
                type="number"
                min={0}
                max={10}
                value={rulesDraft.maxFailedSubjects}
                onChange={(e) => setRulesDraft({ ...rulesDraft, maxFailedSubjects: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md tabular-nums"
              />
            </div>
          )}

          <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={rulesDraft.requirePublishedExam}
              onChange={(e) => setRulesDraft({ ...rulesDraft, requirePublishedExam: e.target.checked })}
              className="w-4 h-4 rounded"
            />
            <span>Require examination results to be published before promotion</span>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setRulesModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md cursor-pointer">
              Save Rules
            </button>
          </div>
        </form>
      </Modal>

      {/* Online Question Bank & Subjective Grading Modal */}
      <OnlineExamManagerModal
        exam={onlineExamTarget}
        onClose={() => setOnlineExamTarget(null)}
        onUpdated={loadBase}
      />

      {/* Individual Student Report Card Modal */}
      <Modal
        open={Boolean(reportCardTarget)}
        onClose={() => setReportCardTarget(null)}
        title="Student Report Card / Academic Marksheet"
        maxWidth="lg"
      >
        {reportCardTarget && (
          <div className="space-y-4">
            <div className="flex justify-end gap-2 no-print">
              <button
                type="button"
                onClick={() =>
                  printReportContent({
                    onFallbackPdf: () =>
                      downloadStudentMarksheetPdf({
                        organization,
                        student: {
                          full_name: reportCardTarget.student_name,
                          student_code: reportCardTarget.student_code,
                          admission_number: reportCardTarget.admission_number,
                          roll_number: reportCardTarget.roll_number,
                        },
                        result: reportCardTarget,
                        enableMeritRank,
                      }),
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print Report Card</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadStudentMarksheetPdf({
                    organization,
                    student: {
                      full_name: reportCardTarget.student_name,
                      student_code: reportCardTarget.student_code,
                      admission_number: reportCardTarget.admission_number,
                      roll_number: reportCardTarget.roll_number,
                    },
                    result: reportCardTarget,
                    enableMeritRank,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download PDF</span>
              </button>
            </div>

            <div id="print-report-root" className="border border-slate-200 rounded-lg p-5 space-y-4 bg-white">
              <div className="flex items-start justify-between gap-4 pb-3 border-b border-slate-200">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">{organization?.name || 'Academic Institution'}</h2>
                  <p className="text-xs text-slate-500">{organization?.address || organization?.email}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-bold uppercase tracking-wide text-blue-700">Official Marksheet</p>
                  <p className="text-sm font-semibold text-slate-900">{reportCardTarget.examination_name}</p>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-md p-3">
                <div>
                  <span className="text-slate-500">Student Name: </span>
                  <span className="font-semibold text-slate-900">{reportCardTarget.student_name}</span>
                </div>
                <div>
                  <span className="text-slate-500">Student ID: </span>
                  <span className="font-mono font-semibold text-slate-900">{reportCardTarget.student_code}</span>
                </div>
                <div>
                  <span className="text-slate-500">Roll No: </span>
                  <span className="font-mono font-semibold text-slate-900">{reportCardTarget.roll_number || '—'}</span>
                </div>
                <div>
                  <span className="text-slate-500">Session: </span>
                  <span className="font-medium text-slate-900">{reportCardTarget.session_name}</span>
                </div>
                <div>
                  <span className="text-slate-500">Class / Section: </span>
                  <span className="font-medium text-slate-900">
                    {reportCardTarget.class_name}
                    {reportCardTarget.section_name ? ` (${reportCardTarget.section_name})` : ''}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Status: </span>
                  <StatusText status={reportCardTarget.pass_fail} />
                </div>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-md">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <th className="px-3 py-2">Subject</th>
                      <th className="px-3 py-2 text-right">Full</th>
                      <th className="px-3 py-2 text-right">Pass</th>
                      <th className="px-3 py-2 text-right">Obtained</th>
                      <th className="px-3 py-2 text-center">Grade</th>
                      <th className="px-3 py-2 text-right">GPA</th>
                      <th className="px-3 py-2 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(reportCardTarget.subject_marks || []).map((sm) => {
                      const isOpt =
                        Boolean(sm.is_optional) || String(sm.subject_type || '').toLowerCase() === 'optional';
                      return (
                        <tr key={sm.subject_id}>
                          <td className="px-3 py-2 font-medium text-slate-900">
                            {sm.subject_name}{' '}
                            <span className="font-mono text-slate-400">({sm.subject_code})</span>
                            {isOpt && (
                              <span className="ml-1.5 text-[10px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded">
                                4th / Optional
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{sm.full_marks}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{sm.pass_marks}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                            {sm.obtained_marks}
                            {Boolean(sm.has_practical) && (
                              <span className="block text-[10px] text-slate-400 font-normal">
                                Th {sm.theory_marks ?? 0} + Pr {sm.practical_marks ?? 0}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-center font-mono font-semibold">{sm.subject_grade || '—'}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">
                            {sm.subject_gpa !== undefined ? Number(sm.subject_gpa).toFixed(2) : '—'}
                          </td>
                          <td className="px-3 py-2 text-center">
                            <StatusText status={sm.subject_pass_fail || 'Pass'} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <p className="text-slate-500">Total Marks</p>
                  <p className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                    {reportCardTarget.total_obtained} / {reportCardTarget.total_full}
                  </p>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <p className="text-slate-500">Percentage</p>
                  <p className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                    {Number(reportCardTarget.percentage).toFixed(2)}%
                  </p>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <p className="text-slate-500">GPA (5.0)</p>
                  <p className="font-mono font-bold text-blue-700 tabular-nums mt-0.5">
                    {Number(reportCardTarget.gpa).toFixed(2)}
                  </p>
                  {Number(reportCardTarget.optional_bonus_gpa || 0) > 0 && (
                    <p className="text-[10px] font-mono text-indigo-700 mt-0.5">
                      Base {Number(reportCardTarget.base_gpa ?? reportCardTarget.gpa).toFixed(2)} + Opt {Number(reportCardTarget.optional_bonus_gpa).toFixed(2)}
                    </p>
                  )}
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <p className="text-slate-500">Grade</p>
                  <p className="font-mono font-bold text-slate-900 mt-0.5">{reportCardTarget.grade}</p>
                </div>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                  <p className="text-slate-500">Merit Rank</p>
                  <p className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                    {enableMeritRank && reportCardTarget.merit_rank ? `#${reportCardTarget.merit_rank}` : '—'}
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Bulk All-Results Print / Multi-Page PDF Modal */}
      <Modal
        open={bulkPdfModalOpen}
        onClose={() => setBulkPdfModalOpen(false)}
        title="All Results – Print / Download PDF"
        maxWidth="2xl"
      >
        {bulkPdfModalOpen && (
          <div className="space-y-4">
            <div className="no-print flex flex-wrap items-center justify-between gap-3 p-3 bg-slate-50 border border-slate-200 rounded-md">
              <div className="text-xs text-slate-700 space-y-0.5">
                <p className="font-semibold text-slate-900">
                  {resolvedBulkMarksheetResults.length} Individual Student Marksheet
                  {resolvedBulkMarksheetResults.length === 1 ? '' : 's'} ({resolvedBulkMarksheetResults.length}{' '}
                  PDF Page{resolvedBulkMarksheetResults.length === 1 ? '' : 's'})
                </p>
                <p className="text-slate-500">
                  {[
                    sessions.find((s) => String(s.id) === resultSessionFilter)?.name || 'All Sessions',
                    classes.find((c) => String(c.id) === resultClassFilter)?.name || 'All Classes',
                    selectedResultSection?.name ? `Section ${selectedResultSection.name}` : 'All Sections',
                    exams.find((ex) => String(ex.id) === resultExamFilter)?.name || 'All Examinations',
                  ].join(' · ')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={resolvedBulkMarksheetResults.length === 0}
                  onClick={() =>
                    printReportContent({
                      onFallbackPdf: async () => {
                        const sessionPart =
                          sessions.find((s) => String(s.id) === resultSessionFilter)?.name || 'AllSessions';
                        const classPart =
                          classes.find((c) => String(c.id) === resultClassFilter)?.name || 'AllClasses';
                        const sectionPart = selectedResultSection?.name
                          ? `Sec-${selectedResultSection.name}`
                          : 'AllSections';
                        const examPart =
                          exams.find((ex) => String(ex.id) === resultExamFilter)?.name || '';
                        const filenameParts = ['All-Results', sessionPart, classPart, sectionPart, examPart].filter(
                          Boolean
                        );
                        await downloadAllStudentMarksheetsPdf({
                          organization,
                          results: resolvedBulkMarksheetResults,
                          enableMeritRank,
                          filename: filenameParts.join('-'),
                        });
                      },
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-md cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print All ({resolvedBulkMarksheetResults.length} Pages)</span>
                </button>
                <button
                  type="button"
                  disabled={generatingBulkPdf || resolvedBulkMarksheetResults.length === 0}
                  onClick={async () => {
                    setGeneratingBulkPdf(true);
                    try {
                      const sessionPart =
                        sessions.find((s) => String(s.id) === resultSessionFilter)?.name || 'AllSessions';
                      const classPart =
                        classes.find((c) => String(c.id) === resultClassFilter)?.name || 'AllClasses';
                      const sectionPart = selectedResultSection?.name
                        ? `Sec-${selectedResultSection.name}`
                        : 'AllSections';
                      const examPart =
                        exams.find((ex) => String(ex.id) === resultExamFilter)?.name || '';
                      const filenameParts = ['All-Results', sessionPart, classPart, sectionPart, examPart].filter(
                        Boolean
                      );
                      await downloadAllStudentMarksheetsPdf({
                        organization,
                        results: resolvedBulkMarksheetResults,
                        enableMeritRank,
                        filename: filenameParts.join('-'),
                      });
                    } catch {
                      addToast('error', 'Failed to generate combined marksheet PDF.');
                    } finally {
                      setGeneratingBulkPdf(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {generatingBulkPdf
                      ? 'Generating PDF...'
                      : `Download PDF (${resolvedBulkMarksheetResults.length} Pages)`}
                  </span>
                </button>
              </div>
            </div>

            {resolvedBulkMarksheetResults.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-lg">
                No student results match the selected Session, Class, and Section filters.
              </div>
            ) : (
              <div id="print-report-root" className="space-y-6 print:space-y-0">
                {resolvedBulkMarksheetResults.map((resItem, idx) => {
                  const displayRoll =
                    (resItem.generated_roll_number && String(resItem.generated_roll_number).trim()) ||
                    resItem.roll_number ||
                    '—';
                  const hasAnyPractical = (resItem.subject_marks || []).some(
                    (sm) => Boolean(sm.has_practical) || Number(sm.practical_marks || 0) > 0
                  );
                  return (
                    <div
                      key={`${resItem.id}-${resItem.examination_id}-${resItem.student_user_id}`}
                      className={`border border-slate-200 rounded-lg p-5 space-y-4 bg-white print:border-0 print:rounded-none print:p-0 ${
                        idx < resolvedBulkMarksheetResults.length - 1
                          ? 'print:break-after-page'
                          : 'print:break-after-avoid'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-4 pb-3 border-b border-slate-200">
                        <div>
                          <h2 className="text-lg font-bold text-slate-900">
                            {organization?.name || 'Academic Institution'}
                          </h2>
                          <p className="text-xs text-slate-500">
                            {organization?.address || organization?.email || ''}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-xs font-bold uppercase tracking-wide text-blue-700">
                            Official Academic Marksheet
                          </p>
                          <p className="text-sm font-semibold text-slate-900">{resItem.examination_name}</p>
                          <p className="no-print text-[11px] font-mono text-slate-400 mt-0.5">
                            Page {idx + 1} of {resolvedBulkMarksheetResults.length}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-md p-3">
                        <div>
                          <span className="text-slate-500">Student Name: </span>
                          <span className="font-semibold text-slate-900">{resItem.student_name}</span>
                        </div>
                        <div>
                          <span className="text-slate-500">Student ID: </span>
                          <span className="font-mono font-semibold text-slate-900">{resItem.student_code}</span>
                        </div>
                        <div>
                          <span className="text-slate-500">Roll No: </span>
                          <span className="font-mono font-semibold text-slate-900">{displayRoll}</span>
                        </div>
                        <div>
                          <span className="text-slate-500">Admission No: </span>
                          <span className="font-mono font-medium text-slate-900">
                            {resItem.admission_number || '—'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Session: </span>
                          <span className="font-medium text-slate-900">{resItem.session_name}</span>
                        </div>
                        <div>
                          <span className="text-slate-500">Class / Section: </span>
                          <span className="font-medium text-slate-900">
                            {resItem.class_name}
                            {resItem.section_name ? ` (${resItem.section_name})` : ''}
                          </span>
                        </div>
                      </div>

                      <div className="overflow-x-auto border border-slate-200 rounded-md">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                              <th className="px-3 py-2">Subject</th>
                              <th className="px-3 py-2 text-right">Full</th>
                              <th className="px-3 py-2 text-right">Pass</th>
                              {hasAnyPractical && <th className="px-3 py-2 text-right">Theory</th>}
                              {hasAnyPractical && <th className="px-3 py-2 text-right">Practical</th>}
                              <th className="px-3 py-2 text-right">Obtained</th>
                              <th className="px-3 py-2 text-center">Grade</th>
                              <th className="px-3 py-2 text-right">GPA</th>
                              <th className="px-3 py-2 text-center">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {(resItem.subject_marks || []).length === 0 ? (
                              <tr>
                                <td
                                  colSpan={hasAnyPractical ? 9 : 7}
                                  className="px-3 py-4 text-center text-slate-400"
                                >
                                  No subject marks recorded.
                                </td>
                              </tr>
                            ) : (
                              (resItem.subject_marks || []).map((sm) => {
                                const isOpt =
                                  Boolean(sm.is_optional) ||
                                  String(sm.subject_type || '').toLowerCase() === 'optional';
                                return (
                                  <tr key={sm.subject_id}>
                                    <td className="px-3 py-2 font-medium text-slate-900">
                                      {sm.subject_name}{' '}
                                      <span className="font-mono text-slate-400">({sm.subject_code})</span>
                                      {isOpt && (
                                        <span className="ml-1.5 text-[10px] font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded">
                                          4th / Optional
                                        </span>
                                      )}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums">{sm.full_marks}</td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums">{sm.pass_marks}</td>
                                    {hasAnyPractical && (
                                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                                        {sm.has_practical ? sm.theory_marks ?? 0 : '—'}
                                      </td>
                                    )}
                                    {hasAnyPractical && (
                                      <td className="px-3 py-2 text-right font-mono tabular-nums">
                                        {sm.has_practical ? sm.practical_marks ?? 0 : '—'}
                                      </td>
                                    )}
                                    <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">
                                      {sm.obtained_marks}
                                    </td>
                                    <td className="px-3 py-2 text-center font-mono font-semibold">
                                      {sm.subject_grade || '—'}
                                    </td>
                                    <td className="px-3 py-2 text-right font-mono tabular-nums">
                                      {sm.subject_gpa !== undefined ? Number(sm.subject_gpa).toFixed(2) : '—'}
                                    </td>
                                    <td className="px-3 py-2 text-center">
                                      <StatusText
                                        status={
                                          sm.subject_pass_fail ||
                                          (Number(sm.obtained_marks) >= Number(sm.pass_marks) ? 'Pass' : 'Fail')
                                        }
                                      />
                                    </td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 text-xs">
                        <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                          <p className="text-slate-500">Total Marks</p>
                          <p className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                            {resItem.total_obtained} / {resItem.total_full}
                          </p>
                        </div>
                        <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                          <p className="text-slate-500">Percentage</p>
                          <p className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                            {Number(resItem.percentage || 0).toFixed(2)}%
                          </p>
                        </div>
                        <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                          <p className="text-slate-500">GPA (5.0)</p>
                          <p className="font-mono font-bold text-blue-700 tabular-nums mt-0.5">
                            {Number(resItem.gpa || 0).toFixed(2)}
                          </p>
                          {Number(resItem.optional_bonus_gpa || 0) > 0 && (
                            <p className="text-[10px] font-mono text-indigo-700 mt-0.5">
                              Base {Number(resItem.base_gpa ?? resItem.gpa).toFixed(2)} + Opt {Number(resItem.optional_bonus_gpa).toFixed(2)}
                            </p>
                          )}
                        </div>
                        <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                          <p className="text-slate-500">Final Grade</p>
                          <p className="font-mono font-bold text-slate-900 mt-0.5">{resItem.grade}</p>
                        </div>
                        <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                          <p className="text-slate-500">Status</p>
                          <div className="mt-0.5">
                            <StatusText status={resItem.pass_fail} />
                          </div>
                        </div>
                        <div className="p-2.5 bg-slate-50 border border-slate-200 rounded">
                          <p className="text-slate-500">Merit Rank</p>
                          <p className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                            {enableMeritRank && resItem.merit_rank ? `#${resItem.merit_rank}` : '—'}
                          </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-6 pt-8 text-center text-[11px] text-slate-500">
                        <div className="border-t border-slate-300 pt-1.5">Class Teacher</div>
                        <div className="border-t border-slate-300 pt-1.5">Exam Controller</div>
                        <div className="border-t border-slate-300 pt-1.5">Principal / Head of Institution</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Post-Publication Result Revision Modal */}
      <Modal
        open={reviseModalOpen}
        onClose={() => setReviseModalOpen(false)}
        title="Authorized Result Revision"
        maxWidth="sm"
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            try {
              const res = await apiFetch<{ message: string }>('/api/org/results/revise', {
                method: 'POST',
                body: JSON.stringify({
                  examinationId: Number(reviseForm.examinationId),
                  studentUserId: Number(reviseForm.studentUserId),
                  subjectId: Number(reviseForm.subjectId),
                  newMarks: Number(reviseForm.newMarks),
                  reason: reviseForm.reason,
                }),
              });
              addToast('success', 'Result revised', res.message);
              setReviseModalOpen(false);
              await loadBase();
            } catch (err) {
              addToast('error', 'Revision failed', err instanceof ApiError ? err.message : undefined);
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-4"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Examination</label>
            <select
              required
              value={reviseForm.examinationId ?? ''}
              onChange={(e) => setReviseForm({ ...reviseForm, examinationId: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              {exams.map((ex) => (
                <option key={ex.id} value={String(ex.id)}>
                  {ex.name} ({ex.class_name})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Student</label>
            <select
              required
              value={reviseForm.studentUserId ?? ''}
              onChange={(e) => setReviseForm({ ...reviseForm, studentUserId: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              {results
                .filter((r) => !reviseForm.examinationId || String(r.examination_id) === reviseForm.examinationId)
                .map((r) => (
                  <option key={r.id} value={String(r.student_user_id)}>
                    {r.student_name} ({r.student_code})
                  </option>
                ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Subject</label>
              <select
                required
                value={reviseForm.subjectId ?? ''}
                onChange={(e) => setReviseForm({ ...reviseForm, subjectId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={String(s.id)}>{s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Corrected Marks</label>
              <input
                type="number"
                required
                min="0"
                step="0.5"
                value={reviseForm.newMarks}
                onChange={(e) => setReviseForm({ ...reviseForm, newMarks: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Audit Reason (Required)</label>
            <input
              type="text"
              required
              minLength={4}
              value={reviseForm.reason}
              onChange={(e) => setReviseForm({ ...reviseForm, reason: e.target.value })}
              placeholder="e.g., Recheck committee marks correction"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setReviseModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Save &amp; Log Revision</span>
            </button>
          </div>
        </form>
      </Modal>

      {/* Bulk CSV Marks Import Modal */}
      <BulkImportModal
        open={bulkMarksOpen}
        onClose={() => setBulkMarksOpen(false)}
        title="Bulk Import Subject Marks"
        description={`Upload CSV marks for the selected examination & subject (Max ${marksSubjectMeta.full_marks}). Match students by student_code or email.`}
        endpoint="/api/org/bulk/import-marks"
        templateFilename={`marks-template-${marksExamId}-${marksSubjectId}.csv`}
        templateHeaders={
          marksSubjectMeta.has_practical
            ? ['student_code', 'full_name', 'roll_number', 'theory_marks', 'practical_marks', 'remarks']
            : ['student_code', 'full_name', 'roll_number', 'obtained_marks', 'remarks']
        }
        sampleRow={
          marksSubjectMeta.has_practical
            ? [
                marksSheet[0]?.student_code || 'STU-2026-0001',
                marksSheet[0]?.full_name || 'Sample Student',
                marksSheet[0]?.roll_number || '1',
                String(Math.min(marksSubjectMeta.theory_full_marks, 60)),
                String(Math.min(marksSubjectMeta.practical_full_marks, 25)),
                'Good performance',
              ]
            : [
                marksSheet[0]?.student_code || 'STU-2026-0001',
                marksSheet[0]?.full_name || 'Sample Student',
                marksSheet[0]?.roll_number || '1',
                String(Math.min(marksSubjectMeta.full_marks, 85)),
                'Good performance',
              ]
        }
        extraPayload={{
          examinationId: Number(marksExamId),
          subjectId: Number(marksSubjectId),
          action: bulkMarksAction,
        }}
        extraContent={
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-700">Save Stage:</span>
            {(['draft', 'submitted'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setBulkMarksAction(st)}
                className={`px-3 py-1 text-xs font-medium rounded border capitalize cursor-pointer ${
                  bulkMarksAction === st
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'bg-white text-slate-700 border-slate-300'
                }`}
              >
                {st === 'draft' ? 'Save as Draft' : 'Submit for Review'}
              </button>
            ))}
          </div>
        }
        onSuccess={async () => {
          await loadMarksSheet();
          await loadBase();
        }}
      />

      {/* Post-Publication Generated Roll Numbers Modal */}
      <Modal
        open={rollModalOpen}
        onClose={() => {
          if (!rollModalSaving) setRollModalOpen(false);
        }}
        title={
          rollModalExam
            ? `Generated Roll Numbers — ${rollModalExam.name}`
            : 'Generated Roll Numbers by Rank'
        }
        maxWidth="2xl"
      >
        {rollModalLoading ? (
          <div className="py-10 text-center text-xs text-slate-500">
            Loading merit ranking and generated roll numbers...
          </div>
        ) : (
          <form onSubmit={handleSaveModalRolls} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-md p-3">
              <div className="text-xs text-slate-700">
                <p className="font-semibold text-slate-900">
                  {rollModalExam?.class_name || ''} {rollModalExam?.session_name ? `· ${rollModalExam.session_name}` : ''}
                </p>
                <p className="text-slate-500 mt-0.5">
                  Roll numbers are automatically generated by merit rank for students who passed. Type in any box to manually adjust.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs text-slate-600 flex items-center gap-1.5">
                  <span>Start Roll:</span>
                  <input
                    type="number"
                    min="1"
                    value={rollStartNumber}
                    onChange={(e) => setRollStartNumber(e.target.value)}
                    className="w-16 px-2 py-1 text-xs font-mono border border-slate-300 rounded bg-white"
                  />
                </label>
                <button
                  type="button"
                  onClick={handleAutoGenerateModalRolls}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Auto-Generate from Rank</span>
                </button>
              </div>
            </div>

            <div className="border border-slate-200 rounded-md overflow-x-auto max-h-[55vh] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 z-10">
                  <tr>
                    <th className="px-3 py-2">Rank</th>
                    <th className="px-3 py-2">Student</th>
                    <th className="px-3 py-2 text-right">Marks / %</th>
                    <th className="px-3 py-2 text-right">GPA / Grade</th>
                    <th className="px-3 py-2 text-center">Result</th>
                    <th className="px-3 py-2">Prev Roll</th>
                    <th className="px-3 py-2">New Roll (Editable)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rollModalRows.map((row, idx) => (
                    <tr key={row.student_user_id} className={row.pass_fail !== 'Pass' ? 'bg-slate-50/60' : undefined}>
                      <td className="px-3 py-2 font-mono font-semibold text-slate-900 tabular-nums">
                        {row.merit_rank ? `#${row.merit_rank}` : '—'}
                      </td>
                      <td className="px-3 py-2">
                        <p className="font-medium text-slate-900">{row.student_name}</p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {row.student_code}
                          {row.section_name ? ` · Sec ${row.section_name}` : ''}
                        </p>
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800">
                        {row.total_obtained}/{row.total_full} ({Number(row.percentage).toFixed(1)}%)
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                        {Number(row.gpa).toFixed(2)} ({row.grade})
                      </td>
                      <td className="px-3 py-2 text-center">
                        <StatusText status={row.pass_fail} />
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-500 tabular-nums">
                        {row.previous_roll_number || '—'}
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="text"
                          value={row.generated_roll_number}
                          onChange={(e) => {
                            const val = e.target.value;
                            setRollModalRows((prev) => {
                              const next = [...prev];
                              next[idx] = { ...next[idx], generated_roll_number: val };
                              return next;
                            });
                          }}
                          placeholder={row.pass_fail === 'Pass' ? 'Enter roll' : 'Optional'}
                          aria-label={`Generated roll number for ${row.student_name}`}
                          className="w-24 px-2.5 py-1 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={applyRollsToProfiles}
                  onChange={(e) => setApplyRollsToProfiles(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300"
                />
                <span>Also update student profile &amp; current class enrollment roll numbers</span>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={rollModalSaving}
                  onClick={() => setRollModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={rollModalSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{rollModalSaving ? 'Saving...' : 'Save Roll Numbers'}</span>
                </button>
              </div>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteExamTarget)}
        onClose={() => {
          if (!deletingExam) setDeleteExamTarget(null);
        }}
        onConfirm={handleDeleteExam}
        loading={deletingExam}
        destructive
        confirmLabel="Delete Examination"
        title="Delete Examination?"
        message={
          deleteExamTarget
            ? `Are you sure you want to delete "${deleteExamTarget.name}" (${deleteExamTarget.class_name || ''} · ${deleteExamTarget.session_name || ''})? This will remove the exam's subject configuration, marks, and result rows while safely preserving student enrollments and historical promotion snapshots.`
            : ''
        }
      />
    </div>
  );
}
