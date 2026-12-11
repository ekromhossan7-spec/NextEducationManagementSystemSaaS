'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Briefcase,
  Calendar,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Link2,
  Lock,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { BulkImportModal, CsvExportButton } from '../ui/BulkCsvTools';
import { DataTable, type ColumnDef } from '../ui/DataTable';
import { ConfirmDialog, Modal } from '../ui/Modal';
import { StatusText } from '../ui/StatusText';
import { EmployeeServiceBook } from './EmployeeServiceBook';
import { StudentProfileModal, type StudentProfileData } from './StudentProfileModal';
import { useAuth } from '../../context/AuthContext';
import { useUiConfig } from '../../context/ThemeUiContext';
import { ApiError, apiFetch } from '../../lib/api';
import type { CsvColumnDef } from '../../lib/csv';
import { downloadCredentialsSlipPdf } from '../../lib/pdf';
import { printReportContent } from '../../lib/print';
import type {
  AcademicSessionRecord,
  ClassRecord,
  ClassSubjectRecord,
  PlatformUserRecord,
  RoleName,
  SectionRecord,
  SubjectRecord,
} from '../../types/index';

export type AcademicSection =
  | 'sessions'
  | 'classes'
  | 'sections'
  | 'subjects'
  | 'teacher-assignments'
  | 'user-management'
  | 'add-teacher-staff'
  | 'student-admission'
  | 'student-info'
  | 'admission-management'
  | 'guardians'
  | 'users';

interface AcademicManagementProps {
  section: AcademicSection;
}

const SUBJECT_TYPE_LABELS: Record<string, string> = {
  compulsory: 'Compulsory',
  elective: 'Elective',
  optional: 'Optional',
  practical: 'Practical',
  religious: 'Religious',
};

const STAFF_ROLES: RoleName[] = ['teacher', 'accountant', 'academic_admin', 'org_admin', 'org_owner', 'others'];
const STAFF_CREDENTIAL_ROLES: RoleName[] = ['teacher', 'accountant', 'academic_admin', 'org_admin', 'others'];

function formatBDT(amount: number | string | null | undefined): string {
  return `৳${Number(amount ?? 0).toLocaleString('en-BD', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

interface GeneratedAccountCredentials {
  loginUserId: string;
  temporaryPassword: string;
  employeeCode?: string;
  studentCode?: string;
  admissionNumber?: string;
  role?: string;
  roleDisplay?: string;
  email?: string;
  fullName: string;
  organizationName?: string;
  className?: string;
}

function createReadablePassword(length = 10): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const all = `${upper}${lower}${digits}`;
  const randomIdx = (max: number) => {
    const buf = new Uint32Array(1);
    window.crypto.getRandomValues(buf);
    return buf[0] % max;
  };
  const chars = [upper[randomIdx(upper.length)], lower[randomIdx(lower.length)], digits[randomIdx(digits.length)]];
  while (chars.length < Math.max(8, length)) {
    chars.push(all[randomIdx(all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomIdx(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export function AcademicManagement({ section }: AcademicManagementProps) {
  const { user, addToast } = useAuth();
  const { t, logoUrl } = useUiConfig();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [sessions, setSessions] = useState<AcademicSessionRecord[]>([]);
  const [classes, setClasses] = useState<ClassRecord[]>([]);
  const [sections, setSections] = useState<SectionRecord[]>([]);
  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);
  const [classSubjects, setClassSubjects] = useState<ClassSubjectRecord[]>([]);
  const [users, setUsers] = useState<PlatformUserRecord[]>([]);
  const [guardians, setGuardians] = useState<
    Array<{
      id: number;
      full_name: string;
      email: string;
      status: string;
      linked_children: Array<{
        link_id: number;
        student_user_id: number;
        student_name: string;
        student_code: string;
        class_name: string;
        relationship: string;
        can_view_results: number;
        can_view_payments: number;
      }>;
    }>
  >([]);

  // Section filters
  const [sectionSearch, setSectionSearch] = useState('');
  const [sectionClassFilter, setSectionClassFilter] = useState('all');

  // Subject filters
  const [subjectSearch, setSubjectSearch] = useState('');
  const [subjectClassFilter, setSubjectClassFilter] = useState('all');
  const [subjectStatusFilter, setSubjectStatusFilter] = useState('all');

  // Teacher Assignment filters
  const [assignSearch, setAssignSearch] = useState('');
  const [assignClassFilter, setAssignClassFilter] = useState('all');

  // User & Student filters
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('all');
  const [userStatusFilter, setUserStatusFilter] = useState('all');
  const [userClassFilter, setUserClassFilter] = useState('all');
  const [userSectionFilter, setUserSectionFilter] = useState('all');

  // Session modal & delete
  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<AcademicSessionRecord | null>(null);
  const [deleteSessionTarget, setDeleteSessionTarget] = useState<AcademicSessionRecord | null>(null);
  const [sessionDeleteError, setSessionDeleteError] = useState<{ message: string; canArchive: boolean } | null>(null);
  const [sessionForm, setSessionForm] = useState({ name: '', startDate: '', endDate: '', status: 'planned' });

  // Class modal
  const [classModalOpen, setClassModalOpen] = useState(false);
  const [editingClass, setEditingClass] = useState<ClassRecord | null>(null);
  const [classSubjectSearch, setClassSubjectSearch] = useState('');
  const [classForm, setClassForm] = useState({
    name: '',
    code: '',
    gradeLevel: '',
    classOrder: '1',
    capacity: '60',
    teacherId: '',
    schedule: '',
    room: '',
    status: 'active' as 'active' | 'inactive',
    subjectIds: [] as number[],
  });

  // Section modal & delete
  const [sectionModalOpen, setSectionModalOpen] = useState(false);
  const [editingSection, setEditingSection] = useState<SectionRecord | null>(null);
  const [sectionForm, setSectionForm] = useState({ classId: '', name: '', capacity: '40' });
  const [deleteSectionTarget, setDeleteSectionTarget] = useState<SectionRecord | null>(null);

  // Subject modal, details & delete
  const [subjectModalOpen, setSubjectModalOpen] = useState(false);
  const [editingSubject, setEditingSubject] = useState<SubjectRecord | null>(null);
  const [subjectForm, setSubjectForm] = useState({
    name: '',
    code: '',
    subjectType: 'compulsory',
    classId: '',
    defaultFullMarks: '100',
    defaultPassMarks: '33',
    status: 'active' as 'active' | 'inactive',
  });
  const [viewSubjectTarget, setViewSubjectTarget] = useState<SubjectRecord | null>(null);
  const [deleteSubjectTarget, setDeleteSubjectTarget] = useState<SubjectRecord | null>(null);

  // Teacher Assignment modal & delete
  const [assignSubjModalOpen, setAssignSubjModalOpen] = useState(false);
  const [editingAssign, setEditingAssign] = useState<ClassSubjectRecord | null>(null);
  const [assignSubjectSearch, setAssignSubjectSearch] = useState('');
  const [assignSubjForm, setAssignSubjForm] = useState({
    sessionId: '',
    classId: '',
    sectionId: '',
    subjectIds: [] as string[],
    teacherId: '',
    fullMarks: '100',
    passMarks: '33',
    weightage: '100',
  });
  const [deleteAssignTarget, setDeleteAssignTarget] = useState<ClassSubjectRecord | null>(null);

  // User & Student Admission modal + User details
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<PlatformUserRecord | null>(null);
  const [lockRoleToStudent, setLockRoleToStudent] = useState(false);
  const [viewUserTarget, setViewUserTarget] = useState<PlatformUserRecord | null>(null);
  const [serviceBookUser, setServiceBookUser] = useState<PlatformUserRecord | null>(null);
  const [loginUserIdPreview, setLoginUserIdPreview] = useState('');
  const [showCreatePassword, setShowCreatePassword] = useState(true);
  const [generatedCredentials, setGeneratedCredentials] = useState<GeneratedAccountCredentials | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);
  const [userForm, setUserForm] = useState({
    fullName: '',
    email: '',
    password: '',
    role: 'student' as RoleName,
    status: 'active' as 'active' | 'inactive',
    classId: '',
    sectionId: '',
    studentCode: '',
    admissionNumber: '',
    rollNumber: '',
    dateOfBirth: '',
    gender: 'Male',
    bloodGroup: '',
    birthRegNo: '',
    fatherName: '',
    fatherMobile: '',
    motherName: '',
    motherMobile: '',
    guardianName: '',
    guardianPhone: '',
    guardianEmail: '',
    guardianRelation: 'Father',
    presentAddress: '',
    permanentAddress: '',
    emergencyContact: '',
    previousInstitution: '',
    employeeCode: '',
    designation: 'Assistant Teacher',
    department: '',
    qualification: '',
    mobile: '',
    address: '',
    basicSalary: '',
    joiningDate: new Date().toISOString().slice(0, 10),
    employmentStatus: 'active',
    salaryEffectiveDate: new Date().toISOString().slice(0, 10),
    salaryChangeReason: '',
  });

  // Student 360 Profile modal
  const [student360, setStudent360] = useState<StudentProfileData | null>(null);

  // Guardian link modal
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [linkForm, setLinkForm] = useState({
    guardianUserId: '',
    studentUserId: '',
    relationship: 'Father',
    canViewResults: true,
    canViewPayments: true,
  });

  const [resetPwTarget, setResetPwTarget] = useState<PlatformUserRecord | null>(null);
  const [resetPwVal, setResetPwVal] = useState('');
  const [deleteUserTarget, setDeleteUserTarget] = useState<PlatformUserRecord | null>(null);

  // Bulk CSV modals
  const [bulkClassesOpen, setBulkClassesOpen] = useState(false);
  const [bulkSubjectsOpen, setBulkSubjectsOpen] = useState(false);
  const [bulkUsersOpen, setBulkUsersOpen] = useState(false);
  const [bulkUserKind, setBulkUserKind] = useState<'student' | 'teacher' | 'staff'>('student');
  const [bulkLockKind, setBulkLockKind] = useState(false);

  const canManageAcademic = ['org_owner', 'org_admin', 'academic_admin'].includes(user?.primaryRole || '');
  const isOwnerOrAdmin = ['org_owner', 'org_admin'].includes(user?.primaryRole || '');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [sessRes, clsRes, subjRes, usrRes, gRes] = await Promise.all([
        apiFetch<{ sessions: AcademicSessionRecord[] }>('/api/org/sessions'),
        apiFetch<{ classes: ClassRecord[]; sections: SectionRecord[] }>('/api/org/classes'),
        apiFetch<{ subjects: SubjectRecord[]; assignments: ClassSubjectRecord[] }>('/api/org/subjects'),
        apiFetch<{ users: PlatformUserRecord[] }>('/api/org/users'),
        apiFetch<{ guardians: typeof guardians }>('/api/org/guardians'),
      ]);
      setSessions(sessRes.sessions);
      setClasses(clsRes.classes);
      setSections(clsRes.sections);
      setSubjects(subjRes.subjects);
      setClassSubjects(subjRes.assignments);
      setUsers(usrRes.users);
      setGuardians(gRes.guardians);
    } catch (err) {
      addToast('error', 'Load failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Reset per-section transient filters when switching menus
  useEffect(() => {
    setUserSearch('');
    setUserRoleFilter('all');
    setUserStatusFilter('all');
    setUserClassFilter('all');
    setUserSectionFilter('all');
  }, [section]);

  const teachers = useMemo(
    () => users.filter((u) => u.role === 'teacher' && u.status === 'active'),
    [users]
  );
  const students = useMemo(() => users.filter((u) => u.role === 'student'), [users]);
  const staffAndTeachers = useMemo(
    () => users.filter((u) => STAFF_ROLES.includes(u.role)),
    [users]
  );

  // -------------------------------------------------------------------------
  // Handlers: Sessions, Classes, Sections
  // -------------------------------------------------------------------------
  const handleSaveSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sessionForm.startDate && sessionForm.endDate && sessionForm.startDate > sessionForm.endDate) {
      addToast('error', 'Invalid dates', 'Start date must be before or equal to end date.');
      return;
    }
    setSaving(true);
    try {
      if (editingSession) {
        await apiFetch(`/api/org/sessions/${editingSession.id}`, {
          method: 'PATCH',
          body: JSON.stringify(sessionForm),
        });
        addToast('success', 'Session updated', `Academic session "${sessionForm.name}" updated successfully.`);
      } else {
        await apiFetch('/api/org/sessions', {
          method: 'POST',
          body: JSON.stringify(sessionForm),
        });
        addToast('success', 'Session created', `${sessionForm.name} added.`);
      }
      setSessionModalOpen(false);
      setEditingSession(null);
      await loadData();
    } catch (err) {
      addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSession = async (session: AcademicSessionRecord) => {
    setSaving(true);
    setSessionDeleteError(null);
    try {
      await apiFetch(`/api/org/sessions/${session.id}`, { method: 'DELETE' });
      addToast('success', 'Session deleted', `Academic session "${session.name}" has been deleted.`);
      setDeleteSessionTarget(null);
      await loadData();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setSessionDeleteError({
          message: err.message,
          canArchive: true,
        });
      } else {
        addToast('error', 'Delete failed', err instanceof ApiError ? err.message : 'Failed to delete academic session.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleArchiveSession = async (session: AcademicSessionRecord) => {
    setSaving(true);
    try {
      await apiFetch(`/api/org/sessions/${session.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'closed' }),
      });
      addToast('success', 'Session archived', `Academic session "${session.name}" has been closed/archived.`);
      setDeleteSessionTarget(null);
      setSessionDeleteError(null);
      await loadData();
    } catch (err) {
      addToast('error', 'Archive failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleActivateSession = async (id: number) => {
    try {
      await apiFetch(`/api/org/sessions/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'active' }),
      });
      addToast('success', 'Active session updated');
      await loadData();
    } catch (err) {
      addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
    }
  };

  const handleSaveClass = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        name: classForm.name,
        code: classForm.code,
        gradeLevel: classForm.gradeLevel,
        classOrder: Number(classForm.classOrder),
        capacity: Number(classForm.capacity),
        teacherId: classForm.teacherId ? Number(classForm.teacherId) : null,
        schedule: classForm.schedule,
        room: classForm.room,
        status: classForm.status,
        subjectIds: classForm.subjectIds,
      };
      if (editingClass) {
        await apiFetch(`/api/org/classes/${editingClass.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
        addToast('success', 'Class updated');
      } else {
        await apiFetch('/api/org/classes', { method: 'POST', body: JSON.stringify(payload) });
        addToast('success', 'Class created');
      }
      setClassModalOpen(false);
      await loadData();
    } catch (err) {
      addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleClassStatus = async (c: ClassRecord) => {
    const nextStatus = (c.status || 'active') === 'active' ? 'inactive' : 'active';
    try {
      await apiFetch(`/api/org/classes/${c.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      addToast('success', 'Class status updated', `${c.name} is now ${nextStatus}.`);
      await loadData();
    } catch (err) {
      addToast('error', 'Update failed', err instanceof ApiError ? err.message : undefined);
    }
  };

  const handleSaveSection = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        classId: Number(sectionForm.classId),
        name: sectionForm.name,
        capacity: Number(sectionForm.capacity),
      };
      if (editingSection) {
        await apiFetch(`/api/org/sections/${editingSection.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        addToast('success', 'Section updated');
      } else {
        await apiFetch('/api/org/sections', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        addToast('success', 'Section created');
      }
      setSectionModalOpen(false);
      await loadData();
    } catch (err) {
      addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  // -------------------------------------------------------------------------
  // Handlers: Subjects & Teacher Assignments
  // -------------------------------------------------------------------------
  const openCreateSubjectModal = () => {
    setEditingSubject(null);
    setSubjectForm({
      name: '',
      code: '',
      subjectType: 'compulsory',
      classId: '',
      defaultFullMarks: '100',
      defaultPassMarks: '33',
      status: 'active',
    });
    setSubjectModalOpen(true);
  };

  const openEditSubjectModal = (sub: SubjectRecord) => {
    setEditingSubject(sub);
    setSubjectForm({
      name: sub.name || '',
      code: sub.code || '',
      subjectType: sub.subject_type || 'compulsory',
      classId: sub.class_id ? String(sub.class_id) : '',
      defaultFullMarks: String(sub.default_full_marks ?? 100),
      defaultPassMarks: String(sub.default_pass_marks ?? 33),
      status: sub.status === 'inactive' ? 'inactive' : 'active',
    });
    setSubjectModalOpen(true);
  };

  const handleSaveSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        name: subjectForm.name.trim(),
        code: subjectForm.code.trim().toUpperCase(),
        subjectType: subjectForm.subjectType,
        classId: subjectForm.classId ? Number(subjectForm.classId) : null,
        defaultFullMarks: 100,
        defaultPassMarks: Number(subjectForm.defaultPassMarks),
        status: subjectForm.status,
      };
      if (editingSubject) {
        await apiFetch(`/api/org/subjects/${editingSubject.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        addToast('success', 'Subject updated', `${payload.name} saved.`);
      } else {
        await apiFetch('/api/org/subjects', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        addToast('success', 'Subject created', `${payload.name} added.`);
      }
      setSubjectModalOpen(false);
      await loadData();
    } catch (err) {
      addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const openCreateAssignModal = () => {
    setEditingAssign(null);
    setAssignSubjectSearch('');
    const activeSess = sessions.find((s) => s.status === 'active') || sessions[0];
    setAssignSubjForm({
      sessionId: activeSess ? String(activeSess.id) : '',
      classId: classes[0] ? String(classes[0].id) : '',
      sectionId: '',
      subjectIds: [],
      teacherId: teachers[0] ? String(teachers[0].id) : '',
      fullMarks: '100',
      passMarks: '33',
      weightage: '100',
    });
    setAssignSubjModalOpen(true);
  };

  const openEditAssignModal = (cs: ClassSubjectRecord) => {
    setEditingAssign(cs);
    setAssignSubjectSearch('');
    setAssignSubjForm({
      sessionId: cs.session_id ? String(cs.session_id) : '',
      classId: String(cs.class_id),
      sectionId: cs.section_id ? String(cs.section_id) : '',
      subjectIds: [String(cs.subject_id)],
      teacherId: cs.teacher_id ? String(cs.teacher_id) : '',
      fullMarks: String(cs.full_marks ?? 100),
      passMarks: String(cs.pass_marks ?? 33),
      weightage: String(cs.weightage ?? 100),
    });
    setAssignSubjModalOpen(true);
  };

  const handleSaveClassSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    const selectedSubjectIds = Array.from(new Set(assignSubjForm.subjectIds.filter(Boolean)));
    if (selectedSubjectIds.length === 0) {
      addToast('error', 'Select at least one subject', 'Choose one or more subjects to assign to the teacher.');
      return;
    }

    setSaving(true);
    try {
      const basePayload = {
        sessionId: assignSubjForm.sessionId ? Number(assignSubjForm.sessionId) : null,
        classId: Number(assignSubjForm.classId),
        sectionId: assignSubjForm.sectionId ? Number(assignSubjForm.sectionId) : null,
        teacherId: assignSubjForm.teacherId ? Number(assignSubjForm.teacherId) : null,
        fullMarks: 100,
        passMarks: Number(assignSubjForm.passMarks),
        weightage: Number(assignSubjForm.weightage),
      };

      if (editingAssign) {
        const originalSubjId = String(editingAssign.subject_id);
        const primarySubjectId = selectedSubjectIds.includes(originalSubjId)
          ? originalSubjId
          : selectedSubjectIds[0];
        const additionalSubjectIds = selectedSubjectIds.filter((sid) => sid !== primarySubjectId);

        await apiFetch(`/api/org/class-subjects/${editingAssign.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            ...basePayload,
            subjectId: Number(primarySubjectId),
          }),
        });

        for (const sid of additionalSubjectIds) {
          await apiFetch('/api/org/class-subjects', {
            method: 'POST',
            body: JSON.stringify({
              ...basePayload,
              subjectId: Number(sid),
            }),
          });
        }

        addToast(
          'success',
          selectedSubjectIds.length === 1
            ? 'Teacher assignment updated'
            : `Updated & linked ${selectedSubjectIds.length} subjects to teacher`
        );
      } else {
        for (const sid of selectedSubjectIds) {
          await apiFetch('/api/org/class-subjects', {
            method: 'POST',
            body: JSON.stringify({
              ...basePayload,
              subjectId: Number(sid),
            }),
          });
        }
        addToast(
          'success',
          selectedSubjectIds.length === 1
            ? 'Subject & teacher assigned'
            : `${selectedSubjectIds.length} subjects assigned to teacher`
        );
      }
      setAssignSubjModalOpen(false);
      await loadData();
    } catch (err) {
      addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  // -------------------------------------------------------------------------
  // Handlers: Users, Staff, Students & Guardians
  // -------------------------------------------------------------------------
  const loadNextCredentialPreview = useCallback(
    async (role: RoleName) => {
      try {
        if (STAFF_CREDENTIAL_ROLES.includes(role)) {
          const res = await apiFetch<{
            loginUserId: string;
            temporaryPassword: string;
            employeeCode: string;
          }>('/api/org/staff/next-credentials');
          setLoginUserIdPreview(res.loginUserId || '');
          setUserForm((prev) => ({
            ...prev,
            password: prev.password || res.temporaryPassword || createReadablePassword(10),
            employeeCode: role === 'teacher' && !prev.employeeCode ? res.employeeCode || '' : prev.employeeCode,
          }));
        } else if (role === 'student') {
          const res = await apiFetch<{
            loginUserId: string;
            temporaryPassword: string;
            studentCode: string;
            admissionNumber: string;
          }>('/api/org/students/next-codes');
          setLoginUserIdPreview(res.loginUserId || '');
          setUserForm((prev) => ({
            ...prev,
            password: prev.password || res.temporaryPassword || createReadablePassword(10),
            studentCode: prev.studentCode || res.studentCode || '',
            admissionNumber: prev.admissionNumber || res.admissionNumber || '',
          }));
        } else {
          setLoginUserIdPreview('');
        }
      } catch {
        setLoginUserIdPreview('');
      }
    },
    []
  );

  const openCreateUserModal = (defaultRole: RoleName = 'student', options?: { lockStudent?: boolean }) => {
    setEditingUser(null);
    setLockRoleToStudent(Boolean(options?.lockStudent));
    const isAutoCred = defaultRole === 'student' || STAFF_CREDENTIAL_ROLES.includes(defaultRole);
    setLoginUserIdPreview('');
    setShowCreatePassword(isAutoCred);
    setUserForm({
      fullName: '',
      email: '',
      password: isAutoCred ? createReadablePassword(10) : '',
      role: defaultRole,
      status: 'active',
      classId: defaultRole === 'student' && classes[0] ? String(classes[0].id) : '',
      sectionId: '',
      studentCode: '',
      admissionNumber: '',
      rollNumber: '',
      dateOfBirth: '',
      gender: 'Male',
      bloodGroup: '',
      birthRegNo: '',
      fatherName: '',
      fatherMobile: '',
      motherName: '',
      motherMobile: '',
      guardianName: '',
      guardianPhone: '',
      guardianEmail: '',
      guardianRelation: 'Father',
      presentAddress: '',
      permanentAddress: '',
      emergencyContact: '',
      previousInstitution: '',
      employeeCode: '',
      designation: defaultRole === 'teacher' ? 'Assistant Teacher' : '',
      department: '',
      qualification: '',
      mobile: '',
      address: '',
      basicSalary: '',
      joiningDate: new Date().toISOString().slice(0, 10),
      employmentStatus: 'active',
      salaryEffectiveDate: new Date().toISOString().slice(0, 10),
      salaryChangeReason: '',
    });
    setUserModalOpen(true);
    if (isAutoCred) {
      loadNextCredentialPreview(defaultRole);
    }
  };

  const openEditUserModal = (u: PlatformUserRecord, options?: { lockStudent?: boolean }) => {
    setEditingUser(u);
    setLockRoleToStudent(Boolean(options?.lockStudent));
    setLoginUserIdPreview(u.login_user_id || '');
    setUserForm({
      fullName: u.full_name || '',
      email: u.email || '',
      password: '',
      role: u.role || 'student',
      status: u.status || 'active',
      classId: u.class_id ? String(u.class_id) : '',
      sectionId: u.section_id ? String(u.section_id) : '',
      studentCode: u.student_code || '',
      admissionNumber: u.admission_number || '',
      rollNumber: u.roll_number || '',
      dateOfBirth: u.date_of_birth || '',
      gender: u.gender || 'Male',
      bloodGroup: u.blood_group || '',
      birthRegNo: u.birth_reg_no || '',
      fatherName: u.father_name || '',
      fatherMobile: u.father_mobile === 'Restricted' ? '' : u.father_mobile || '',
      motherName: u.mother_name || '',
      motherMobile: u.mother_mobile === 'Restricted' ? '' : u.mother_mobile || '',
      guardianName: u.guardian_name || '',
      guardianPhone: u.guardian_phone === 'Restricted' ? '' : u.guardian_phone || '',
      guardianEmail: u.guardian_email || '',
      guardianRelation: u.guardian_relation || 'Father',
      presentAddress: u.present_address === 'Restricted' ? '' : u.present_address || '',
      permanentAddress: u.permanent_address === 'Restricted' ? '' : u.permanent_address || '',
      emergencyContact: u.emergency_contact === 'Restricted' ? '' : u.emergency_contact || '',
      previousInstitution: u.previous_institution || '',
      employeeCode: u.employee_code || '',
      designation: u.designation || (u.role === 'teacher' ? 'Assistant Teacher' : ''),
      department: u.department || '',
      qualification: u.qualification || '',
      mobile: u.mobile || u.teacher_mobile || '',
      address: u.teacher_address || '',
      basicSalary: u.basic_salary !== undefined && u.basic_salary !== null ? String(u.basic_salary) : '',
      joiningDate: u.joining_date || u.hire_date || (u.created_at ? u.created_at.slice(0, 10) : new Date().toISOString().slice(0, 10)),
      employmentStatus: u.employment_status || u.status || 'active',
      salaryEffectiveDate: new Date().toISOString().slice(0, 10),
      salaryChangeReason: '',
    });
    setUserModalOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (userForm.role === 'others' && userForm.designation.trim().length < 2) {
      addToast('error', 'Custom Designation Required', 'Enter a custom designation / position name (e.g. Clerk, Peon, Security Guard).');
      return;
    }
    setSaving(true);
    try {
      const isStaffTarget = STAFF_ROLES.includes(userForm.role);
      const payload = {
        ...userForm,
        classId: userForm.classId ? Number(userForm.classId) : null,
        sectionId: userForm.sectionId ? Number(userForm.sectionId) : null,
        ...(isStaffTarget
          ? {
              basicSalary: userForm.basicSalary !== '' ? Number(userForm.basicSalary) : 0,
              joiningDate: userForm.joiningDate,
              employmentStatus: userForm.employmentStatus,
              salaryEffectiveDate: userForm.salaryEffectiveDate,
              salaryChangeReason: userForm.salaryChangeReason,
            }
          : {}),
      };
      if (editingUser) {
        await apiFetch(`/api/org/users/${editingUser.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        addToast('success', 'Account updated', `${userForm.fullName} updated.`);
      } else {
        const res = await apiFetch<{
          user?: PlatformUserRecord;
          generatedCredentials?: GeneratedAccountCredentials;
        }>('/api/org/users', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        addToast('success', 'Account created', `${userForm.fullName} added.`);
        if (res.generatedCredentials) {
          setCopiedCreds(false);
          setGeneratedCredentials(res.generatedCredentials);
        }
      }
      setUserModalOpen(false);
      await loadData();
    } catch (err) {
      addToast('error', 'Save failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleCopyCredentials = async () => {
    if (!generatedCredentials) return;
    const isStudent = Boolean(generatedCredentials.studentCode);
    const lines = [
      `${generatedCredentials.organizationName || user?.organizationName || 'EduManage'} — ${
        isStudent ? 'Student Login Credentials' : 'Staff Login Credentials'
      }`,
      `Name: ${generatedCredentials.fullName}`,
      generatedCredentials.roleDisplay ? `Role: ${generatedCredentials.roleDisplay}` : null,
      generatedCredentials.employeeCode ? `Employee Code: ${generatedCredentials.employeeCode}` : null,
      generatedCredentials.studentCode ? `Student ID: ${generatedCredentials.studentCode}` : null,
      generatedCredentials.email ? `Email: ${generatedCredentials.email}` : null,
      `User ID: ${generatedCredentials.loginUserId}`,
      `Password: ${generatedCredentials.temporaryPassword}`,
    ].filter(Boolean);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedCreds(true);
      addToast('success', 'Credentials copied to clipboard');
    } catch {
      addToast('error', 'Clipboard unavailable', 'Please copy the User ID and Password manually.');
    }
  };

  const handleToggleUserStatus = async (u: PlatformUserRecord) => {
    const nextStatus = u.status === 'active' ? 'inactive' : 'active';
    try {
      await apiFetch(`/api/org/users/${u.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      addToast('success', 'Status updated', `${u.full_name} is now ${nextStatus}.`);
      await loadData();
    } catch (err) {
      addToast('error', 'Failed to update status', err instanceof ApiError ? err.message : undefined);
    }
  };

  const openStudent360Profile = async (studentId: number) => {
    try {
      const data = await apiFetch<StudentProfileData>(`/api/org/students/${studentId}/full-profile`);
      setStudent360(data);
    } catch (err) {
      addToast('error', 'Failed to load Student 360 profile', err instanceof ApiError ? err.message : undefined);
    }
  };

  const handleLinkGuardian = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/org/guardian-links', {
        method: 'POST',
        body: JSON.stringify({
          guardianUserId: Number(linkForm.guardianUserId),
          studentUserId: Number(linkForm.studentUserId),
          relationship: linkForm.relationship,
          canViewResults: linkForm.canViewResults,
          canViewPayments: linkForm.canViewPayments,
        }),
      });
      addToast('success', 'Child linked to guardian');
      setLinkModalOpen(false);
      await loadData();
    } catch (err) {
      addToast('error', 'Linking failed', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  // -------------------------------------------------------------------------
  // Filtered Collections
  // -------------------------------------------------------------------------
  const filteredSections = useMemo(() => {
    const q = sectionSearch.trim().toLowerCase();
    return sections.filter((s) => {
      const matchClass = sectionClassFilter === 'all' || String(s.class_id) === sectionClassFilter;
      const matchQ =
        !q ||
        s.name.toLowerCase().includes(q) ||
        (s.class_name || '').toLowerCase().includes(q) ||
        (s.class_code || '').toLowerCase().includes(q);
      return matchClass && matchQ;
    });
  }, [sections, sectionSearch, sectionClassFilter]);

  const filteredSubjects = useMemo(() => {
    const q = subjectSearch.trim().toLowerCase();
    return subjects.filter((sub) => {
      const matchClass =
        subjectClassFilter === 'all' ||
        (subjectClassFilter === 'global' ? !sub.class_id : String(sub.class_id || '') === subjectClassFilter);
      const matchStatus = subjectStatusFilter === 'all' || (sub.status || 'active') === subjectStatusFilter;
      const matchQ =
        !q ||
        sub.name.toLowerCase().includes(q) ||
        sub.code.toLowerCase().includes(q) ||
        (sub.class_name || '').toLowerCase().includes(q);
      return matchClass && matchStatus && matchQ;
    });
  }, [subjects, subjectSearch, subjectClassFilter, subjectStatusFilter]);

  const filteredClassSubjects = useMemo(() => {
    const q = assignSearch.trim().toLowerCase();
    return classSubjects.filter((cs) => {
      const matchClass = assignClassFilter === 'all' || String(cs.class_id) === assignClassFilter;
      const matchQ =
        !q ||
        (cs.class_name || '').toLowerCase().includes(q) ||
        (cs.subject_name || '').toLowerCase().includes(q) ||
        (cs.subject_code || '').toLowerCase().includes(q) ||
        (cs.teacher_name || '').toLowerCase().includes(q) ||
        (cs.section_name || '').toLowerCase().includes(q);
      return matchClass && matchQ;
    });
  }, [classSubjects, assignSearch, assignClassFilter]);

  const filteredAllUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      const matchQ =
        !q ||
        u.full_name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.mobile || u.teacher_mobile || '').toLowerCase().includes(q) ||
        (u.student_code || '').toLowerCase().includes(q) ||
        (u.employee_code || '').toLowerCase().includes(q);
      const matchRole = userRoleFilter === 'all' || u.role === userRoleFilter;
      const matchStatus = userStatusFilter === 'all' || u.status === userStatusFilter;
      return matchQ && matchRole && matchStatus;
    });
  }, [users, userSearch, userRoleFilter, userStatusFilter]);

  const filteredStaffAndTeachers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return staffAndTeachers.filter((u) => {
      const matchQ =
        !q ||
        u.full_name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.employee_code || '').toLowerCase().includes(q) ||
        (u.designation || '').toLowerCase().includes(q) ||
        (u.department || '').toLowerCase().includes(q);
      const matchRole = userRoleFilter === 'all' || u.role === userRoleFilter;
      const matchStatus = userStatusFilter === 'all' || u.status === userStatusFilter;
      return matchQ && matchRole && matchStatus;
    });
  }, [staffAndTeachers, userSearch, userRoleFilter, userStatusFilter]);

  const filteredStudents = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return students.filter((u) => {
      const matchQ =
        !q ||
        u.full_name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.student_code || '').toLowerCase().includes(q) ||
        (u.admission_number || '').toLowerCase().includes(q) ||
        (u.roll_number || '').toLowerCase().includes(q);
      const matchClass = userClassFilter === 'all' || String(u.class_id || '') === userClassFilter;
      const matchSection = userSectionFilter === 'all' || String(u.section_id || '') === userSectionFilter;
      const matchStatus = userStatusFilter === 'all' || u.status === userStatusFilter;
      return matchQ && matchClass && matchSection && matchStatus;
    });
  }, [students, userSearch, userClassFilter, userSectionFilter, userStatusFilter]);

  const canModifyTargetRole = (targetRole: RoleName) => {
    if (isOwnerOrAdmin) return true;
    return ['student', 'teacher', 'guardian', 'others'].includes(targetRole);
  };

  // -------------------------------------------------------------------------
  // Column Definitions
  // -------------------------------------------------------------------------
  const userManagementColumns: ColumnDef<PlatformUserRecord>[] = [
    {
      key: 'name',
      header: 'User Name',
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900">{r.full_name}</p>
          <p className="text-xs text-slate-500 font-mono">
            {r.student_code || r.employee_code || r.login_user_id || `USR-${r.id}`}
          </p>
        </div>
      ),
    },
    {
      key: 'email',
      header: 'Email / Login ID',
      render: (r) => (
        <div className="text-xs text-slate-700">
          {r.email ? <p>{r.email}</p> : <p className="text-slate-400">No email linked</p>}
          {r.login_user_id && <p className="font-mono text-[11px] text-blue-700">User ID: {r.login_user_id}</p>}
        </div>
      ),
    },
    {
      key: 'mobile',
      header: 'Mobile Number',
      render: (r) => {
        const mob = r.mobile || r.teacher_mobile || (r.guardian_phone && r.guardian_phone !== 'Restricted' ? r.guardian_phone : '') || '';
        return <span className="font-mono text-xs tabular-nums text-slate-700">{mob || '—'}</span>;
      },
    },
    {
      key: 'role',
      header: 'Assigned Role',
      render: (r) => <span className="text-xs font-medium text-slate-800">{r.role_display}</span>,
    },
    {
      key: 'status',
      header: 'Account Status',
      render: (r) => <StatusText status={r.status} />,
    },
    {
      key: 'created',
      header: 'Created Date',
      render: (r) => (
        <span className="font-mono text-xs tabular-nums text-slate-500">
          {r.created_at ? r.created_at.slice(0, 10) : '—'}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center justify-end gap-1">
          <button
            type="button"
            onClick={() => setViewUserTarget(r)}
            title="View user details"
            className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded transition-colors cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
          </button>
          {STAFF_ROLES.includes(r.role) && (
            <button
              type="button"
              onClick={() => setServiceBookUser(r)}
              title="Open Employee Service Book"
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded whitespace-nowrap cursor-pointer"
            >
              <Briefcase className="w-3.5 h-3.5" />
              <span>Service Book</span>
            </button>
          )}
          {canManageAcademic && canModifyTargetRole(r.role) && (
            <>
              <button
                type="button"
                onClick={() => openEditUserModal(r)}
                className="px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded whitespace-nowrap cursor-pointer"
              >
                Edit
              </button>
              {r.id !== user?.id && (
                <button
                  type="button"
                  onClick={() => handleToggleUserStatus(r)}
                  className="px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded whitespace-nowrap cursor-pointer"
                >
                  {r.status === 'active' ? 'Deactivate' : 'Activate'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setResetPwTarget(r);
                  setResetPwVal('');
                }}
                title="Reset password"
                className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
              </button>
              {r.id !== user?.id && (
                <button
                  type="button"
                  onClick={() => setDeleteUserTarget(r)}
                  title="Delete user"
                  className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </>
          )}
        </div>
      ),
    },
  ];

  const staffColumns: ColumnDef<PlatformUserRecord>[] = [
    {
      key: 'name',
      header: 'Staff / Teacher',
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900">{r.full_name}</p>
          <p className="text-xs text-slate-500">
            {r.employee_code ? <span className="font-mono text-slate-700">{r.employee_code} · </span> : null}
            {r.login_user_id ? <span className="font-mono text-blue-700">ID: {r.login_user_id}{r.email ? ' · ' : ''}</span> : null}
            {r.email}
          </p>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      render: (r) => <span className="text-xs font-medium text-slate-800">{r.role_display}</span>,
    },
    {
      key: 'designation',
      header: 'Designation & Dept',
      render: (r) => (
        <div>
          <p className="text-sm text-slate-800">{r.designation || (r.role === 'teacher' ? 'Teacher' : r.role_display)}</p>
          <p className="text-xs text-slate-500">{r.department || r.qualification || (r.joining_date ? `Joined ${r.joining_date}` : '—')}</p>
        </div>
      ),
    },
    {
      key: 'basic_salary',
      header: 'Monthly Salary (BDT)',
      align: 'right',
      render: (r) => (
        <div className="text-right">
          <p className="font-mono text-xs font-semibold tabular-nums text-slate-900">
            {r.basic_salary !== undefined && r.basic_salary !== null ? formatBDT(r.basic_salary) : '—'}
          </p>
          {r.joining_date && (
            <p className="text-[11px] font-mono text-slate-500">{r.joining_date}</p>
          )}
        </div>
      ),
    },
    {
      key: 'mobile',
      header: 'Mobile',
      render: (r) => (
        <span className="font-mono text-xs tabular-nums text-slate-700">
          {r.mobile || r.teacher_mobile || '—'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusText status={r.employment_status || r.status} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center justify-end gap-1">
          <button
            type="button"
            onClick={() => setViewUserTarget(r)}
            title="View details"
            className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setServiceBookUser(r)}
            title="Open Employee Service Book"
            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded whitespace-nowrap cursor-pointer"
          >
            <Briefcase className="w-3.5 h-3.5" />
            <span>Service Book</span>
          </button>
          {canManageAcademic && canModifyTargetRole(r.role) && (
            <>
              <button
                type="button"
                onClick={() => openEditUserModal(r)}
                className="px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={() => {
                  setResetPwTarget(r);
                  setResetPwVal('');
                }}
                title="Reset password"
                className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
              </button>
              {r.id !== user?.id && (
                <button
                  type="button"
                  onClick={() => setDeleteUserTarget(r)}
                  title="Remove account"
                  className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </>
          )}
        </div>
      ),
    },
  ];

  const studentColumns: ColumnDef<PlatformUserRecord>[] = [
    {
      key: 'name',
      header: 'Student & ID',
      render: (r) => (
        <div>
          <p className="font-medium text-slate-900">{r.full_name}</p>
          <p className="text-xs text-slate-500">
            <span className="font-mono text-slate-700">{r.student_code || `STU-${r.id}`}</span> · {r.email}
          </p>
        </div>
      ),
    },
    {
      key: 'class',
      header: 'Class / Section / Roll',
      render: (r) => (
        <div>
          <p className="text-sm text-slate-800">
            {r.class_name || 'Unassigned'}
            {r.section_name ? ` (${r.section_name})` : ''}
          </p>
          <p className="text-xs font-mono text-slate-500">Roll: {r.roll_number || '—'}</p>
        </div>
      ),
    },
    {
      key: 'family',
      header: 'Guardian & Contact',
      render: (r) => (
        <div>
          <p className="text-xs text-slate-800">{r.guardian_name || r.father_name || '—'}</p>
          <p className="text-xs font-mono tabular-nums text-slate-500">
            {r.guardian_phone && r.guardian_phone !== 'Restricted' ? r.guardian_phone : r.mobile || '—'}
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (r) => <StatusText status={r.status} />,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => openStudent360Profile(r.id)}
            title="Student 360 Profile"
            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition-colors cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>360°</span>
          </button>
          {canManageAcademic && (
            <>
              <button
                type="button"
                onClick={() => openEditUserModal(r, { lockStudent: true })}
                className="px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={() => {
                  setResetPwTarget(r);
                  setResetPwVal('');
                }}
                title="Reset password"
                className="p-1.5 text-slate-500 hover:text-amber-700 hover:bg-amber-50 rounded cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setDeleteUserTarget(r)}
                title="Remove student"
                className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      ),
    },
  ];

  // -------------------------------------------------------------------------
  // Section Render Switch
  // -------------------------------------------------------------------------
  const renderSectionBody = () => {
    if (section === 'sessions') {
      return (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">{t('academic.sessionsTitle')}</h1>
              <p className="text-sm text-slate-500 mt-1">
                Manage academic years while keeping historical student enrollments and exam records preserved.
              </p>
            </div>
            {canManageAcademic && (
              <button
                type="button"
                onClick={() => {
                  setEditingSession(null);
                  setSessionForm({ name: `${new Date().getFullYear() + 1}`, startDate: '', endDate: '', status: 'planned' });
                  setSessionModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap self-start cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Session</span>
              </button>
            )}
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {sessions.map((s) => (
              <div key={s.id} className="bg-white border border-slate-200 rounded-lg p-5 space-y-3 shadow-xs hover:shadow-sm transition-shadow">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-blue-700 shrink-0" />
                    <h3 className="text-base font-semibold text-slate-900">{s.name}</h3>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <StatusText status={s.status} />
                    {canManageAcademic && (
                      <div className="flex items-center gap-0.5 ml-1">
                        <button
                          type="button"
                          title="Edit Session"
                          onClick={() => {
                            setEditingSession(s);
                            setSessionForm({
                              name: s.name,
                              startDate: s.start_date || '',
                              endDate: s.end_date || '',
                              status: s.status,
                            });
                            setSessionModalOpen(true);
                          }}
                          className="p-1 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Delete Session"
                          onClick={() => {
                            setDeleteSessionTarget(s);
                            setSessionDeleteError(null);
                          }}
                          className="p-1 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                <div className="text-xs text-slate-600 space-y-1 tabular-nums">
                  <p>Period: {s.start_date} → {s.end_date}</p>
                  <p>
                    Enrollments Recorded: <span className="font-mono font-medium text-slate-900">{s.enrollment_count ?? 0}</span>
                  </p>
                </div>
                {canManageAcademic && s.status !== 'active' && (
                  <button
                    type="button"
                    onClick={() => handleActivateSession(s.id)}
                    className="w-full py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors cursor-pointer"
                  >
                    Set as Active Session
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      );
    }

    if (section === 'classes') {
      return (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">Class Management</h1>
              <p className="text-sm text-slate-500 mt-1">
                Configure academic classes, progression order, capacities, assigned class teachers, and active status.
              </p>
            </div>
            {canManageAcademic && (
              <div className="flex flex-wrap items-center gap-2">
                <CsvExportButton
                  label={t('academic.exportCsvButton')}
                  filename="classes-export.csv"
                  columns={[
                    { header: 'name', accessor: (c) => c.name },
                    { header: 'code', accessor: (c) => c.code },
                    { header: 'grade_level', accessor: (c) => c.grade_level || '' },
                    { header: 'class_order', accessor: (c) => c.class_order ?? 1 },
                    { header: 'capacity', accessor: (c) => c.capacity ?? 60 },
                    { header: 'schedule', accessor: (c) => c.schedule || '' },
                    { header: 'room', accessor: (c) => c.room || '' },
                    { header: 'teacher_name', accessor: (c) => c.teacher_name || '' },
                    { header: 'student_count', accessor: (c) => c.student_count ?? 0 },
                    { header: 'status', accessor: (c) => c.status || 'active' },
                  ] as CsvColumnDef<ClassRecord>[]}
                  rows={classes}
                />
                <button
                  type="button"
                  onClick={() => setBulkClassesOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{t('academic.importCsvButton')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingClass(null);
                    setClassForm({
                      name: '',
                      code: '',
                      gradeLevel: '',
                      classOrder: String(classes.length + 1),
                      capacity: '60',
                      teacherId: '',
                      schedule: '',
                      room: '',
                      status: 'active',
                      subjectIds: [],
                    });
                    setClassModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create Class</span>
                </button>
              </div>
            )}
          </div>

          <DataTable
            data={classes}
            loading={loading}
            keyExtractor={(c) => c.id}
            columns={[
              {
                key: 'order',
                header: 'Order',
                render: (c) => <span className="font-mono tabular-nums text-xs text-slate-500">#{c.class_order}</span>,
              },
              {
                key: 'name',
                header: 'Class',
                render: (c) => (
                  <div>
                    <p className="font-medium text-slate-900">{c.name}</p>
                    <p className="text-xs font-mono text-slate-500">{c.code} · {c.grade_level || 'Standard'}</p>
                  </div>
                ),
              },
              {
                key: 'sections',
                header: 'Sections',
                render: (c) => {
                  const classSecs = sections.filter((s) => s.class_id === c.id);
                  return classSecs.length > 0 ? (
                    <span className="text-xs text-slate-700">{classSecs.map((s) => s.name).join(', ')}</span>
                  ) : (
                    <span className="text-xs text-slate-400">None</span>
                  );
                },
              },
              {
                key: 'teacher',
                header: 'Class Teacher',
                render: (c) => <span className="text-sm text-slate-800">{c.teacher_name || 'Unassigned'}</span>,
              },
              {
                key: 'schedule',
                header: 'Schedule & Room',
                render: (c) => (
                  <div className="text-xs">
                    {c.schedule ? (
                      <p className="font-medium text-slate-800">{c.schedule}</p>
                    ) : (
                      <p className="font-medium text-amber-700">Schedule pending</p>
                    )}
                    <p className="text-slate-500 mt-0.5">{c.room ? `Room ${c.room}` : 'Room not assigned'}</p>
                  </div>
                ),
              },
              {
                key: 'students',
                header: 'Students / Cap',
                align: 'right',
                render: (c) => (
                  <span className="font-mono tabular-nums text-slate-800">
                    {c.student_count ?? 0} / {c.capacity ?? 60}
                  </span>
                ),
              },
              {
                key: 'status',
                header: 'Status',
                render: (c) => <StatusText status={c.status || 'active'} />,
              },
              {
                key: 'actions',
                header: 'Actions',
                align: 'right',
                render: (c) =>
                  canManageAcademic ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingClass(c);
                          const assignedIds = (c.subject_ids && c.subject_ids.length > 0)
                            ? c.subject_ids
                            : classSubjects.filter((a) => a.class_id === c.id).map((a) => a.subject_id);
                          setClassForm({
                            name: c.name,
                            code: c.code,
                            gradeLevel: c.grade_level || '',
                            classOrder: String(c.class_order ?? 1),
                            capacity: String(c.capacity ?? 60),
                            teacherId: c.teacher_id ? String(c.teacher_id) : '',
                            schedule: c.schedule || '',
                            room: c.room || '',
                            status: c.status === 'inactive' ? 'inactive' : 'active',
                            subjectIds: Array.from(new Set(assignedIds)),
                          });
                          setClassModalOpen(true);
                        }}
                        className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleClassStatus(c)}
                        className="px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded whitespace-nowrap cursor-pointer"
                      >
                        {(c.status || 'active') === 'active' ? 'Deactivate' : 'Activate'}
                      </button>
                    </div>
                  ) : null,
              },
            ]}
            emptyTitle="No classes created yet"
            emptyDescription="Create classes to organize sections, subjects, and student admissions."
          />
        </div>
      );
    }

    if (section === 'sections') {
      return (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">Section Management</h1>
              <p className="text-sm text-slate-500 mt-1">
                Create, edit, reassign, and manage class sections and seat capacities independently.
              </p>
            </div>
            {canManageAcademic && (
              <button
                type="button"
                onClick={() => {
                  setEditingSection(null);
                  setSectionForm({ classId: classes[0] ? String(classes[0].id) : '', name: '', capacity: '40' });
                  setSectionModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap self-start cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Create Section</span>
              </button>
            )}
          </div>

          <DataTable
            data={filteredSections}
            loading={loading}
            keyExtractor={(s) => s.id}
            searchValue={sectionSearch}
            onSearchChange={setSectionSearch}
            searchPlaceholder="Search section or class name..."
            filters={
              <select
                value={sectionClassFilter ?? 'all'}
                onChange={(e) => setSectionClassFilter(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
              >
                <option value="all">All Classes</option>
                {classes.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            }
            columns={[
              {
                key: 'name',
                header: 'Section Name',
                render: (s) => <span className="font-medium text-slate-900">{s.name}</span>,
              },
              {
                key: 'class',
                header: 'Assigned Class',
                render: (s) => (
                  <div>
                    <p className="text-sm font-medium text-slate-800">{s.class_name || `Class #${s.class_id}`}</p>
                    {s.class_code && <p className="text-xs font-mono text-slate-500">{s.class_code}</p>}
                  </div>
                ),
              },
              {
                key: 'capacity',
                header: 'Capacity',
                align: 'right',
                render: (s) => <span className="font-mono tabular-nums text-slate-800">{s.capacity}</span>,
              },
              {
                key: 'enrolled',
                header: 'Enrolled Students',
                align: 'right',
                render: (s) => <span className="font-mono tabular-nums text-slate-800">{s.student_count ?? 0}</span>,
              },
              {
                key: 'created',
                header: 'Created Date',
                render: (s) => (
                  <span className="font-mono text-xs tabular-nums text-slate-500">
                    {s.created_at ? s.created_at.slice(0, 10) : '—'}
                  </span>
                ),
              },
              {
                key: 'actions',
                header: 'Actions',
                align: 'right',
                render: (s) =>
                  canManageAcademic ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSection(s);
                          setSectionForm({
                            classId: String(s.class_id),
                            name: s.name,
                            capacity: String(s.capacity ?? 40),
                          });
                          setSectionModalOpen(true);
                        }}
                        className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteSectionTarget(s)}
                        title="Delete section"
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : null,
              },
            ]}
            emptyTitle="No sections created yet"
            emptyDescription="Create sections and assign them to classes."
          />
        </div>
      );
    }

    if (section === 'subjects') {
      return (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">Subject Management</h1>
              <p className="text-sm text-slate-500 mt-1">
                Create, view, edit, update, and organize academic subjects across classes.
              </p>
            </div>
            {canManageAcademic && (
              <div className="flex flex-wrap items-center gap-2">
                <CsvExportButton
                  label={t('academic.exportCsvButton')}
                  filename="subjects-export.csv"
                  columns={[
                    { header: 'name', accessor: (s) => s.name },
                    { header: 'code', accessor: (s) => s.code },
                    { header: 'subject_type', accessor: (s) => s.subject_type || 'compulsory' },
                    { header: 'class_name', accessor: (s) => s.class_name || 'All Classes' },
                    { header: 'status', accessor: (s) => s.status || 'active' },
                    { header: 'default_full_marks', accessor: (s) => s.default_full_marks },
                    { header: 'default_pass_marks', accessor: (s) => s.default_pass_marks },
                  ] as CsvColumnDef<SubjectRecord>[]}
                  rows={filteredSubjects}
                />
                <button
                  type="button"
                  onClick={() => setBulkSubjectsOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{t('academic.importCsvButton')}</span>
                </button>
                <button
                  type="button"
                  onClick={openCreateSubjectModal}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Create Subject</span>
                </button>
              </div>
            )}
          </div>

          <DataTable
            data={filteredSubjects}
            loading={loading}
            keyExtractor={(sub) => sub.id}
            searchValue={subjectSearch}
            onSearchChange={setSubjectSearch}
            searchPlaceholder="Search subject name, code, or class..."
            filters={
              <>
                <select
                  value={subjectClassFilter ?? 'all'}
                  onChange={(e) => setSubjectClassFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Classes</option>
                  <option value="global">Shared (All Classes)</option>
                  {classes.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  value={subjectStatusFilter ?? 'all'}
                  onChange={(e) => setSubjectStatusFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </>
            }
            columns={[
              {
                key: 'name',
                header: 'Subject Name',
                render: (sub) => (
                  <div>
                    <p className="font-medium text-slate-900">{sub.name}</p>
                    <p className="text-xs text-slate-500 font-mono tabular-nums">
                      Full {sub.default_full_marks} / Pass {sub.default_pass_marks}
                    </p>
                  </div>
                ),
              },
              {
                key: 'code',
                header: 'Subject Code',
                render: (sub) => <span className="font-mono text-xs font-semibold text-slate-800">{sub.code}</span>,
              },
              {
                key: 'type',
                header: 'Subject Type',
                render: (sub) => (
                  <span className="text-xs font-medium text-slate-700">
                    {SUBJECT_TYPE_LABELS[sub.subject_type || 'compulsory'] || sub.subject_type || 'Compulsory'}
                  </span>
                ),
              },
              {
                key: 'class',
                header: 'Class',
                render: (sub) => (
                  <span className="text-xs text-slate-700">
                    {sub.class_name ? `${sub.class_name}${sub.class_code ? ` (${sub.class_code})` : ''}` : 'All Classes'}
                  </span>
                ),
              },
              {
                key: 'status',
                header: 'Status',
                render: (sub) => <StatusText status={sub.status || 'active'} />,
              },
              {
                key: 'created',
                header: 'Created Date',
                render: (sub) => (
                  <span className="font-mono text-xs tabular-nums text-slate-500">
                    {sub.created_at ? sub.created_at.slice(0, 10) : '—'}
                  </span>
                ),
              },
              {
                key: 'actions',
                header: 'Actions',
                align: 'right',
                render: (sub) => (
                  <div className="inline-flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => setViewSubjectTarget(sub)}
                      title="View subject details"
                      className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>
                    {canManageAcademic && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditSubjectModal(sub)}
                          title="Edit subject"
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteSubjectTarget(sub)}
                          title="Delete subject"
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                ),
              },
            ]}
            emptyTitle="No subjects found"
            emptyDescription="Create subjects or import from CSV to populate your institution subject catalog."
          />
        </div>
      );
    }

    if (section === 'teacher-assignments') {
      return (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">Teacher Assignment</h1>
              <p className="text-sm text-slate-500 mt-1">
                Assign teachers to subjects across classes, sections, and academic sessions with full/pass mark rules.
              </p>
            </div>
            {canManageAcademic && (
              <button
                type="button"
                onClick={openCreateAssignModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap self-start cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Assign Teacher to Subjects</span>
              </button>
            )}
          </div>

          <DataTable
            data={filteredClassSubjects}
            loading={loading}
            keyExtractor={(r) => r.id}
            searchValue={assignSearch}
            onSearchChange={setAssignSearch}
            searchPlaceholder="Search class, section, subject, or teacher..."
            filters={
              <select
                value={assignClassFilter ?? 'all'}
                onChange={(e) => setAssignClassFilter(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
              >
                <option value="all">All Classes</option>
                {classes.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
            }
            columns={[
              {
                key: 'class',
                header: 'Class & Section',
                render: (r) => (
                  <div>
                    <p className="font-medium text-slate-900">{r.class_name}</p>
                    <p className="text-xs text-slate-500">{r.section_name ? `Section: ${r.section_name}` : 'All Sections'}</p>
                  </div>
                ),
              },
              {
                key: 'subject',
                header: 'Subject',
                render: (r) => (
                  <div>
                    <p className="font-medium text-slate-900">{r.subject_name}</p>
                    <p className="text-xs font-mono text-slate-500">{r.subject_code}</p>
                  </div>
                ),
              },
              {
                key: 'teacher',
                header: 'Assigned Teacher',
                render: (r) => <span className="text-sm text-slate-800">{r.teacher_name || 'Unassigned'}</span>,
              },
              {
                key: 'marks',
                header: 'Full / Pass Marks',
                align: 'right',
                render: (r) => (
                  <span className="font-mono tabular-nums text-slate-800">
                    {r.full_marks} / {r.pass_marks}
                  </span>
                ),
              },
              {
                key: 'session',
                header: 'Session',
                render: (r) => <span className="text-xs text-slate-600">{r.session_name || 'All'}</span>,
              },
              {
                key: 'actions',
                header: 'Actions',
                align: 'right',
                render: (r) =>
                  canManageAcademic ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditAssignModal(r)}
                        className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteAssignTarget(r)}
                        title="Remove assignment"
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : null,
              },
            ]}
            emptyTitle="No teacher assignments yet"
            emptyDescription="Assign teachers to subjects and classes so they can manage attendance, assignments, and marks."
          />
        </div>
      );
    }

    if (section === 'guardians') {
      return (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">{t('academic.guardiansTitle')}</h1>
              <p className="text-sm text-slate-500 mt-1">
                Create Guardian accounts and link one or multiple children with results and fee payment visibility controls.
              </p>
            </div>
            {canManageAcademic && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openCreateUserModal('guardian')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Create Guardian</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLinkForm({
                      guardianUserId: guardians[0] ? String(guardians[0].id) : '',
                      studentUserId: students[0] ? String(students[0].id) : '',
                      relationship: 'Father',
                      canViewResults: true,
                      canViewPayments: true,
                    });
                    setLinkModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Link Student to Guardian</span>
                </button>
              </div>
            )}
          </div>

          <DataTable
            data={guardians}
            loading={loading}
            keyExtractor={(g) => g.id}
            columns={[
              {
                key: 'guardian',
                header: 'Guardian Account',
                render: (g) => (
                  <div>
                    <p className="font-medium text-slate-900">{g.full_name}</p>
                    <p className="text-xs text-slate-500">{g.email}</p>
                  </div>
                ),
              },
              {
                key: 'children',
                header: 'Linked Students',
                render: (g) =>
                  g.linked_children.length === 0 ? (
                    <span className="text-xs text-slate-400">No children linked</span>
                  ) : (
                    <div className="space-y-1">
                      {g.linked_children.map((c) => (
                        <div key={c.link_id} className="text-xs text-slate-700">
                          <span className="font-medium text-slate-900">{c.student_name}</span>{' '}
                          <span className="font-mono text-slate-500">({c.student_code})</span> · {c.class_name || 'Unassigned'} · {c.relationship}
                        </div>
                      ))}
                    </div>
                  ),
              },
              {
                key: 'status',
                header: 'Status',
                render: (g) => <StatusText status={g.status} />,
              },
            ]}
            emptyTitle="No guardian accounts yet"
            emptyDescription="Create a guardian account and link it to their child's student ID."
          />

          <Modal open={linkModalOpen} onClose={() => setLinkModalOpen(false)} title="Link Student to Guardian" maxWidth="sm">
            <form onSubmit={handleLinkGuardian} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Guardian</label>
                <select
                  required
                  value={linkForm.guardianUserId ?? ''}
                  onChange={(e) => setLinkForm({ ...linkForm, guardianUserId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="">Select guardian</option>
                  {guardians.map((g) => (
                    <option key={g.id} value={String(g.id)}>
                      {g.full_name} ({g.email})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Student</label>
                <select
                  required
                  value={linkForm.studentUserId ?? ''}
                  onChange={(e) => setLinkForm({ ...linkForm, studentUserId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="">Select student</option>
                  {students.map((st) => (
                    <option key={st.id} value={String(st.id)}>
                      {st.full_name} ({st.student_code}) - {st.class_name || 'No class'}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Relationship</label>
                <input
                  type="text"
                  value={linkForm.relationship}
                  onChange={(e) => setLinkForm({ ...linkForm, relationship: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={linkForm.canViewResults}
                    onChange={(e) => setLinkForm({ ...linkForm, canViewResults: e.target.checked })}
                  />
                  <span>Allow viewing published exam results</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={linkForm.canViewPayments}
                    onChange={(e) => setLinkForm({ ...linkForm, canViewPayments: e.target.checked })}
                  />
                  <span>Allow viewing fee dues &amp; making online payments</span>
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLinkModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
                >
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md">
                  Save Link
                </button>
              </div>
            </form>
          </Modal>
        </div>
      );
    }

    if (section === 'user-management' || section === 'users') {
      return (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">User Management</h1>
              <p className="text-sm text-slate-500 mt-1">
                Manage institution user accounts, assign or update roles, control activation status, and reset passwords.
              </p>
            </div>
            {canManageAcademic && (
              <div className="flex flex-wrap items-center gap-2">
                <CsvExportButton
                  label={t('academic.exportCsvButton')}
                  filename="institution-users-export.csv"
                  columns={[
                    { header: 'full_name', accessor: (u) => u.full_name },
                    { header: 'email', accessor: (u) => u.email },
                    { header: 'mobile', accessor: (u) => u.mobile || u.teacher_mobile || '' },
                    { header: 'role', accessor: (u) => u.role },
                    { header: 'status', accessor: (u) => u.status },
                    { header: 'created_at', accessor: (u) => u.created_at || '' },
                  ] as CsvColumnDef<PlatformUserRecord>[]}
                  rows={filteredAllUsers}
                />
                <button
                  type="button"
                  onClick={() => openCreateUserModal('teacher')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Create New User</span>
                </button>
              </div>
            )}
          </div>

          <DataTable
            data={filteredAllUsers}
            columns={userManagementColumns}
            keyExtractor={(r) => r.id}
            loading={loading}
            searchValue={userSearch}
            onSearchChange={setUserSearch}
            searchPlaceholder="Search by name, email, mobile, or code..."
            filters={
              <>
                <select
                  value={userRoleFilter ?? 'all'}
                  onChange={(e) => setUserRoleFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Roles</option>
                  <option value="org_owner">Institution Owner</option>
                  <option value="org_admin">Institution Admin</option>
                  <option value="academic_admin">Academic Admin</option>
                  <option value="accountant">Accountant</option>
                  <option value="teacher">Teacher</option>
                  <option value="others">Others (Support / Staff)</option>
                  <option value="student">Student</option>
                  <option value="guardian">Guardian</option>
                </select>
                <select
                  value={userStatusFilter ?? 'all'}
                  onChange={(e) => setUserStatusFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </>
            }
            emptyTitle="No institution users found"
            emptyDescription="Create users or adjust filters to view institution accounts."
          />
        </div>
      );
    }

    if (section === 'add-teacher-staff') {
      return (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">Add Teacher &amp; Staff</h1>
              <p className="text-sm text-slate-500 mt-1">
                Onboard faculty teachers, accountants, administrative staff, and support roles with designations and monthly salary.
              </p>
            </div>
            {canManageAcademic && (
              <div className="flex flex-wrap items-center gap-2">
                <CsvExportButton
                  label={t('academic.exportCsvButton')}
                  filename="teachers-staff-export.csv"
                  columns={[
                    { header: 'full_name', accessor: (u) => u.full_name },
                    { header: 'email', accessor: (u) => u.email },
                    { header: 'role', accessor: (u) => u.role },
                    { header: 'employee_code', accessor: (u) => u.employee_code || '' },
                    { header: 'designation', accessor: (u) => u.designation || '' },
                    { header: 'joining_date', accessor: (u) => u.joining_date || '' },
                    { header: 'basic_salary', accessor: (u) => String(u.basic_salary ?? 0) },
                    { header: 'department', accessor: (u) => u.department || '' },
                    { header: 'mobile', accessor: (u) => u.mobile || u.teacher_mobile || '' },
                    { header: 'status', accessor: (u) => u.employment_status || u.status },
                  ] as CsvColumnDef<PlatformUserRecord>[]}
                  rows={filteredStaffAndTeachers}
                />
                <button
                  type="button"
                  onClick={() => {
                    setBulkUserKind('teacher');
                    setBulkLockKind(false);
                    setBulkUsersOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Import Teachers / Staff CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => openCreateUserModal(isOwnerOrAdmin ? 'accountant' : 'others')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Add Staff</span>
                </button>
                <button
                  type="button"
                  onClick={() => openCreateUserModal('teacher')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Add Teacher</span>
                </button>
              </div>
            )}
          </div>

          <DataTable
            data={filteredStaffAndTeachers}
            columns={staffColumns}
            keyExtractor={(r) => r.id}
            loading={loading}
            searchValue={userSearch}
            onSearchChange={setUserSearch}
            searchPlaceholder="Search teacher or staff name, email, employee ID, or designation..."
            filters={
              <>
                <select
                  value={userRoleFilter ?? 'all'}
                  onChange={(e) => setUserRoleFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Faculty &amp; Staff</option>
                  <option value="teacher">Teachers</option>
                  <option value="accountant">Accountants</option>
                  <option value="academic_admin">Academic Admins</option>
                  <option value="org_admin">Institution Admins</option>
                  <option value="org_owner">Owners</option>
                  <option value="others">Others (Custom Staff)</option>
                </select>
                <select
                  value={userStatusFilter ?? 'all'}
                  onChange={(e) => setUserStatusFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </>
            }
            emptyTitle="No teachers or staff found"
            emptyDescription="Add teachers or staff members individually or via bulk CSV import."
          />
        </div>
      );
    }

    // Student Admission / Student Information / Admission Management (strictly student-scoped)
    if (section === 'student-admission') {
      return (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">Student Admission</h1>
              <p className="text-sm text-slate-500 mt-1">
                Admit new students with permanent student IDs, class/section placements, and complete family profiles.
              </p>
            </div>
            {canManageAcademic && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBulkUserKind('student');
                    setBulkLockKind(true);
                    setBulkUsersOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Import Students CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => openCreateUserModal('student', { lockStudent: true })}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Admit Student</span>
                </button>
              </div>
            )}
          </div>

          <DataTable
            data={filteredStudents}
            columns={studentColumns}
            keyExtractor={(r) => r.id}
            loading={loading}
            searchValue={userSearch}
            onSearchChange={setUserSearch}
            searchPlaceholder="Search student name, student ID, admission no, or roll..."
            filters={
              <select
                value={userClassFilter ?? 'all'}
                onChange={(e) => setUserClassFilter(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
              >
                <option value="all">All Classes</option>
                {classes.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
            }
            emptyTitle="No students admitted yet"
            emptyDescription="Click Admit Student or Import Students CSV to enroll students."
          />
        </div>
      );
    }

    if (section === 'student-info') {
      const classFilteredSections =
        userClassFilter === 'all' ? sections : sections.filter((s) => String(s.class_id) === userClassFilter);

      return (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">Student Information</h1>
              <p className="text-sm text-slate-500 mt-1">
                Searchable institution student directory with 360° academic, family, fee, and result profiles.
              </p>
            </div>
            <CsvExportButton
              label={t('academic.exportCsvButton')}
              filename="student-information-export.csv"
              columns={[
                { header: 'student_code', accessor: (u) => u.student_code || '' },
                { header: 'admission_number', accessor: (u) => u.admission_number || '' },
                { header: 'full_name', accessor: (u) => u.full_name },
                { header: 'email', accessor: (u) => u.email },
                { header: 'class_name', accessor: (u) => u.class_name || '' },
                { header: 'section_name', accessor: (u) => u.section_name || '' },
                { header: 'roll_number', accessor: (u) => u.roll_number || '' },
                { header: 'gender', accessor: (u) => u.gender || '' },
                { header: 'guardian_name', accessor: (u) => u.guardian_name || '' },
                { header: 'guardian_phone', accessor: (u) => u.guardian_phone || '' },
                { header: 'status', accessor: (u) => u.status },
              ] as CsvColumnDef<PlatformUserRecord>[]}
              rows={filteredStudents}
            />
          </div>

          <DataTable
            data={filteredStudents}
            columns={studentColumns}
            keyExtractor={(r) => r.id}
            loading={loading}
            searchValue={userSearch}
            onSearchChange={setUserSearch}
            searchPlaceholder="Search by name, student ID, email, or roll number..."
            filters={
              <>
                <select
                  value={userClassFilter ?? 'all'}
                  onChange={(e) => {
                    setUserClassFilter(e.target.value);
                    setUserSectionFilter('all');
                  }}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Classes</option>
                  {classes.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  value={userSectionFilter ?? 'all'}
                  onChange={(e) => setUserSectionFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Sections</option>
                  {classFilteredSections.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.class_name ? `${s.class_name} - ${s.name}` : s.name}
                    </option>
                  ))}
                </select>
                <select
                  value={userStatusFilter ?? 'all'}
                  onChange={(e) => setUserStatusFilter(e.target.value)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </>
            }
            emptyTitle="No student records found"
            emptyDescription="Adjust filters or admit students under Student Admission."
          />
        </div>
      );
    }

    // section === 'admission-management'
    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">Admission Management</h1>
            <p className="text-sm text-slate-500 mt-1">
              Track admission numbers, enrollment dates, class placements, and active enrollment status for admitted students.
            </p>
          </div>
          {canManageAcademic && (
            <div className="flex flex-wrap items-center gap-2">
              <CsvExportButton
                label="Export Admissions CSV"
                filename="admissions-export.csv"
                columns={[
                  { header: 'admission_number', accessor: (u) => u.admission_number || '' },
                  { header: 'student_code', accessor: (u) => u.student_code || '' },
                  { header: 'full_name', accessor: (u) => u.full_name },
                  { header: 'class_name', accessor: (u) => u.class_name || '' },
                  { header: 'section_name', accessor: (u) => u.section_name || '' },
                  { header: 'roll_number', accessor: (u) => u.roll_number || '' },
                  { header: 'previous_institution', accessor: (u) => u.previous_institution || '' },
                  { header: 'admission_date', accessor: (u) => (u.created_at ? u.created_at.slice(0, 10) : '') },
                  { header: 'status', accessor: (u) => u.status },
                ] as CsvColumnDef<PlatformUserRecord>[]}
                rows={filteredStudents}
              />
              <button
                type="button"
                onClick={() => openCreateUserModal('student', { lockStudent: true })}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Admission</span>
              </button>
            </div>
          )}
        </div>

        <DataTable
          data={filteredStudents}
          keyExtractor={(r) => r.id}
          loading={loading}
          searchValue={userSearch}
          onSearchChange={setUserSearch}
          searchPlaceholder="Search admission number, student ID, or student name..."
          filters={
            <>
              <select
                value={userClassFilter ?? 'all'}
                onChange={(e) => setUserClassFilter(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
              >
                <option value="all">All Classes</option>
                {classes.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value={userStatusFilter ?? 'all'}
                onChange={(e) => setUserStatusFilter(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md text-slate-700"
              >
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </>
          }
          columns={[
            {
              key: 'admission',
              header: 'Admission No & Student ID',
              render: (r) => (
                <div>
                  <p className="font-mono text-xs font-semibold text-slate-900">
                    {r.admission_number || `ADM-${r.id}`}
                  </p>
                  <p className="text-xs font-mono text-slate-500">{r.student_code || '—'}</p>
                </div>
              ),
            },
            {
              key: 'student',
              header: 'Student Name',
              render: (r) => (
                <div>
                  <p className="font-medium text-slate-900">{r.full_name}</p>
                  <p className="text-xs text-slate-500">{r.previous_institution || r.email}</p>
                </div>
              ),
            },
            {
              key: 'placement',
              header: 'Enrolled Class & Roll',
              render: (r) => (
                <div>
                  <p className="text-sm text-slate-800">
                    {r.class_name || 'Unassigned'}
                    {r.section_name ? ` (${r.section_name})` : ''}
                  </p>
                  <p className="text-xs font-mono text-slate-500">Roll: {r.roll_number || '—'}</p>
                </div>
              ),
            },
            {
              key: 'date',
              header: 'Admission Date',
              render: (r) => (
                <span className="font-mono text-xs tabular-nums text-slate-500">
                  {r.created_at ? r.created_at.slice(0, 10) : '—'}
                </span>
              ),
            },
            {
              key: 'status',
              header: 'Status',
              render: (r) => <StatusText status={r.status} />,
            },
            {
              key: 'actions',
              header: 'Actions',
              align: 'right',
              render: (r) => (
                <div className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openStudent360Profile(r.id)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>360°</span>
                  </button>
                  {canManageAcademic && (
                    <>
                      <button
                        type="button"
                        onClick={() => openEditUserModal(r, { lockStudent: true })}
                        className="px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleUserStatus(r)}
                        className="px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded whitespace-nowrap cursor-pointer"
                      >
                        {r.status === 'active' ? 'Deactivate' : 'Activate'}
                      </button>
                    </>
                  )}
                </div>
              ),
            },
          ]}
          emptyTitle="No student admissions recorded"
          emptyDescription="Register a new student admission to begin tracking enrollment."
        />
      </div>
    );
  };

  return (
    <>
      {renderSectionBody()}

      {/* Session Modal */}
      <Modal
        open={sessionModalOpen}
        onClose={() => {
          setSessionModalOpen(false);
          setEditingSession(null);
        }}
        title={editingSession ? 'Edit Academic Session' : 'Create Academic Session'}
        maxWidth="sm"
      >
        <form onSubmit={handleSaveSession} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Session Name (e.g., 2026 or 2026-2027)</label>
            <input
              type="text"
              required
              value={sessionForm.name}
              onChange={(e) => setSessionForm({ ...sessionForm, name: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Start Date</label>
              <input
                type="date"
                required
                value={sessionForm.startDate}
                onChange={(e) => setSessionForm({ ...sessionForm, startDate: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">End Date</label>
              <input
                type="date"
                required
                value={sessionForm.endDate}
                onChange={(e) => setSessionForm({ ...sessionForm, endDate: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
            <select
              value={sessionForm.status || 'planned'}
              onChange={(e) => setSessionForm({ ...sessionForm, status: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="planned">Planned</option>
              <option value="active">Active</option>
              <option value="closed">Closed / Archived</option>
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setSessionModalOpen(false);
                setEditingSession(null);
              }}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md cursor-pointer">
              {saving ? 'Saving...' : editingSession ? 'Update Session' : 'Create Session'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Academic Session Confirmation Modal */}
      {deleteSessionTarget && (
        <Modal
          open={Boolean(deleteSessionTarget)}
          onClose={() => {
            setDeleteSessionTarget(null);
            setSessionDeleteError(null);
          }}
          title="Delete Academic Session"
          maxWidth="md"
        >
          <div className="space-y-4">
            <p className="text-sm text-slate-700">
              Are you sure you want to delete the academic session{' '}
              <strong className="text-slate-900 font-semibold">&quot;{deleteSessionTarget.name}&quot;</strong>?
            </p>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs space-y-1 text-slate-600">
              <p>
                <span className="font-medium text-slate-700">Period:</span> {deleteSessionTarget.start_date} →{' '}
                {deleteSessionTarget.end_date}
              </p>
              <p>
                <span className="font-medium text-slate-700">Recorded Enrollments:</span>{' '}
                {deleteSessionTarget.enrollment_count ?? 0}
              </p>
              <p>
                <span className="font-medium text-slate-700">Current Status:</span>{' '}
                <span className="capitalize">{deleteSessionTarget.status}</span>
              </p>
            </div>

            {sessionDeleteError && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-md space-y-2">
                <div className="text-xs text-amber-900 leading-relaxed font-medium">
                  {sessionDeleteError.message}
                </div>
                {sessionDeleteError.canArchive && (
                  <div className="pt-1">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleArchiveSession(deleteSessionTarget)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 rounded-md cursor-pointer"
                    >
                      <span>Close / Archive Academic Session Instead</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setDeleteSessionTarget(null);
                  setSessionDeleteError(null);
                }}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleDeleteSession(deleteSessionTarget)}
                className="px-4 py-2 text-xs font-medium text-white bg-rose-700 hover:bg-rose-800 rounded-md cursor-pointer"
              >
                {saving ? 'Deleting...' : 'Confirm Delete Session'}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Class Create / Edit Modal */}
      <Modal open={classModalOpen} onClose={() => setClassModalOpen(false)} title={editingClass ? 'Edit Class' : 'Create Class'} maxWidth="lg">
        <form onSubmit={handleSaveClass} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Class Name</label>
              <input
                type="text"
                required
                value={classForm.name}
                onChange={(e) => setClassForm({ ...classForm, name: e.target.value })}
                placeholder="e.g., Class 6 / Alim 1st Year"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Class Code</label>
              <input
                type="text"
                required
                value={classForm.code}
                onChange={(e) => setClassForm({ ...classForm, code: e.target.value.toUpperCase() })}
                placeholder="e.g., CLS-06"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Order</label>
              <input
                type="number"
                required
                min="1"
                value={classForm.classOrder}
                onChange={(e) => setClassForm({ ...classForm, classOrder: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Capacity</label>
              <input
                type="number"
                required
                min="1"
                value={classForm.capacity}
                onChange={(e) => setClassForm({ ...classForm, capacity: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Room</label>
              <input
                type="text"
                value={classForm.room}
                onChange={(e) => setClassForm({ ...classForm, room: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Class Schedule</label>
              <input
                type="text"
                value={classForm.schedule}
                onChange={(e) => setClassForm({ ...classForm, schedule: e.target.value })}
                placeholder="e.g., Sun–Thu · 8:30 AM – 1:30 PM"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Replaces &quot;Schedule pending&quot; in Student &amp; Teacher class information.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Grade / Track Level</label>
              <input
                type="text"
                value={classForm.gradeLevel}
                onChange={(e) => setClassForm({ ...classForm, gradeLevel: e.target.value })}
                placeholder="e.g., Secondary / Standard"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Class Teacher</label>
              <select
                value={classForm.teacherId ?? ''}
                onChange={(e) => setClassForm({ ...classForm, teacherId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Unassigned</option>
                {teachers.map((t) => (
                  <option key={t.id} value={String(t.id)}>
                    {t.full_name} ({t.employee_code || t.email})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={classForm.status || 'active'}
                onChange={(e) => setClassForm({ ...classForm, status: e.target.value as 'active' | 'inactive' })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>

          {/* Class Subjects Assignment Section */}
          <div className="border-t border-slate-200 pt-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <label className="block text-xs font-semibold text-slate-900">
                  Assigned Subjects ({classForm.subjectIds.length} of {subjects.length} selected)
                </label>
                <p className="text-[11px] text-slate-500">
                  Select all institution subjects taught in this class. These subjects will be available for student enrollment, mark entry, and examination grading.
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setClassForm({ ...classForm, subjectIds: subjects.map((s) => s.id) })}
                  className="px-2 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded cursor-pointer"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => setClassForm({ ...classForm, subjectIds: [] })}
                  className="px-2 py-1 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
                >
                  Clear All
                </button>
              </div>
            </div>

            {subjects.length > 6 && (
              <input
                type="text"
                placeholder="Search subjects by name or code..."
                value={classSubjectSearch}
                onChange={(e) => setClassSubjectSearch(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
              />
            )}

            {subjects.length === 0 ? (
              <div className="text-center py-6 px-3 bg-slate-50 border border-dashed border-slate-200 rounded-md text-xs text-slate-500">
                No subjects created yet for your institution. Create subjects in Subject Management first to assign them here.
              </div>
            ) : (
              <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-md divide-y divide-slate-100 bg-white">
                {subjects
                  .filter((s) => {
                    if (!classSubjectSearch.trim()) return true;
                    const q = classSubjectSearch.toLowerCase();
                    return s.name.toLowerCase().includes(q) || s.code.toLowerCase().includes(q);
                  })
                  .map((sub) => {
                    const isChecked = classForm.subjectIds.includes(sub.id);
                    return (
                      <label
                        key={sub.id}
                        className={`flex items-center justify-between p-2.5 hover:bg-slate-50 cursor-pointer transition-colors ${
                          isChecked ? 'bg-blue-50/40' : ''
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setClassForm({
                                  ...classForm,
                                  subjectIds: [...classForm.subjectIds, sub.id],
                                });
                              } else {
                                setClassForm({
                                  ...classForm,
                                  subjectIds: classForm.subjectIds.filter((id) => id !== sub.id),
                                });
                              }
                            }}
                            className="w-4 h-4 rounded text-blue-600 border-slate-300 focus:ring-blue-500 cursor-pointer shrink-0"
                          />
                          <div className="min-w-0">
                            <span className="text-xs font-medium text-slate-900 block truncate">{sub.name}</span>
                            <span className="text-[11px] text-slate-500 font-mono">
                              {sub.code} · {sub.subject_type || 'compulsory'} · {sub.default_full_marks ?? 100} marks (Pass: {sub.default_pass_marks ?? 33})
                            </span>
                          </div>
                        </div>
                        <span
                          className={`text-[10px] font-medium uppercase px-2 py-0.5 rounded shrink-0 ml-2 ${
                            sub.subject_type === 'elective'
                              ? 'bg-purple-100 text-purple-700'
                              : sub.subject_type === 'optional'
                                ? 'bg-amber-100 text-amber-700'
                                : 'bg-blue-100 text-blue-700'
                          }`}
                        >
                          {sub.subject_type || 'compulsory'}
                        </span>
                      </label>
                    );
                  })}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setClassModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md cursor-pointer">
              {saving ? 'Saving...' : editingClass ? 'Update Class' : 'Save Class'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Section Create / Edit Modal */}
      <Modal
        open={sectionModalOpen}
        onClose={() => setSectionModalOpen(false)}
        title={editingSection ? `Edit Section: ${editingSection.name}` : 'Create Section'}
        maxWidth="sm"
      >
        <form onSubmit={handleSaveSection} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Class</label>
            <select
              required
              value={sectionForm.classId ?? ''}
              onChange={(e) => setSectionForm({ ...sectionForm, classId: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="">Select class</option>
              {classes.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Section Name</label>
              <input
                type="text"
                required
                value={sectionForm.name}
                onChange={(e) => setSectionForm({ ...sectionForm, name: e.target.value })}
                placeholder="A / Morning"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Capacity</label>
              <input
                type="number"
                required
                min="1"
                value={sectionForm.capacity}
                onChange={(e) => setSectionForm({ ...sectionForm, capacity: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSectionModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md">
              {saving ? 'Saving...' : editingSection ? 'Update Section' : 'Create Section'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Subject Create / Edit Modal */}
      <Modal
        open={subjectModalOpen}
        onClose={() => setSubjectModalOpen(false)}
        title={editingSubject ? `Edit Subject: ${editingSubject.name}` : 'Create Subject'}
        maxWidth="md"
      >
        <form onSubmit={handleSaveSubject} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Subject Name</label>
              <input
                type="text"
                required
                value={subjectForm.name}
                onChange={(e) => setSubjectForm({ ...subjectForm, name: e.target.value })}
                placeholder="e.g., Mathematics / Quran & Tajweed"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Subject Code</label>
              <input
                type="text"
                required
                value={subjectForm.code}
                onChange={(e) => setSubjectForm({ ...subjectForm, code: e.target.value.toUpperCase() })}
                placeholder="MATH-101"
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Subject Type</label>
              <select
                value={subjectForm.subjectType || 'compulsory'}
                onChange={(e) => setSubjectForm({ ...subjectForm, subjectType: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="compulsory">Compulsory</option>
                <option value="elective">Elective</option>
                <option value="optional">Optional</option>
                <option value="practical">Practical</option>
                <option value="religious">Religious</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Associated Class</label>
              <select
                value={subjectForm.classId ?? ''}
                onChange={(e) => setSubjectForm({ ...subjectForm, classId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">All Classes (Shared)</option>
                {classes.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={subjectForm.status || 'active'}
                onChange={(e) => setSubjectForm({ ...subjectForm, status: e.target.value as 'active' | 'inactive' })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Marks (Standard)</label>
              <input
                type="number"
                readOnly
                value="100"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-slate-100 text-slate-700 font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Default Pass Marks</label>
              <input
                type="number"
                required
                min="0"
                value={subjectForm.defaultPassMarks}
                onChange={(e) => setSubjectForm({ ...subjectForm, defaultPassMarks: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSubjectModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md">
              {saving ? 'Saving...' : editingSubject ? 'Update Subject' : 'Create Subject'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Subject View Details Modal */}
      <Modal
        open={Boolean(viewSubjectTarget)}
        onClose={() => setViewSubjectTarget(null)}
        title={viewSubjectTarget?.name || 'Subject Details'}
        maxWidth="sm"
      >
        {viewSubjectTarget && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-md p-4">
              <div>
                <p className="text-slate-500">Subject Code</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5">{viewSubjectTarget.code}</p>
              </div>
              <div>
                <p className="text-slate-500">Subject Type</p>
                <p className="font-medium text-slate-900 mt-0.5">
                  {SUBJECT_TYPE_LABELS[viewSubjectTarget.subject_type || 'compulsory'] || 'Compulsory'}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Associated Class</p>
                <p className="font-medium text-slate-900 mt-0.5">
                  {viewSubjectTarget.class_name || 'All Classes (Shared)'}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Status</p>
                <div className="mt-0.5">
                  <StatusText status={viewSubjectTarget.status || 'active'} />
                </div>
              </div>
              <div>
                <p className="text-slate-500">Default Marks (Full / Pass)</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                  {viewSubjectTarget.default_full_marks} / {viewSubjectTarget.default_pass_marks}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Created Date</p>
                <p className="font-mono text-slate-900 mt-0.5">
                  {viewSubjectTarget.created_at ? viewSubjectTarget.created_at.slice(0, 10) : '—'}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setViewSubjectTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
              >
                Close
              </button>
              {canManageAcademic && (
                <button
                  type="button"
                  onClick={() => {
                    const target = viewSubjectTarget;
                    setViewSubjectTarget(null);
                    openEditSubjectModal(target);
                  }}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md"
                >
                  Edit Subject
                </button>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Teacher Assignment Create / Edit Modal */}
      <Modal
        open={assignSubjModalOpen}
        onClose={() => setAssignSubjModalOpen(false)}
        title={editingAssign ? 'Edit Teacher Assignment' : 'Assign Subjects & Teacher'}
        maxWidth="lg"
      >
        {(() => {
          const query = assignSubjectSearch.trim().toLowerCase();
          const filteredSubjectOptions = subjects.filter((sub) => {
            if (!query) return true;
            return (
              sub.name.toLowerCase().includes(query) ||
              sub.code.toLowerCase().includes(query)
            );
          });
          const allFilteredSelected =
            filteredSubjectOptions.length > 0 &&
            filteredSubjectOptions.every((sub) => assignSubjForm.subjectIds.includes(String(sub.id)));

          const toggleSubjectId = (sid: string) => {
            setAssignSubjForm((prev) => ({
              ...prev,
              subjectIds: prev.subjectIds.includes(sid)
                ? prev.subjectIds.filter((id) => id !== sid)
                : [...prev.subjectIds, sid],
            }));
          };

          const handleToggleAllFiltered = () => {
            const visibleIds = filteredSubjectOptions.map((sub) => String(sub.id));
            setAssignSubjForm((prev) => {
              if (allFilteredSelected) {
                return {
                  ...prev,
                  subjectIds: prev.subjectIds.filter((id) => !visibleIds.includes(id)),
                };
              }
              return {
                ...prev,
                subjectIds: Array.from(new Set([...prev.subjectIds, ...visibleIds])),
              };
            });
          };

          return (
            <form onSubmit={handleSaveClassSubject} className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Academic Session</label>
                  <select
                    value={assignSubjForm.sessionId ?? ''}
                    onChange={(e) => setAssignSubjForm({ ...assignSubjForm, sessionId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    {sessions.map((s) => (
                      <option key={s.id} value={String(s.id)}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Class</label>
                  <select
                    required
                    value={assignSubjForm.classId ?? ''}
                    onChange={(e) => setAssignSubjForm({ ...assignSubjForm, classId: e.target.value, sectionId: '' })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">Select class</option>
                    {classes.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Section (Optional)</label>
                  <select
                    value={assignSubjForm.sectionId ?? ''}
                    onChange={(e) => setAssignSubjForm({ ...assignSubjForm, sectionId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">All Sections</option>
                    {sections
                      .filter((s) => String(s.class_id) === assignSubjForm.classId)
                      .map((s) => (
                        <option key={s.id} value={String(s.id)}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Teacher</label>
                  <select
                    value={assignSubjForm.teacherId ?? ''}
                    onChange={(e) => setAssignSubjForm({ ...assignSubjForm, teacherId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">Unassigned</option>
                    {teachers.map((t) => (
                      <option key={t.id} value={String(t.id)}>
                        {t.full_name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Subjects (Multi-Select){' '}
                    <span className="font-mono text-blue-700">
                      · {assignSubjForm.subjectIds.length} selected
                    </span>
                  </label>
                  <div className="flex items-center gap-2">
                    {filteredSubjectOptions.length > 0 && (
                      <button
                        type="button"
                        onClick={handleToggleAllFiltered}
                        className="text-xs font-medium text-blue-700 hover:text-blue-800 cursor-pointer"
                      >
                        {allFilteredSelected ? 'Deselect Shown' : 'Select All Shown'}
                      </button>
                    )}
                    {assignSubjForm.subjectIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setAssignSubjForm((prev) => ({ ...prev, subjectIds: [] }))}
                        className="text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                {subjects.length > 4 && (
                  <input
                    type="text"
                    value={assignSubjectSearch}
                    onChange={(e) => setAssignSubjectSearch(e.target.value)}
                    placeholder="Filter subjects by name or code..."
                    className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                  />
                )}

                <div className="max-h-52 overflow-y-auto border border-slate-300 rounded-md bg-white divide-y divide-slate-100">
                  {filteredSubjectOptions.length === 0 ? (
                    <p className="px-3 py-4 text-xs text-slate-500 text-center">
                      No subjects match your filter.
                    </p>
                  ) : (
                    filteredSubjectOptions.map((sub) => {
                      const sid = String(sub.id);
                      const checked = assignSubjForm.subjectIds.includes(sid);
                      const existingForCombo = classSubjects.find(
                        (cs) =>
                          String(cs.class_id) === assignSubjForm.classId &&
                          String(cs.session_id ?? '') === String(assignSubjForm.sessionId ?? '') &&
                          String(cs.subject_id) === sid
                      );
                      return (
                        <label
                          key={sub.id}
                          className={`flex items-center justify-between gap-3 px-3 py-2 text-xs cursor-pointer transition-colors ${
                            checked ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleSubjectId(sid)}
                              className="w-4 h-4 rounded border-slate-300 text-blue-700 shrink-0"
                            />
                            <span className="font-medium text-slate-900 truncate">{sub.name}</span>
                            <span className="font-mono text-[11px] text-slate-500 shrink-0">({sub.code})</span>
                          </span>
                          {existingForCombo?.teacher_name && (
                            <span className="text-[11px] text-slate-500 shrink-0 truncate max-w-[160px]">
                              Current: {existingForCombo.teacher_name}
                            </span>
                          )}
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Full Marks (Fixed 100)</label>
                  <input
                    type="number"
                    readOnly
                    value="100"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-slate-100 text-slate-700 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Pass Marks</label>
                  <input
                    type="number"
                    required
                    value={assignSubjForm.passMarks}
                    onChange={(e) => setAssignSubjForm({ ...assignSubjForm, passMarks: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Weightage %</label>
                  <input
                    type="number"
                    required
                    value={assignSubjForm.weightage}
                    onChange={(e) => setAssignSubjForm({ ...assignSubjForm, weightage: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAssignSubjModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || assignSubjForm.subjectIds.length === 0}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md cursor-pointer"
                >
                  {saving
                    ? 'Saving...'
                    : editingAssign
                      ? assignSubjForm.subjectIds.length > 1
                        ? `Update & Assign ${assignSubjForm.subjectIds.length} Subjects`
                        : 'Update Assignment'
                      : assignSubjForm.subjectIds.length > 1
                        ? `Assign ${assignSubjForm.subjectIds.length} Subjects`
                        : 'Save Assignment'}
                </button>
              </div>
            </form>
          );
        })()}
      </Modal>

      {/* Full Admission / Staff / User Create & Edit Modal */}
      <Modal
        open={userModalOpen}
        onClose={() => setUserModalOpen(false)}
        title={
          editingUser
            ? `Edit Account: ${editingUser.full_name}`
            : lockRoleToStudent
              ? 'Admit New Student'
              : 'Create Institution Account'
        }
        maxWidth="xl"
      >
        <form onSubmit={handleSaveUser} className="space-y-4">
          {(() => {
            const isCredRole =
              userForm.role === 'student' || STAFF_CREDENTIAL_ROLES.includes(userForm.role);
            const isAutoCredRole = isCredRole;
            return (
              <>
                <div className="grid sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                    <input
                      type="text"
                      required
                      value={userForm.fullName}
                      onChange={(e) => setUserForm({ ...userForm, fullName: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {isAutoCredRole ? 'Email (Optional)' : 'Email'}
                    </label>
                    <input
                      type="email"
                      required={!isAutoCredRole}
                      value={userForm.email}
                      onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                      placeholder={isAutoCredRole ? 'Optional if using User ID' : 'name@institution.edu'}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                  {!editingUser && !isAutoCredRole ? (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={userForm.password}
                        onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                        placeholder="Min 8 chars"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Mobile Number</label>
                      <input
                        type="text"
                        value={userForm.mobile}
                        onChange={(e) => setUserForm({ ...userForm, mobile: e.target.value })}
                        placeholder="+8801XXXXXXXXX"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                      />
                    </div>
                  )}
                </div>

                <div className="grid sm:grid-cols-3 gap-3">
                  {!lockRoleToStudent ? (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Account Role</label>
                      <select
                        value={userForm.role || 'student'}
                        onChange={(e) => {
                          const nextRole = e.target.value as RoleName;
                          const nextIsAuto =
                            nextRole === 'student' || STAFF_CREDENTIAL_ROLES.includes(nextRole);
                          setUserForm((prev) => ({
                            ...prev,
                            role: nextRole,
                            password: nextIsAuto
                              ? prev.password || createReadablePassword(10)
                              : '',
                            designation:
                              nextRole === 'teacher'
                                ? prev.designation || 'Assistant Teacher'
                                : nextRole === 'others'
                                  ? prev.role === 'others'
                                    ? prev.designation
                                    : ''
                                  : prev.designation,
                          }));
                          if (!editingUser && nextIsAuto) {
                            setShowCreatePassword(true);
                            loadNextCredentialPreview(nextRole);
                          } else {
                            setLoginUserIdPreview('');
                          }
                        }}
                        disabled={Boolean(editingUser && editingUser.id === user?.id)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-100"
                      >
                        <option value="student">Student</option>
                        <option value="teacher">Teacher</option>
                        <option value="guardian">Guardian</option>
                        <option value="others">Others (Custom Staff Role)</option>
                        {isOwnerOrAdmin && <option value="academic_admin">Academic Admin</option>}
                        {isOwnerOrAdmin && <option value="accountant">Accountant</option>}
                        {isOwnerOrAdmin && <option value="org_admin">Institution Admin</option>}
                      </select>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Account Role</label>
                      <input
                        type="text"
                        readOnly
                        value="Student"
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-md bg-slate-50 text-slate-700"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                    <select
                      value={userForm.status || 'active'}
                      onChange={(e) => setUserForm({ ...userForm, status: e.target.value as 'active' | 'inactive' })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                    >
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                    </select>
                  </div>
                  {!editingUser && !isAutoCredRole && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Mobile Number</label>
                      <input
                        type="text"
                        value={userForm.mobile}
                        onChange={(e) => setUserForm({ ...userForm, mobile: e.target.value })}
                        placeholder="+8801XXXXXXXXX"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                      />
                    </div>
                  )}
                </div>

                {isAutoCredRole && (
                  <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-900">
                        <KeyRound className="w-3.5 h-3.5 text-blue-700" />
                        <span>
                          {userForm.role === 'student'
                            ? 'Auto-Generated Student Login Credentials'
                            : 'Auto-Generated Staff Login Credentials'}
                        </span>
                      </span>
                      <span className="text-[11px] text-blue-700">
                        Displayed for copy after saving
                      </span>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1">
                          <span>Login User ID (Auto-Generated)</span>
                          <Lock className="w-3 h-3 text-slate-400" />
                        </label>
                        <input
                          type="text"
                          readOnly
                          value={loginUserIdPreview || 'Auto-assigned unique ID'}
                          className="w-full px-3 py-2 text-sm font-mono font-semibold text-blue-800 bg-white/90 border border-blue-200 rounded-md cursor-not-allowed"
                        />
                      </div>
                      <div>
                        <label className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1">
                          <span>Auto-Generated Password</span>
                          <button
                            type="button"
                            onClick={() => {
                              setUserForm((prev) => ({
                                ...prev,
                                password: createReadablePassword(10),
                              }));
                              setShowCreatePassword(true);
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:text-blue-900 cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Generate New</span>
                          </button>
                        </label>
                        <div className="flex items-center gap-1.5">
                          <div className="relative flex-1">
                            <input
                              type={showCreatePassword ? 'text' : 'password'}
                              minLength={8}
                              value={userForm.password}
                              onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                              placeholder="Auto-generated secure password"
                              className="w-full pl-3 pr-9 py-2 text-sm font-mono font-semibold text-slate-900 bg-white border border-blue-200 rounded-md"
                            />
                            <button
                              type="button"
                              onClick={() => setShowCreatePassword((prev) => !prev)}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 cursor-pointer"
                              title={showCreatePassword ? 'Hide password' : 'Show password'}
                              aria-label={showCreatePassword ? 'Hide password' : 'Show password'}
                            >
                              {showCreatePassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                          {userForm.password && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(userForm.password);
                                  addToast('success', 'Password copied');
                                } catch {
                                  addToast('error', 'Clipboard unavailable');
                                }
                              }}
                              className="p-2 text-slate-600 bg-white border border-blue-200 hover:bg-blue-50 rounded-md cursor-pointer"
                              title="Copy password"
                              aria-label="Copy password"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </>
            );
          })()}

          {userForm.role === 'others' && (
            <div className="pt-3 border-t border-slate-100 space-y-2 bg-amber-50/40 border border-amber-200 rounded-md p-3.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                <label className="block text-xs font-semibold text-slate-800">
                  Custom Designation / Position Name *
                </label>
                <span className="text-[11px] text-amber-800">
                  Restricted portal access (Personal Overview &amp; Salary History only)
                </span>
              </div>
              <input
                type="text"
                required
                value={userForm.designation}
                onChange={(e) => setUserForm({ ...userForm, designation: e.target.value })}
                placeholder="e.g. Clerk, Peon, Office Assistant, Accountant Assistant, Security Guard, Receptionist"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              />
            </div>
          )}

          {userForm.role === 'teacher' && (
            <div className="pt-3 border-t border-slate-100 grid sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Employee Code</label>
                <input
                  type="text"
                  value={userForm.employeeCode}
                  onChange={(e) => setUserForm({ ...userForm, employeeCode: e.target.value })}
                  placeholder="Auto if blank"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Designation</label>
                <input
                  type="text"
                  value={userForm.designation}
                  onChange={(e) => setUserForm({ ...userForm, designation: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
                <input
                  type="text"
                  value={userForm.department}
                  onChange={(e) => setUserForm({ ...userForm, department: e.target.value })}
                  placeholder="Science / Humanities"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Qualification</label>
                <input
                  type="text"
                  value={userForm.qualification}
                  onChange={(e) => setUserForm({ ...userForm, qualification: e.target.value })}
                  placeholder="M.Sc, B.Ed"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
                <input
                  type="text"
                  value={userForm.address}
                  onChange={(e) => setUserForm({ ...userForm, address: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
            </div>
          )}

          {STAFF_ROLES.includes(userForm.role) && (
            <div className="pt-3 border-t border-slate-100 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-800">Employment &amp; Monthly Salary Assignment</p>
                {editingUser && (
                  <span className="text-xs font-mono text-blue-700 font-semibold">
                    Current Monthly Salary: {formatBDT(editingUser.basic_salary ?? 0)}
                  </span>
                )}
              </div>
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Monthly Salary (BDT)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    value={userForm.basicSalary}
                    onChange={(e) => setUserForm({ ...userForm, basicSalary: e.target.value })}
                    placeholder="e.g. 15000"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Joining Date</label>
                  <input
                    type="date"
                    value={userForm.joiningDate}
                    onChange={(e) => setUserForm({ ...userForm, joiningDate: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Employment Status</label>
                  <select
                    value={userForm.employmentStatus || 'active'}
                    onChange={(e) => setUserForm({ ...userForm, employmentStatus: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                    <option value="terminated">Terminated</option>
                    <option value="resigned">Resigned</option>
                  </select>
                </div>
              </div>
              {userForm.role !== 'teacher' && (
                <div className="grid sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Employee ID</label>
                    <input
                      type="text"
                      value={userForm.employeeCode}
                      onChange={(e) => setUserForm({ ...userForm, employeeCode: e.target.value })}
                      placeholder="Auto if blank"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
                    <input
                      type="text"
                      value={userForm.department}
                      onChange={(e) => setUserForm({ ...userForm, department: e.target.value })}
                      placeholder="e.g. Accounts / Administration"
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                    />
                  </div>
                  {userForm.role !== 'others' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Staff Designation (Optional)
                      </label>
                      <input
                        type="text"
                        value={userForm.designation}
                        onChange={(e) => setUserForm({ ...userForm, designation: e.target.value })}
                        placeholder="e.g. Senior Accountant"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                      />
                    </div>
                  )}
                </div>
              )}
              {editingUser &&
                userForm.basicSalary !== '' &&
                Number(userForm.basicSalary) !== Number(editingUser.basic_salary ?? 0) && (
                  <div className="grid sm:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Salary Change Effective Date *
                      </label>
                      <input
                        type="date"
                        required
                        value={userForm.salaryEffectiveDate}
                        onChange={(e) => setUserForm({ ...userForm, salaryEffectiveDate: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Salary Revision Reason
                      </label>
                      <input
                        type="text"
                        value={userForm.salaryChangeReason}
                        onChange={(e) => setUserForm({ ...userForm, salaryChangeReason: e.target.value })}
                        placeholder="e.g. Annual adjustment, promotion, contract revision"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                      />
                    </div>
                  </div>
                )}
            </div>
          )}

          {userForm.role === 'student' && (
            <div className="pt-3 border-t border-slate-100 space-y-3">
              <p className="text-xs font-semibold text-slate-800">Academic &amp; Admission Info</p>
              <div className="grid sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Class</label>
                  <select
                    value={userForm.classId ?? ''}
                    onChange={(e) => setUserForm({ ...userForm, classId: e.target.value, sectionId: '' })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">Select class</option>
                    {classes.map((c) => (
                      <option key={c.id} value={String(c.id)}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Section</label>
                  <select
                    value={userForm.sectionId ?? ''}
                    onChange={(e) => setUserForm({ ...userForm, sectionId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">None</option>
                    {sections
                      .filter((s) => String(s.class_id) === userForm.classId)
                      .map((s) => (
                        <option key={s.id} value={String(s.id)}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Permanent Student ID</label>
                  <input
                    type="text"
                    value={userForm.studentCode}
                    onChange={(e) => setUserForm({ ...userForm, studentCode: e.target.value })}
                    placeholder="Auto if blank"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Roll Number</label>
                  <input
                    type="text"
                    value={userForm.rollNumber}
                    onChange={(e) => setUserForm({ ...userForm, rollNumber: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Date of Birth</label>
                  <input
                    type="date"
                    value={userForm.dateOfBirth}
                    onChange={(e) => setUserForm({ ...userForm, dateOfBirth: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Gender</label>
                  <select
                    value={userForm.gender || 'Male'}
                    onChange={(e) => setUserForm({ ...userForm, gender: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Blood Group</label>
                  <input
                    type="text"
                    value={userForm.bloodGroup}
                    onChange={(e) => setUserForm({ ...userForm, bloodGroup: e.target.value })}
                    placeholder="O+ / A+"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Birth Reg No</label>
                  <input
                    type="text"
                    value={userForm.birthRegNo}
                    onChange={(e) => setUserForm({ ...userForm, birthRegNo: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              <p className="text-xs font-semibold text-slate-800 pt-1">Parents &amp; Guardian Details</p>
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Father Name</label>
                  <input
                    type="text"
                    value={userForm.fatherName}
                    onChange={(e) => setUserForm({ ...userForm, fatherName: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Mother Name</label>
                  <input
                    type="text"
                    value={userForm.motherName}
                    onChange={(e) => setUserForm({ ...userForm, motherName: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Guardian Phone</label>
                  <input
                    type="text"
                    value={userForm.guardianPhone}
                    onChange={(e) => setUserForm({ ...userForm, guardianPhone: e.target.value })}
                    placeholder="+880 1XXX-XXXXXX"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Present Address</label>
                  <input
                    type="text"
                    value={userForm.presentAddress}
                    onChange={(e) => setUserForm({ ...userForm, presentAddress: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Permanent Address</label>
                  <input
                    type="text"
                    value={userForm.permanentAddress}
                    onChange={(e) => setUserForm({ ...userForm, permanentAddress: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setUserModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60"
            >
              {saving ? 'Saving...' : editingUser ? 'Save Changes' : 'Create Account'}
            </button>
          </div>
        </form>
      </Modal>

      {/* User Details Modal */}
      <Modal
        open={Boolean(viewUserTarget)}
        onClose={() => setViewUserTarget(null)}
        title={`User Details: ${viewUserTarget?.full_name || ''}`}
        maxWidth="md"
      >
        {viewUserTarget && (
          <div className="space-y-4 text-xs">
            <div className="grid sm:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-md p-4">
              <div>
                <p className="text-slate-500">Full Name</p>
                <p className="font-semibold text-slate-900 mt-0.5">{viewUserTarget.full_name}</p>
              </div>
              <div>
                <p className="text-slate-500">Assigned Role</p>
                <p className="font-medium text-slate-900 mt-0.5">{viewUserTarget.role_display}</p>
              </div>
              <div>
                <p className="text-slate-500">Email Address</p>
                <p className="font-medium text-slate-900 mt-0.5">{viewUserTarget.email || '—'}</p>
              </div>
              <div>
                <p className="text-slate-500">Login User ID</p>
                <p className="font-mono font-semibold text-blue-700 mt-0.5">
                  {viewUserTarget.login_user_id || '—'}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Mobile Number</p>
                <p className="font-mono text-slate-900 mt-0.5">
                  {viewUserTarget.mobile || viewUserTarget.teacher_mobile || '—'}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Account Status</p>
                <div className="mt-0.5">
                  <StatusText status={viewUserTarget.status} />
                </div>
              </div>
              <div>
                <p className="text-slate-500">Created Date</p>
                <p className="font-mono text-slate-900 mt-0.5">
                  {viewUserTarget.created_at ? viewUserTarget.created_at.slice(0, 10) : '—'}
                </p>
              </div>
              {STAFF_ROLES.includes(viewUserTarget.role) && (
                <>
                  <div>
                    <p className="text-slate-500">Designation / Position</p>
                    <p className="font-medium text-slate-900 mt-0.5">
                      {viewUserTarget.designation || viewUserTarget.role_display || '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Joining Date</p>
                    <p className="font-mono text-slate-900 mt-0.5">
                      {viewUserTarget.joining_date || viewUserTarget.hire_date || '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Current Monthly Salary (BDT)</p>
                    <p className="font-mono font-semibold text-blue-700 mt-0.5">
                      {viewUserTarget.basic_salary !== undefined && viewUserTarget.basic_salary !== null
                        ? formatBDT(viewUserTarget.basic_salary)
                        : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Employment Status</p>
                    <div className="mt-0.5">
                      <StatusText status={viewUserTarget.employment_status || viewUserTarget.status} />
                    </div>
                  </div>
                  <div>
                    <p className="text-slate-500">Department</p>
                    <p className="font-medium text-slate-900 mt-0.5">{viewUserTarget.department || 'General'}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Initial Monthly Salary (BDT)</p>
                    <p className="font-mono text-slate-900 mt-0.5">
                      {viewUserTarget.initial_salary !== undefined && viewUserTarget.initial_salary !== null
                        ? formatBDT(viewUserTarget.initial_salary)
                        : viewUserTarget.basic_salary !== undefined && viewUserTarget.basic_salary !== null
                          ? formatBDT(viewUserTarget.basic_salary)
                          : '—'}
                    </p>
                  </div>
                </>
              )}
              {viewUserTarget.role === 'student' && (
                <>
                  <div>
                    <p className="text-slate-500">Student Code &amp; Class</p>
                    <p className="font-medium text-slate-900 mt-0.5">
                      {viewUserTarget.student_code || '—'} · {viewUserTarget.class_name || 'Unassigned'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Roll Number</p>
                    <p className="font-mono text-slate-900 mt-0.5">{viewUserTarget.roll_number || '—'}</p>
                  </div>
                </>
              )}
            </div>
            <div className="flex justify-end gap-2">
              {STAFF_ROLES.includes(viewUserTarget.role) && (
                <button
                  type="button"
                  onClick={() => {
                    const target = viewUserTarget;
                    setViewUserTarget(null);
                    setServiceBookUser(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md"
                >
                  <Briefcase className="w-3.5 h-3.5" />
                  <span>Open Service Book</span>
                </button>
              )}
              {viewUserTarget.role === 'student' && (
                <button
                  type="button"
                  onClick={() => {
                    const id = viewUserTarget.id;
                    setViewUserTarget(null);
                    openStudent360Profile(id);
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md"
                >
                  Open Student 360°
                </button>
              )}
              <button
                type="button"
                onClick={() => setViewUserTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Employee Service Book & Career History Modal */}
      <Modal
        open={Boolean(serviceBookUser)}
        onClose={() => setServiceBookUser(null)}
        title={serviceBookUser ? `Service Book — ${serviceBookUser.full_name}` : 'Employee Service Book'}
        description={
          serviceBookUser
            ? `${serviceBookUser.designation || serviceBookUser.role_display}${serviceBookUser.employee_code ? ` · ${serviceBookUser.employee_code}` : ''}`
            : undefined
        }
        maxWidth="2xl"
      >
        {serviceBookUser && (
          <EmployeeServiceBook
            userId={serviceBookUser.id}
            mode={canManageAcademic ? 'admin' : 'read-only'}
            onUpdated={loadData}
          />
        )}
      </Modal>

      {/* Student 360° Full Profile, Print & PDF Download Modal */}
      <StudentProfileModal
        profile={student360}
        onClose={() => setStudent360(null)}
        institutionName={user?.organizationName || 'Educational Institution'}
        institutionLogoUrl={logoUrl}
        canViewAudit={canManageAcademic}
        canManagePassword={canManageAcademic}
        onStudentPasswordUpdated={(newPassword) => {
          setStudent360((prev) =>
            prev
              ? {
                  ...prev,
                  student: {
                    ...prev.student,
                    portal_password: newPassword,
                    password_changed_by_student: 0,
                  },
                }
              : null
          );
        }}
      />

      {/* Reset Account Password Modal */}
      <Modal open={Boolean(resetPwTarget)} onClose={() => setResetPwTarget(null)} title="Reset Account Password" maxWidth="sm">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!resetPwTarget) return;
            setSaving(true);
            try {
              await apiFetch(`/api/org/users/${resetPwTarget.id}/reset-password`, {
                method: 'POST',
                body: JSON.stringify({ newPassword: resetPwVal }),
              });
              addToast('success', 'Password reset');
              setResetPwTarget(null);
            } catch (err) {
              addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-4"
        >
          <p className="text-xs text-slate-600">Set new password for {resetPwTarget?.full_name}.</p>
          <input
            type="password"
            required
            minLength={8}
            value={resetPwVal}
            onChange={(e) => setResetPwVal(e.target.value)}
            placeholder="Min 8 chars"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setResetPwTarget(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-md">
              Reset
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Confirmations */}
      <ConfirmDialog
        open={Boolean(deleteSectionTarget)}
        onClose={() => setDeleteSectionTarget(null)}
        onConfirm={async () => {
          if (!deleteSectionTarget) return;
          setSaving(true);
          try {
            await apiFetch(`/api/org/sections/${deleteSectionTarget.id}`, { method: 'DELETE' });
            addToast('success', 'Section deleted');
            setDeleteSectionTarget(null);
            await loadData();
          } catch (err) {
            addToast('error', 'Delete failed', err instanceof ApiError ? err.message : undefined);
          } finally {
            setSaving(false);
          }
        }}
        title="Delete Section"
        message={`Delete section "${deleteSectionTarget?.name}" from ${deleteSectionTarget?.class_name || 'this class'}?`}
        confirmLabel="Delete"
        destructive
        loading={saving}
      />

      <ConfirmDialog
        open={Boolean(deleteSubjectTarget)}
        onClose={() => setDeleteSubjectTarget(null)}
        onConfirm={async () => {
          if (!deleteSubjectTarget) return;
          setSaving(true);
          try {
            await apiFetch(`/api/org/subjects/${deleteSubjectTarget.id}`, { method: 'DELETE' });
            addToast('success', 'Subject deleted');
            setDeleteSubjectTarget(null);
            await loadData();
          } catch (err) {
            addToast('error', 'Delete failed', err instanceof ApiError ? err.message : undefined);
          } finally {
            setSaving(false);
          }
        }}
        title="Delete Subject"
        message={`Delete subject "${deleteSubjectTarget?.name} (${deleteSubjectTarget?.code})"?`}
        confirmLabel="Delete"
        destructive
        loading={saving}
      />

      <ConfirmDialog
        open={Boolean(deleteAssignTarget)}
        onClose={() => setDeleteAssignTarget(null)}
        onConfirm={async () => {
          if (!deleteAssignTarget) return;
          setSaving(true);
          try {
            await apiFetch(`/api/org/class-subjects/${deleteAssignTarget.id}`, { method: 'DELETE' });
            addToast('success', 'Assignment removed');
            setDeleteAssignTarget(null);
            await loadData();
          } catch (err) {
            addToast('error', 'Delete failed', err instanceof ApiError ? err.message : undefined);
          } finally {
            setSaving(false);
          }
        }}
        title="Remove Teacher Assignment"
        message={`Remove ${deleteAssignTarget?.subject_name} assignment from ${deleteAssignTarget?.class_name}?`}
        confirmLabel="Remove"
        destructive
        loading={saving}
      />

      <ConfirmDialog
        open={Boolean(deleteUserTarget)}
        onClose={() => setDeleteUserTarget(null)}
        onConfirm={async () => {
          if (!deleteUserTarget) return;
          setSaving(true);
          try {
            await apiFetch(`/api/org/users/${deleteUserTarget.id}`, { method: 'DELETE' });
            addToast('success', 'User removed');
            setDeleteUserTarget(null);
            await loadData();
          } catch (err) {
            addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
          } finally {
            setSaving(false);
          }
        }}
        title="Remove User Account"
        message={`Remove ${deleteUserTarget?.full_name} from your institution?`}
        confirmLabel="Remove"
        destructive
        loading={saving}
      />

      {/* Bulk CSV Modals */}
      <BulkImportModal
        open={bulkClassesOpen}
        onClose={() => setBulkClassesOpen(false)}
        title="Bulk Import Classes"
        description="Create or update multiple classes using a CSV spreadsheet."
        endpoint="/api/org/bulk/import-classes"
        templateFilename="classes-import-template.csv"
        templateHeaders={['name', 'code', 'grade_level', 'class_order', 'capacity', 'schedule', 'room']}
        sampleRow={['Class 7', 'CLS-07', 'Secondary', '7', '60', 'Sun-Thu 08:30-13:30', 'Room 204']}
        onSuccess={loadData}
      />

      <BulkImportModal
        open={bulkSubjectsOpen}
        onClose={() => setBulkSubjectsOpen(false)}
        title="Bulk Import Subjects"
        description="Add or update multiple subjects in your institution catalog."
        endpoint="/api/org/bulk/import-subjects"
        templateFilename="subjects-import-template.csv"
        templateHeaders={['name', 'code', 'default_full_marks', 'default_pass_marks']}
        sampleRow={['Physics', 'PHY-101', '100', '33']}
        onSuccess={loadData}
      />

      <BulkImportModal
        open={bulkUsersOpen}
        onClose={() => setBulkUsersOpen(false)}
        title={bulkLockKind ? 'Bulk Import Student Admissions' : 'Bulk Import Teachers & Staff'}
        description={
          bulkLockKind
            ? 'Import multiple student admissions in a single CSV upload. Plan user seat limits apply.'
            : 'Import multiple teacher or staff accounts in a single CSV upload. Plan user seat limits apply.'
        }
        endpoint="/api/org/bulk/import-users"
        templateFilename={bulkUserKind === 'student' ? 'students-import-template.csv' : 'teachers-import-template.csv'}
        templateHeaders={
          bulkUserKind === 'student'
            ? [
                'full_name',
                'email',
                'password',
                'class_code',
                'section_name',
                'roll_number',
                'gender',
                'guardian_name',
                'guardian_phone',
                'present_address',
              ]
            : ['full_name', 'email', 'password', 'role', 'employee_code', 'designation', 'department', 'mobile']
        }
        sampleRow={
          bulkUserKind === 'student'
            ? [
                'Nusrat Jahan',
                'nusrat.st@school.edu.bd',
                'Student123',
                classes[0]?.code || 'CLS-06',
                'A',
                '12',
                'Female',
                'Kamal Hossain',
                '01711000222',
                'Dhaka',
              ]
            : [
                'Tariqul Islam',
                'tariqul.t@school.edu.bd',
                'Teacher123',
                'teacher',
                'EMP-102',
                'Senior Lecturer',
                'Science',
                '01811000333',
              ]
        }
        extraPayload={{ kind: bulkUserKind }}
        extraContent={
          bulkLockKind ? undefined : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-slate-700">Import Type:</span>
              {(['teacher', 'staff'] as const)
                .filter((k) => k === 'teacher' || isOwnerOrAdmin)
                .map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setBulkUserKind(k)}
                    className={`px-3 py-1 text-xs font-medium rounded border transition-colors capitalize ${
                      bulkUserKind === k
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {k === 'staff' ? 'Admin / Accountant Staff' : 'Teachers'}
                  </button>
                ))}
            </div>
          )
        }
        onSuccess={loadData}
      />

      {/* Generated Staff / Account Login Credentials Modal (Copyable & Printable) */}
      {generatedCredentials && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto print:static print:bg-white print:p-0"
          onClick={(e) => {
            if (e.target === e.currentTarget) setGeneratedCredentials(null);
          }}
        >
          <div
            id="print-report-root"
            className="bg-white w-full max-w-lg rounded-lg border border-slate-200 shadow-xl overflow-hidden print:shadow-none print:border print:border-slate-300"
          >
            <div className="no-print flex items-center justify-between px-5 py-3.5 border-b border-slate-200 bg-slate-50">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-blue-700" />
                <h2 className="text-sm font-semibold text-slate-900">
                  {generatedCredentials.studentCode ? 'Student Login Credentials' : 'Staff Login Credentials'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setGeneratedCredentials(null)}
                className="p-1 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
                aria-label="Close credentials modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="border-b border-slate-200 pb-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  {generatedCredentials.organizationName || user?.organizationName || 'Educational Institution'}
                </p>
                <h3 className="text-base font-bold text-slate-900 mt-0.5">
                  {generatedCredentials.studentCode ? 'Student Portal Access Slip' : 'Staff Portal Access Slip'}
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  Share or copy these login credentials. The staff member can sign in with this User ID (or email) and generated password.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-md p-4">
                <div>
                  <span className="text-[11px] text-slate-500 block">Full Name</span>
                  <span className="font-semibold text-slate-900">{generatedCredentials.fullName}</span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">
                    {generatedCredentials.studentCode ? 'Class' : 'Assigned Role'}
                  </span>
                  <span className="font-semibold text-slate-900">
                    {generatedCredentials.studentCode
                      ? generatedCredentials.className || 'Assigned'
                      : generatedCredentials.roleDisplay || generatedCredentials.role || 'Staff'}
                  </span>
                </div>
                {generatedCredentials.employeeCode && (
                  <div>
                    <span className="text-[11px] text-slate-500 block">Employee Code</span>
                    <span className="font-mono font-semibold text-slate-900">{generatedCredentials.employeeCode}</span>
                  </div>
                )}
                {generatedCredentials.email && (
                  <div>
                    <span className="text-[11px] text-slate-500 block">Email Address</span>
                    <span className="font-medium text-slate-900 break-all">{generatedCredentials.email}</span>
                  </div>
                )}
                {generatedCredentials.studentCode && (
                  <div>
                    <span className="text-[11px] text-slate-500 block">Numeric Student ID</span>
                    <span className="font-mono font-semibold text-slate-900">{generatedCredentials.studentCode}</span>
                  </div>
                )}
                {generatedCredentials.admissionNumber && (
                  <div>
                    <span className="text-[11px] text-slate-500 block">Admission Number</span>
                    <span className="font-mono font-semibold text-slate-900">{generatedCredentials.admissionNumber}</span>
                  </div>
                )}

                <div className="col-span-2 pt-2 border-t border-slate-200 flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[11px] text-slate-500 block">Login User ID</span>
                    <span className="text-base font-mono font-bold text-blue-700 tracking-wide">
                      {generatedCredentials.loginUserId}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(generatedCredentials.loginUserId);
                        addToast('success', 'User ID copied');
                      } catch {
                        addToast('error', 'Clipboard unavailable');
                      }
                    }}
                    className="no-print inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    <span>Copy ID</span>
                  </button>
                </div>

                <div className="col-span-2 flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[11px] text-slate-500 block">Generated Password</span>
                    <span className="text-base font-mono font-bold text-slate-900 tracking-wide">
                      {generatedCredentials.temporaryPassword}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(generatedCredentials.temporaryPassword);
                        addToast('success', 'Password copied');
                      } catch {
                        addToast('error', 'Clipboard unavailable');
                      }
                    }}
                    className="no-print inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    <span>Copy Password</span>
                  </button>
                </div>
              </div>

              <div className="no-print flex flex-wrap items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleCopyCredentials}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                >
                  {copiedCreds ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedCreds ? 'Copied' : 'Copy Credentials'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    printReportContent({
                      onFallbackPdf: () =>
                        downloadCredentialsSlipPdf({
                          organizationName:
                            generatedCredentials.organizationName || user?.organizationName || 'Educational Institution',
                          title: generatedCredentials.studentCode
                            ? 'Student Portal Access Slip'
                            : 'Staff Portal Access Slip',
                          subtitle:
                            'Share or copy these login credentials. Sign in with this User ID (or email) and generated password.',
                          fullName: generatedCredentials.fullName,
                          roleOrClassLabel: generatedCredentials.studentCode ? 'Class' : 'Assigned Role',
                          roleOrClassValue: generatedCredentials.studentCode
                            ? generatedCredentials.className || 'Assigned'
                            : generatedCredentials.roleDisplay || generatedCredentials.role || 'Staff',
                          studentCode: generatedCredentials.studentCode,
                          admissionNumber: generatedCredentials.admissionNumber,
                          employeeCode: generatedCredentials.employeeCode,
                          email: generatedCredentials.email,
                          loginUserId: generatedCredentials.loginUserId,
                          temporaryPassword: generatedCredentials.temporaryPassword,
                        }),
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print Slip</span>
                </button>
                <button
                  type="button"
                  onClick={() => setGeneratedCredentials(null)}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
