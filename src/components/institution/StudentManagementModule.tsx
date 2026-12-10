'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Award,
  Calendar,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileText,
  Filter,
  GraduationCap,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  UserMinus,
  Users,
  UserX,
  X,
} from 'lucide-react';
import { StudentImportModal } from './StudentImportModal';
import { StudentPdfReportModal } from './StudentPdfReportModal';
import { StudentProfileModal, type StudentProfileData } from './StudentProfileModal';
import { ConfirmDialog, Modal } from '../ui/Modal';
import { StatusText } from '../ui/StatusText';
import { useAuth } from '../../context/AuthContext';
import { useUiConfig } from '../../context/ThemeUiContext';
import { ApiError, apiFetch } from '../../lib/api';
import { exportToCsv, type CsvColumnDef } from '../../lib/csv';
import { exportToExcelXls } from '../../lib/excel';
import { downloadCredentialsSlipPdf } from '../../lib/pdf';
import { printReportContent } from '../../lib/print';
import type {
  AcademicSessionRecord,
  ClassRecord,
  PlatformUserRecord,
  SectionRecord,
  StudentConfig,
  StudentDashboardStats,
  StudentDocumentItem,
  StudentDropdownOptionsPayload,
} from '../../types/index';

interface StudentFormState {
  fullName: string;
  fullNameEn: string;
  email: string;
  password: string;
  mobile: string;
  classId: string;
  sectionId: string;
  sessionId: string;
  groupName: string;
  shiftName: string;
  academicStatus: string;
  studentCode: string;
  admissionNumber: string;
  rollNumber: string;
  dateOfBirth: string;
  gender: string;
  bloodGroup: string;
  religion: string;
  nationality: string;
  birthRegNo: string;
  previousInstitution: string;
  fatherName: string;
  fatherMobile: string;
  motherName: string;
  motherMobile: string;
  guardianName: string;
  guardianRelation: string;
  guardianPhone: string;
  guardianEmail: string;
  guardianAddress: string;
  presentAddress: string;
  permanentAddress: string;
  district: string;
  upazila: string;
  villageArea: string;
  emergencyContact: string;
  notes: string;
  remarks: string;
  admissionDate: string;
  admissionStatus: string;
  photoUrl: string;
  documentsJson: string;
}

interface StudentCredentialsPreview {
  userId?: number;
  loginUserId: string;
  temporaryPassword: string;
  studentCode: string;
  admissionNumber: string;
  fullName: string;
  organizationName: string;
  className: string;
}

function isSafeImageSrc(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  return (
    /^https?:\/\//i.test(trimmed) ||
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed) ||
    trimmed.startsWith('/')
  );
}

function createClientReadablePassword(length = 10): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const all = `${upper}${lower}${digits}`;
  const randomByte = (max: number) => {
    const arr = new Uint32Array(1);
    window.crypto.getRandomValues(arr);
    return arr[0] % max;
  };
  const chars = [
    upper[randomByte(upper.length)],
    lower[randomByte(lower.length)],
    digits[randomByte(digits.length)],
  ];
  while (chars.length < Math.max(8, length)) {
    chars.push(all[randomByte(all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomByte(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

const DEFAULT_STATS: StudentDashboardStats = {
  totalStudents: 0,
  activeStudents: 0,
  inactiveStudents: 0,
  newAdmissions: 0,
  maleStudents: 0,
  femaleStudents: 0,
  transferredStudents: 0,
  totalGuardians: 0,
  graduatedStudents: 0,
  pendingAdmissions: 0,
};

function createEmptyStudentForm(defaultAdmissionStatus = 'approved', defaultSessionId = ''): StudentFormState {
  return {
    fullName: '',
    fullNameEn: '',
    email: '',
    password: '',
    mobile: '',
    classId: '',
    sectionId: '',
    sessionId: defaultSessionId,
    groupName: '',
    shiftName: '',
    academicStatus: 'active',
    studentCode: '',
    admissionNumber: '',
    rollNumber: '',
    dateOfBirth: '',
    gender: '',
    bloodGroup: '',
    religion: '',
    nationality: 'Bangladeshi',
    birthRegNo: '',
    previousInstitution: '',
    fatherName: '',
    fatherMobile: '',
    motherName: '',
    motherMobile: '',
    guardianName: '',
    guardianRelation: 'Father',
    guardianPhone: '',
    guardianEmail: '',
    guardianAddress: '',
    presentAddress: '',
    permanentAddress: '',
    district: '',
    upazila: '',
    villageArea: '',
    emergencyContact: '',
    notes: '',
    remarks: '',
    admissionDate: new Date().toISOString().slice(0, 10),
    admissionStatus: defaultAdmissionStatus,
    photoUrl: '',
    documentsJson: '[]',
  };
}

function parseDocuments(raw: string | undefined): StudentDocumentItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function StudentManagementModule() {
  const { user, addToast } = useAuth();
  const { logoUrl } = useUiConfig();

  const [loading, setLoading] = useState(true);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Database-driven dashboard & table state
  const [stats, setStats] = useState<StudentDashboardStats>(DEFAULT_STATS);
  const [students, setStudents] = useState<PlatformUserRecord[]>([]);

  // Database-driven dropdown options
  const [sessions, setSessions] = useState<AcademicSessionRecord[]>([]);
  const [allActiveClasses, setAllActiveClasses] = useState<ClassRecord[]>([]);
  const [filterClasses, setFilterClasses] = useState<ClassRecord[]>([]);
  const [filterSections, setFilterSections] = useState<SectionRecord[]>([]);
  const [loadingFilterClasses, setLoadingFilterClasses] = useState(false);
  const [loadingFilterSections, setLoadingFilterSections] = useState(false);

  const [formClasses, setFormClasses] = useState<ClassRecord[]>([]);
  const [formSections, setFormSections] = useState<SectionRecord[]>([]);
  const [loadingFormClasses, setLoadingFormClasses] = useState(false);
  const [loadingFormSections, setLoadingFormSections] = useState(false);
  const [formDropdownError, setFormDropdownError] = useState<string | null>(null);

  const [changeClasses, setChangeClasses] = useState<ClassRecord[]>([]);
  const [changeSections, setChangeSections] = useState<SectionRecord[]>([]);
  const [loadingChangeSections, setLoadingChangeSections] = useState(false);

  const [availableGroups, setAvailableGroups] = useState<string[]>([]);
  const [availableShifts, setAvailableShifts] = useState<string[]>([]);
  const [enableGroups, setEnableGroups] = useState(false);
  const [enableShifts, setEnableShifts] = useState(false);
  const [genderOptions, setGenderOptions] = useState<string[]>([]);
  const [bloodGroupOptions, setBloodGroupOptions] = useState<string[]>([]);
  const [studentStatusOptions, setStudentStatusOptions] = useState<Array<{ value: string; label: string }>>([]);
  const [admissionStatusOptions, setAdmissionStatusOptions] = useState<Array<{ value: string; label: string }>>([]);

  const [studentConfig, setStudentConfig] = useState<StudentConfig>({
    studentIdPrefix: '',
    admissionNumberPrefix: 'ADM-',
    defaultAdmissionStatus: 'approved',
    requiredFields: ['fullName', 'classId'],
    requiredDocuments: ['Birth Certificate'],
    enableGroups: false,
    availableGroups: [],
    enableShifts: false,
    availableShifts: [],
  });
  const [groupsText, setGroupsText] = useState('');
  const [shiftsText, setShiftsText] = useState('');

  // Filtering state
  const [searchQuery, setSearchQuery] = useState('');
  const [sessionFilter, setSessionFilter] = useState('all');
  const [classFilter, setClassFilter] = useState('all');
  const [sectionFilter, setSectionFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [admissionStatusFilter, setAdmissionStatusFilter] = useState('all');
  const [genderFilter, setGenderFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [kpiFilterActive, setKpiFilterActive] = useState<string | null>(null);

  // Column visibility (showing all required columns by default)
  const [visibleColumns, setVisibleColumns] = useState<Record<string, boolean>>({
    photo: true,
    studentCode: true,
    loginUserId: true,
    admissionNumber: true,
    name: true,
    className: true,
    sectionName: true,
    rollNumber: true,
    gender: true,
    guardianName: true,
    guardianPhone: true,
    session: true,
    admissionDate: true,
    status: true,
    admissionStatus: true,
  });
  const [showColumnConfig, setShowColumnConfig] = useState(false);

  // Selection
  const [selectedStudentIds, setSelectedStudentIds] = useState<number[]>([]);

  // Modals
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [pdfReportModalOpen, setPdfReportModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [studentModalOpen, setStudentModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<PlatformUserRecord | null>(null);
  const [generatingCodes, setGeneratingCodes] = useState(false);
  const [loginUserIdPreview, setLoginUserIdPreview] = useState('');
  const [showPasswordInput, setShowPasswordInput] = useState(false);
  const [passwordEdited, setPasswordEdited] = useState(false);
  const [generatedCredentials, setGeneratedCredentials] = useState<StudentCredentialsPreview | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);

  // 360 Profile modal
  const [student360, setStudent360] = useState<StudentProfileData | null>(null);

  // Action Modals
  const [admissionUpdateTarget, setAdmissionUpdateTarget] = useState<PlatformUserRecord | null>(null);
  const [admissionStatusVal, setAdmissionStatusVal] = useState('approved');
  const [classChangeTarget, setClassChangeTarget] = useState<PlatformUserRecord | null>(null);
  const [newClassId, setNewClassId] = useState('');
  const [newSectionId, setNewSectionId] = useState('');
  const [newRollNumber, setNewRollNumber] = useState('');

  const [archiveTarget, setArchiveTarget] = useState<PlatformUserRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PlatformUserRecord | null>(null);

  // Student Form State & Document Draft
  const [studentForm, setStudentForm] = useState<StudentFormState>(() => createEmptyStudentForm());
  const [docNameInput, setDocNameInput] = useState('');

  const loadDropdownOptions = useCallback(async () => {
    try {
      const payload = await apiFetch<StudentDropdownOptionsPayload>('/api/org/students/dropdown-options');
      setSessions(payload.sessions || []);
      setAllActiveClasses(payload.classes || []);
      setFilterClasses(payload.classes || []);
      setChangeClasses(payload.classes || []);
      setAvailableGroups(payload.groups || []);
      setAvailableShifts(payload.shifts || []);
      setEnableGroups(Boolean(payload.enableGroups));
      setEnableShifts(Boolean(payload.enableShifts));
      setGenderOptions(payload.genders || []);
      setBloodGroupOptions(payload.bloodGroups || []);
      setStudentStatusOptions(payload.studentStatuses || []);
      setAdmissionStatusOptions(payload.admissionStatuses || []);
      if (payload.studentConfig) {
        setStudentConfig(payload.studentConfig);
        setGroupsText((payload.studentConfig.availableGroups || []).join(', '));
        setShiftsText((payload.studentConfig.availableShifts || []).join(', '));
      }
    } catch (err: unknown) {
      addToast('error', 'Failed to load academic dropdown options', err instanceof ApiError ? err.message : undefined);
    }
  }, [addToast]);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setDashboardError(null);
    try {
      const qs = new URLSearchParams();
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);
      if (sessionFilter !== 'all') qs.set('sessionId', sessionFilter);
      if (classFilter !== 'all') qs.set('classId', classFilter);
      if (sectionFilter !== 'all') qs.set('sectionId', sectionFilter);
      if (genderFilter !== 'all') qs.set('gender', genderFilter);
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (admissionStatusFilter !== 'all') qs.set('admissionStatus', admissionStatusFilter);
      if (searchQuery.trim()) qs.set('search', searchQuery.trim());

      const res = await apiFetch<{ stats: StudentDashboardStats; students: PlatformUserRecord[] }>(
        `/api/org/students/dashboard?${qs.toString()}`
      );
      setStats(res.stats || DEFAULT_STATS);
      setStudents(res.students || []);
    } catch (err: unknown) {
      const msg = err instanceof ApiError ? err.message : 'Unable to load student dashboard data.';
      setDashboardError(msg);
      addToast('error', 'Failed to load student dashboard', msg);
    } finally {
      setLoading(false);
    }
  }, [
    addToast,
    dateFrom,
    dateTo,
    sessionFilter,
    classFilter,
    sectionFilter,
    genderFilter,
    statusFilter,
    admissionStatusFilter,
    searchQuery,
  ]);

  const loadFilterClasses = useCallback(async () => {
    setLoadingFilterClasses(true);
    try {
      const qs = new URLSearchParams({ status: 'active' });
      if (sessionFilter !== 'all') qs.set('sessionId', sessionFilter);
      const res = await apiFetch<{ classes: ClassRecord[] }>(`/api/org/classes?${qs.toString()}`);
      setFilterClasses(res.classes || []);
    } catch {
      setFilterClasses([]);
    } finally {
      setLoadingFilterClasses(false);
    }
  }, [sessionFilter]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadDropdownOptions(), loadFilterClasses(), loadDashboard()]);
  }, [loadDropdownOptions, loadFilterClasses, loadDashboard]);

  useEffect(() => {
    loadDropdownOptions();
  }, [loadDropdownOptions]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  // Cascading Filter Dropdowns: Academic Year -> Classes
  useEffect(() => {
    loadFilterClasses();
  }, [loadFilterClasses]);

  // Cascading Filter Dropdowns: Class -> Sections
  useEffect(() => {
    let active = true;
    if (classFilter === 'all') {
      setFilterSections([]);
      return;
    }
    const fetchSectionsForFilter = async () => {
      setLoadingFilterSections(true);
      try {
        const res = await apiFetch<{ sections: SectionRecord[] }>(`/api/org/sections?classId=${encodeURIComponent(classFilter)}`);
        if (active) setFilterSections(res.sections || []);
      } catch {
        if (active) setFilterSections([]);
      } finally {
        if (active) setLoadingFilterSections(false);
      }
    };
    fetchSectionsForFilter();
    return () => {
      active = false;
    };
  }, [classFilter]);

  // Cascading Form Dropdowns: Academic Year -> Classes
  useEffect(() => {
    if (!studentModalOpen) return;
    if (!studentForm.sessionId) {
      setFormClasses([]);
      return;
    }
    let active = true;
    const fetchFormClasses = async () => {
      setLoadingFormClasses(true);
      setFormDropdownError(null);
      try {
        const res = await apiFetch<{ classes: ClassRecord[] }>(
          `/api/org/classes?status=active&sessionId=${encodeURIComponent(studentForm.sessionId)}`
        );
        if (active) setFormClasses(res.classes || []);
      } catch (err) {
        if (active) {
          setFormClasses([]);
          setFormDropdownError(err instanceof ApiError ? err.message : 'Failed to load classes for selected academic year.');
        }
      } finally {
        if (active) setLoadingFormClasses(false);
      }
    };
    fetchFormClasses();
    return () => {
      active = false;
    };
  }, [studentModalOpen, studentForm.sessionId]);

  // Cascading Form Dropdowns: Class -> Sections
  useEffect(() => {
    if (!studentModalOpen) return;
    if (!studentForm.classId) {
      setFormSections([]);
      return;
    }
    let active = true;
    const fetchFormSections = async () => {
      setLoadingFormSections(true);
      setFormDropdownError(null);
      try {
        const res = await apiFetch<{ sections: SectionRecord[] }>(
          `/api/org/sections?classId=${encodeURIComponent(studentForm.classId)}`
        );
        if (active) setFormSections(res.sections || []);
      } catch (err) {
        if (active) {
          setFormSections([]);
          setFormDropdownError(err instanceof ApiError ? err.message : 'Failed to load sections for selected class.');
        }
      } finally {
        if (active) setLoadingFormSections(false);
      }
    };
    fetchFormSections();
    return () => {
      active = false;
    };
  }, [studentModalOpen, studentForm.classId]);

  // Cascading Change Class Modal: Class -> Sections
  useEffect(() => {
    if (!classChangeTarget || !newClassId) {
      setChangeSections([]);
      return;
    }
    let active = true;
    const fetchChangeSections = async () => {
      setLoadingChangeSections(true);
      try {
        const res = await apiFetch<{ sections: SectionRecord[] }>(`/api/org/sections?classId=${encodeURIComponent(newClassId)}`);
        if (active) setChangeSections(res.sections || []);
      } catch {
        if (active) setChangeSections([]);
      } finally {
        if (active) setLoadingChangeSections(false);
      }
    };
    fetchChangeSections();
    return () => {
      active = false;
    };
  }, [classChangeTarget, newClassId]);

  // Handle New Admissions & Total Guardians KPI local highlights
  const displayedStudents = useMemo(() => {
    if (kpiFilterActive === 'guardians') {
      return students.filter((s) =>
        Boolean(
          (s.guardian_name || '').trim() ||
            (s.guardian_phone || '').trim() ||
            (s.guardian_email || '').trim() ||
            (s.father_name || '').trim() ||
            (s.father_mobile || '').trim()
        )
      );
    }
    if (kpiFilterActive !== 'new') return students;
    if (dateFrom || dateTo) return students;
    const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    return students.filter((s) => (s.admission_date || s.created_at?.slice(0, 10) || '') >= cutoff);
  }, [students, kpiFilterActive, dateFrom, dateTo]);

  const handleKpiClick = (key: string) => {
    if (kpiFilterActive === key || key === 'all') {
      setKpiFilterActive(null);
      setStatusFilter('all');
      setGenderFilter('all');
      return;
    }
    setKpiFilterActive(key);
    if (key === 'active') {
      setStatusFilter('active');
      setGenderFilter('all');
    } else if (key === 'inactive') {
      setStatusFilter('inactive');
      setGenderFilter('all');
    } else if (key === 'transferred') {
      setStatusFilter('transferred');
      setGenderFilter('all');
    } else if (key === 'guardians') {
      setStatusFilter('all');
      setGenderFilter('all');
    } else if (key === 'male') {
      setStatusFilter('all');
      setGenderFilter('Male');
    } else if (key === 'female') {
      setStatusFilter('all');
      setGenderFilter('Female');
    } else if (key === 'new') {
      setStatusFilter('all');
      setGenderFilter('all');
    }
  };

  const resetAllFilters = () => {
    setSearchQuery('');
    setSessionFilter('all');
    setClassFilter('all');
    setSectionFilter('all');
    setStatusFilter('all');
    setAdmissionStatusFilter('all');
    setGenderFilter('all');
    setDateFrom('');
    setDateTo('');
    setKpiFilterActive(null);
  };

  const handleGenerateNextCodes = async () => {
    setGeneratingCodes(true);
    try {
      const res = await apiFetch<{
        studentCode: string;
        admissionNumber: string;
        loginUserId?: string;
        temporaryPassword?: string;
      }>('/api/org/students/next-codes');
      setStudentForm((prev) => ({
        ...prev,
        studentCode: String(res.studentCode || '').replace(/\D+/g, ''),
        admissionNumber: res.admissionNumber,
        password: !editingStudent ? (res.temporaryPassword || prev.password || createClientReadablePassword(10)) : prev.password,
      }));
      if (res.loginUserId) setLoginUserIdPreview(res.loginUserId);
      if (!editingStudent && res.temporaryPassword) {
        setPasswordEdited(true);
      }
    } catch (err: unknown) {
      addToast('error', 'Failed to generate codes', err instanceof ApiError ? err.message : undefined);
    } finally {
      setGeneratingCodes(false);
    }
  };

  const openNewStudentModal = async () => {
    setEditingStudent(null);
    setFormDropdownError(null);
    setLoginUserIdPreview('');
    setPasswordEdited(false);
    setShowPasswordInput(true);
    const activeSession = sessions.find((s) => s.status === 'active') || sessions[0];
    const defaultSessionId = activeSession ? String(activeSession.id) : '';
    const baseForm = createEmptyStudentForm(studentConfig.defaultAdmissionStatus || 'approved', defaultSessionId);
    if (genderOptions.length > 0) baseForm.gender = genderOptions[0];
    if (studentStatusOptions.length > 0) baseForm.academicStatus = studentStatusOptions[0].value;
    baseForm.password = createClientReadablePassword(10);
    setStudentForm(baseForm);
    setDocNameInput('');
    setStudentModalOpen(true);

    try {
      setGeneratingCodes(true);
      const codes = await apiFetch<{
        studentCode: string;
        admissionNumber: string;
        loginUserId?: string;
        temporaryPassword?: string;
      }>('/api/org/students/next-codes');
      setStudentForm((prev) => ({
        ...prev,
        studentCode: String(codes.studentCode || '').replace(/\D+/g, ''),
        admissionNumber: codes.admissionNumber,
        password: codes.temporaryPassword || prev.password || createClientReadablePassword(10),
      }));
      setLoginUserIdPreview(codes.loginUserId || '');
    } catch {
      // Fallback handled cleanly
    } finally {
      setGeneratingCodes(false);
    }
  };

  const openEditStudentModal = (st: PlatformUserRecord) => {
    setEditingStudent(st);
    setFormDropdownError(null);
    setLoginUserIdPreview(st.login_user_id || '');
    setPasswordEdited(false);
    setShowPasswordInput(false);
    const activeSession = sessions.find((s) => s.status === 'active') || sessions[0];
    const effectiveClassId = st.current_class_id ?? st.class_id;
    const effectiveSectionId = st.current_section_id ?? st.section_id;
    const effectiveSessionId = st.current_session_id ?? st.session_id;
    const effectiveRoll = st.current_roll_number ?? st.roll_number ?? '';
    const effectiveAcademicStatus = st.current_academic_status ?? st.academic_status ?? (st.status === 'inactive' ? 'inactive' : 'active');
    setStudentForm({
      fullName: st.full_name || '',
      fullNameEn: st.full_name_en || '',
      email: st.email || '',
      password: st.portal_password || '',
      mobile: st.mobile || '',
      classId: effectiveClassId ? String(effectiveClassId) : '',
      sectionId: effectiveSectionId ? String(effectiveSectionId) : '',
      sessionId: effectiveSessionId ? String(effectiveSessionId) : activeSession ? String(activeSession.id) : '',
      groupName: st.group_name || '',
      shiftName: st.shift_name || '',
      academicStatus: effectiveAcademicStatus,
      studentCode: (st.student_code || '').replace(/\D+/g, ''),
      admissionNumber: st.admission_number || '',
      rollNumber: effectiveRoll,
      dateOfBirth: st.date_of_birth || '',
      gender: st.gender || genderOptions[0] || '',
      bloodGroup: st.blood_group || '',
      religion: st.religion || '',
      nationality: st.nationality || 'Bangladeshi',
      birthRegNo: st.birth_reg_no || '',
      previousInstitution: st.previous_institution || '',
      fatherName: st.father_name || '',
      fatherMobile: st.father_mobile || '',
      motherName: st.mother_name || '',
      motherMobile: st.mother_mobile || '',
      guardianName: st.guardian_name || '',
      guardianRelation: st.guardian_relation || 'Father',
      guardianPhone: st.guardian_phone || '',
      guardianEmail: st.guardian_email || '',
      guardianAddress: st.guardian_address || '',
      presentAddress: st.present_address || '',
      permanentAddress: st.permanent_address || '',
      district: st.district || '',
      upazila: st.upazila || '',
      villageArea: st.village_area || '',
      emergencyContact: st.emergency_contact || '',
      notes: st.notes || '',
      remarks: st.remarks || '',
      admissionDate: st.admission_date || st.created_at?.slice(0, 10) || new Date().toISOString().slice(0, 10),
      admissionStatus: st.admission_status || 'approved',
      photoUrl: st.photo_url || '',
      documentsJson: st.documents_json || '[]',
    });
    setDocNameInput('');
    setStudentModalOpen(true);
  };

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'];
    if (!allowed.includes(file.type.toLowerCase())) {
      addToast('error', 'Unsupported Photo Format', 'Please upload a PNG, JPG, WebP, or GIF image.');
      return;
    }
    if (file.size > 500 * 1024) {
      addToast('error', 'Photo Too Large', 'Please choose an image smaller than 500 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setStudentForm((prev) => ({ ...prev, photoUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const handleDocumentUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 400 * 1024) {
      addToast('error', 'Document Too Large', 'Please keep attached files under 400 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const currentDocs = parseDocuments(studentForm.documentsJson);
        const label = docNameInput.trim() || file.name;
        const nextDocs: StudentDocumentItem[] = [
          ...currentDocs,
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: label,
            url: reader.result as string,
            uploadDate: new Date().toISOString().slice(0, 10),
          },
        ];
        setStudentForm((prev) => ({ ...prev, documentsJson: JSON.stringify(nextDocs) }));
        setDocNameInput('');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRemoveDocument = (docId: string) => {
    const nextDocs = parseDocuments(studentForm.documentsJson).filter((d) => d.id !== docId);
    setStudentForm((prev) => ({ ...prev, documentsJson: JSON.stringify(nextDocs) }));
  };

  const openStudent360Profile = async (studentUserId: number) => {
    try {
      const res = await apiFetch<StudentProfileData>(`/api/org/students/${studentUserId}/full-profile`);
      setStudent360(res);
    } catch (err: unknown) {
      addToast('error', 'Failed to load student profile', err instanceof ApiError ? err.message : undefined);
    }
  };

  const handleSaveStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = studentForm.studentCode.trim();
    if (cleanCode && !/^\d+$/.test(cleanCode)) {
      addToast('error', 'Invalid Student ID', 'Student ID must contain digits only.');
      return;
    }

    const cleanPassword = studentForm.password.trim();
    if ((!editingStudent || passwordEdited) && cleanPassword && cleanPassword.length < 8) {
      addToast('error', 'Password Too Short', 'Student login password must be at least 8 characters.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        ...(editingStudent ? {} : { role: 'student' }),
        fullName: studentForm.fullName,
        fullNameEn: studentForm.fullNameEn,
        email: studentForm.email.trim(),
        password: editingStudent ? (passwordEdited && cleanPassword ? cleanPassword : undefined) : cleanPassword,
        mobile: studentForm.mobile,
        classId: studentForm.classId ? Number(studentForm.classId) : null,
        sectionId: studentForm.sectionId ? Number(studentForm.sectionId) : null,
        sessionId: studentForm.sessionId ? Number(studentForm.sessionId) : null,
        groupName: studentForm.groupName,
        shiftName: studentForm.shiftName,
        academicStatus: studentForm.academicStatus,
        studentCode: cleanCode,
        admissionNumber: studentForm.admissionNumber,
        rollNumber: studentForm.rollNumber,
        dateOfBirth: studentForm.dateOfBirth,
        gender: studentForm.gender,
        bloodGroup: studentForm.bloodGroup,
        religion: studentForm.religion,
        nationality: studentForm.nationality,
        birthRegNo: studentForm.birthRegNo,
        previousInstitution: studentForm.previousInstitution,
        fatherName: studentForm.fatherName,
        fatherMobile: studentForm.fatherMobile,
        motherName: studentForm.motherName,
        motherMobile: studentForm.motherMobile,
        guardianName: studentForm.guardianName || studentForm.fatherName,
        guardianPhone: studentForm.guardianPhone || studentForm.fatherMobile,
        guardianEmail: studentForm.guardianEmail,
        guardianRelation: studentForm.guardianRelation,
        guardianAddress: studentForm.guardianAddress,
        presentAddress: studentForm.presentAddress,
        permanentAddress: studentForm.permanentAddress,
        district: studentForm.district,
        upazila: studentForm.upazila,
        villageArea: studentForm.villageArea,
        emergencyContact: studentForm.emergencyContact,
        notes: studentForm.notes,
        remarks: studentForm.remarks,
        admissionDate: studentForm.admissionDate,
        admissionStatus: studentForm.admissionStatus,
        photoUrl: studentForm.photoUrl,
        documentsJson: studentForm.documentsJson,
        status: studentForm.academicStatus === 'inactive' ? 'inactive' : 'active',
      };

      if (editingStudent) {
        await apiFetch(`/api/org/users/${editingStudent.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        addToast('success', passwordEdited && cleanPassword ? 'Student details & password updated' : 'Student information updated');
      } else {
        const res = await apiFetch<{ user?: { id?: number }; generatedCredentials?: StudentCredentialsPreview }>('/api/org/users', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        addToast('success', 'New student admitted successfully');
        if (res.generatedCredentials) {
          setCopiedCreds(false);
          setGeneratedCredentials({
            ...res.generatedCredentials,
            userId: res.user?.id,
          });
        }
      }

      setStudentModalOpen(false);
      setEditingStudent(null);
      await refreshAll();
    } catch (err: unknown) {
      addToast('error', 'Failed to save student', err instanceof ApiError ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleCopyCredentials = async () => {
    if (!generatedCredentials) return;
    const text = [
      `${generatedCredentials.organizationName || user?.organizationName || 'EduManage'} — Student Login Credentials`,
      `Student Name: ${generatedCredentials.fullName}`,
      generatedCredentials.className ? `Class: ${generatedCredentials.className}` : null,
      `Student ID: ${generatedCredentials.studentCode}`,
      `Admission No: ${generatedCredentials.admissionNumber}`,
      `Login User ID: ${generatedCredentials.loginUserId}`,
      `Temporary Password: ${generatedCredentials.temporaryPassword}`,
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCreds(true);
      addToast('success', 'Credentials copied to clipboard');
    } catch {
      addToast('error', 'Clipboard unavailable', 'Please copy the Login User ID and Temporary Password manually.');
    }
  };

  const handleExportExcel = (scope: 'all' | 'filtered' | 'selected') => {
    const list =
      scope === 'selected'
        ? displayedStudents.filter((s) => selectedStudentIds.includes(s.id))
        : displayedStudents;

    exportToExcelXls({
      filename: `student-records-${scope}-${new Date().toISOString().slice(0, 10)}.xls`,
      sheetName: 'Students',
      title: `${user?.organizationName || 'Institution'} — Student Records Report`,
      subtitle: `Scope: ${scope.toUpperCase()} · Generated: ${new Date().toLocaleString()}`,
      columns: [
        'Student ID',
        'Login User ID',
        'Admission Number',
        'Student Name',
        'Class',
        'Section',
        'Roll',
        'Gender',
        'Guardian Name',
        'Guardian Phone',
        'Status',
        'Admission Status',
      ],
      rows: list.map((s) => [
        s.student_code || '',
        s.login_user_id || '',
        s.admission_number || '',
        s.full_name || '',
        s.class_name || '',
        s.section_name || '',
        s.roll_number || '',
        s.gender || '',
        s.guardian_name || s.father_name || '',
        s.guardian_phone || s.father_mobile || s.mobile || '',
        s.academic_status || s.status || '',
        s.admission_status || 'approved',
      ]),
    });
  };

  const handleExportCsv = (scope: 'all' | 'filtered' | 'selected') => {
    const list =
      scope === 'selected'
        ? displayedStudents.filter((s) => selectedStudentIds.includes(s.id))
        : displayedStudents;

    const columns: CsvColumnDef<PlatformUserRecord>[] = [
      { header: 'student_code', accessor: (s: PlatformUserRecord) => s.student_code || '' },
      { header: 'login_user_id', accessor: (s: PlatformUserRecord) => s.login_user_id || '' },
      { header: 'admission_number', accessor: (s: PlatformUserRecord) => s.admission_number || '' },
      { header: 'full_name', accessor: (s: PlatformUserRecord) => s.full_name || '' },
      { header: 'email', accessor: (s: PlatformUserRecord) => s.email || '' },
      { header: 'class_name', accessor: (s: PlatformUserRecord) => s.class_name || '' },
      { header: 'section_name', accessor: (s: PlatformUserRecord) => s.section_name || '' },
      { header: 'roll_number', accessor: (s: PlatformUserRecord) => s.roll_number || '' },
      { header: 'gender', accessor: (s: PlatformUserRecord) => s.gender || '' },
      { header: 'guardian_name', accessor: (s: PlatformUserRecord) => s.guardian_name || s.father_name || '' },
      { header: 'guardian_phone', accessor: (s: PlatformUserRecord) => s.guardian_phone || s.mobile || '' },
      { header: 'academic_status', accessor: (s: PlatformUserRecord) => s.academic_status || s.status || '' },
      { header: 'admission_status', accessor: (s: PlatformUserRecord) => s.admission_status || 'approved' },
    ];
    exportToCsv(`student-records-${scope}.csv`, columns, list);
  };

  const attachedDocuments = useMemo(() => parseDocuments(studentForm.documentsJson), [studentForm.documentsJson]);

  const kpiCards = [
    { key: 'all', label: 'Total Students', count: stats.totalStudents, color: 'text-slate-900', icon: Users },
    { key: 'active', label: 'Active Students', count: stats.activeStudents, color: 'text-emerald-700', icon: UserCheck },
    { key: 'inactive', label: 'Inactive Students', count: stats.inactiveStudents, color: 'text-slate-600', icon: UserX },
    { key: 'new', label: 'New Admissions', count: stats.newAdmissions, color: 'text-blue-700', icon: GraduationCap },
    { key: 'male', label: 'Male Students', count: stats.maleStudents, color: 'text-indigo-700', icon: Users },
    { key: 'female', label: 'Female Students', count: stats.femaleStudents, color: 'text-rose-700', icon: Users },
    { key: 'transferred', label: 'Transferred Students', count: stats.transferredStudents, color: 'text-amber-700', icon: UserMinus },
    { key: 'guardians', label: 'Total Guardians', count: stats.totalGuardians, color: 'text-teal-700', icon: Users },
  ];

  const visibleColCount = Object.values(visibleColumns).filter(Boolean).length + 2;

  return (
    <div className="space-y-6">
      {/* Header & Primary Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Student Management</h1>
          <p className="text-sm text-slate-500 mt-1">
            Consolidated admission, enrollment, profile records, and bulk student operations for {user?.organizationName || 'Educational Institution'}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openNewStudentModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add New Student</span>
          </button>
          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            <span>Import Students</span>
          </button>
          <div className="relative group">
            <button
              type="button"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Export</span>
            </button>
            <div className="absolute right-0 mt-1 w-48 bg-white border border-slate-200 rounded-md shadow-lg py-1 hidden group-hover:block z-20 text-xs">
              <button
                type="button"
                onClick={() => handleExportExcel('filtered')}
                className="w-full text-left px-4 py-2 hover:bg-slate-50 text-slate-700"
              >
                Export Filtered (.xls)
              </button>
              <button
                type="button"
                onClick={() => handleExportCsv('filtered')}
                className="w-full text-left px-4 py-2 hover:bg-slate-50 text-slate-700"
              >
                Export Filtered (.csv)
              </button>
              {selectedStudentIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => handleExportExcel('selected')}
                  className="w-full text-left px-4 py-2 hover:bg-slate-50 text-slate-700 font-medium border-t border-slate-100"
                >
                  Export Selected ({selectedStudentIds.length})
                </button>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setPdfReportModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>Print PDF</span>
          </button>
          <button
            type="button"
            onClick={() => setSettingsModalOpen(true)}
            className="p-2 text-slate-600 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            title="Student Settings, Groups & Shifts"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 8 Database-Driven Dashboard KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        {kpiCards.map((kpi) => {
          const Icon = kpi.icon;
          const isActive = kpiFilterActive === kpi.key || (kpi.key === 'all' && !kpiFilterActive);
          return (
            <button
              key={kpi.key}
              type="button"
              onClick={() => handleKpiClick(kpi.key)}
              className={`p-3.5 rounded-lg border text-left transition-all cursor-pointer bg-white ${
                isActive ? 'ring-2 ring-blue-600 border-blue-600 shadow-sm' : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between gap-1 text-[11px] text-slate-500 font-medium">
                <span className="truncate">{kpi.label}</span>
                <Icon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </div>
              <p className={`text-2xl font-bold font-mono tabular-nums mt-2 ${kpi.color}`}>
                {loading ? '—' : kpi.count}
              </p>
            </button>
          );
        })}
      </div>

      {dashboardError && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-md px-4 py-3 text-xs flex items-center justify-between gap-3">
          <span>{dashboardError}</span>
          <button
            type="button"
            onClick={refreshAll}
            className="px-2.5 py-1 bg-white border border-red-300 rounded font-medium hover:bg-red-100"
          >
            Retry
          </button>
        </div>
      )}

      {/* Filter Bar, Date Range & Search */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by student name, ID, admission number, roll, phone, father name..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={sessionFilter}
              onChange={(e) => {
                setSessionFilter(e.target.value);
                setClassFilter('all');
                setSectionFilter('all');
              }}
              className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white text-slate-700"
            >
              <option value="all">All Academic Years</option>
              {sessions.map((ses) => (
                <option key={ses.id} value={String(ses.id)}>
                  {ses.name} {ses.status === 'active' ? '(Active)' : ''}
                </option>
              ))}
            </select>

            <div className="relative">
              <select
                value={classFilter}
                disabled={loadingFilterClasses}
                onChange={(e) => {
                  setClassFilter(e.target.value);
                  setSectionFilter('all');
                }}
                className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white text-slate-700 disabled:bg-slate-100"
              >
                <option value="all">
                  {loadingFilterClasses
                    ? 'Loading classes...'
                    : filterClasses.length === 0
                      ? 'No classes found'
                      : 'All Classes'}
                </option>
                {filterClasses.map((c) => (
                  <option key={c.id} value={String(c.id)}>
                    {c.name}
                    {typeof c.student_count === 'number' ? ` (${c.student_count})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <select
              value={sectionFilter}
              disabled={classFilter === 'all' || loadingFilterSections}
              onChange={(e) => setSectionFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white text-slate-700 disabled:bg-slate-100 disabled:text-slate-400"
            >
              <option value="all">
                {classFilter === 'all'
                  ? 'Select Class First'
                  : loadingFilterSections
                    ? 'Loading sections...'
                    : filterSections.length === 0
                      ? 'No sections in class'
                      : 'All Sections'}
              </option>
              {filterSections.map((sec) => (
                <option key={sec.id} value={String(sec.id)}>
                  {sec.name}
                </option>
              ))}
            </select>

            <select
              value={admissionStatusFilter}
              onChange={(e) => setAdmissionStatusFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white text-slate-700 capitalize"
            >
              <option value="all">All Admission Status</option>
              {admissionStatusOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setShowAdvancedFilters(!showAdvancedFilters)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border transition-colors ${
                showAdvancedFilters ? 'bg-blue-50 text-blue-800 border-blue-300' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>Date &amp; More Filters</span>
            </button>

            <button
              type="button"
              onClick={() => setShowColumnConfig(!showColumnConfig)}
              className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
            >
              Columns
            </button>

            {(searchQuery ||
              sessionFilter !== 'all' ||
              classFilter !== 'all' ||
              sectionFilter !== 'all' ||
              statusFilter !== 'all' ||
              admissionStatusFilter !== 'all' ||
              genderFilter !== 'all' ||
              dateFrom ||
              dateTo ||
              kpiFilterActive) && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        {/* Date & Advanced Filters Row */}
        {showAdvancedFilters && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-100 text-xs">
            <div>
              <label className="flex items-center gap-1 text-slate-500 mb-1">
                <Calendar className="w-3 h-3" />
                <span>Admission Date From</span>
              </label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded bg-white text-slate-700"
              />
            </div>
            <div>
              <label className="flex items-center gap-1 text-slate-500 mb-1">
                <Calendar className="w-3 h-3" />
                <span>Admission Date To</span>
              </label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="w-full px-2.5 py-1.5 font-mono border border-slate-300 rounded bg-white text-slate-700"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Student Status</label>
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setKpiFilterActive(null);
                }}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white text-slate-700"
              >
                <option value="all">All Statuses</option>
                {studentStatusOptions.map((st) => (
                  <option key={st.value} value={st.value}>
                    {st.label}
                  </option>
                ))}
                <option value="archived">Archived</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Gender</label>
              <select
                value={genderFilter}
                onChange={(e) => {
                  setGenderFilter(e.target.value);
                  setKpiFilterActive(null);
                }}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white text-slate-700"
              >
                <option value="all">All Genders</option>
                {genderOptions.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {showColumnConfig && (
          <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-slate-100 text-xs text-slate-700">
            <span className="font-semibold">Toggle Columns:</span>
            {Object.keys(visibleColumns).map((colKey) => (
              <label key={colKey} className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={visibleColumns[colKey]}
                  onChange={(e) => setVisibleColumns({ ...visibleColumns, [colKey]: e.target.checked })}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span className="capitalize">{colKey.replace(/([A-Z])/g, ' $1')}</span>
              </label>
            ))}
          </div>
        )}
      </div>

      {/* Student Management Data Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-700">
                <th className="px-3 py-2.5 w-10 text-center">
                  <input
                    type="checkbox"
                    checked={selectedStudentIds.length === displayedStudents.length && displayedStudents.length > 0}
                    onChange={(e) => {
                      if (e.target.checked) setSelectedStudentIds(displayedStudents.map((s) => s.id));
                      else setSelectedStudentIds([]);
                    }}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                </th>
                {visibleColumns.photo && <th className="px-3 py-2.5 font-semibold">Photo</th>}
                {visibleColumns.studentCode && <th className="px-3 py-2.5 font-semibold">Student ID</th>}
                {visibleColumns.loginUserId && <th className="px-3 py-2.5 font-semibold">Login User ID</th>}
                {visibleColumns.admissionNumber && <th className="px-3 py-2.5 font-semibold">Admission Number</th>}
                {visibleColumns.name && <th className="px-3 py-2.5 font-semibold">Student Name</th>}
                {visibleColumns.className && <th className="px-3 py-2.5 font-semibold">Class</th>}
                {visibleColumns.sectionName && <th className="px-3 py-2.5 font-semibold">Section</th>}
                {visibleColumns.rollNumber && <th className="px-3 py-2.5 font-semibold">Roll Number</th>}
                {visibleColumns.gender && <th className="px-3 py-2.5 font-semibold">Gender</th>}
                {visibleColumns.guardianName && <th className="px-3 py-2.5 font-semibold">Guardian Name</th>}
                {visibleColumns.guardianPhone && <th className="px-3 py-2.5 font-semibold">Guardian Phone</th>}
                {visibleColumns.session && <th className="px-3 py-2.5 font-semibold">Academic Year</th>}
                {visibleColumns.admissionDate && <th className="px-3 py-2.5 font-semibold">Admission Date</th>}
                {visibleColumns.status && <th className="px-3 py-2.5 font-semibold">Status</th>}
                {visibleColumns.admissionStatus && <th className="px-3 py-2.5 font-semibold">Admission</th>}
                <th className="px-3 py-2.5 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                Array.from({ length: 5 }).map((_, idx) => (
                  <tr key={idx} className="h-12">
                    <td colSpan={visibleColCount} className="px-3 py-2">
                      <div className="h-4 bg-slate-100 rounded animate-pulse w-3/4" />
                    </td>
                  </tr>
                ))
              ) : displayedStudents.length === 0 ? (
                <tr>
                  <td colSpan={visibleColCount} className="px-4 py-12 text-center text-slate-500">
                    <p className="text-sm font-medium text-slate-900">No students found</p>
                    <p className="text-xs text-slate-500 mt-1">
                      Try adjusting your filters or click &ldquo;Add New Student&rdquo; to admit a student.
                    </p>
                  </td>
                </tr>
              ) : (
                displayedStudents.map((st) => (
                  <tr key={st.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-3 py-3 text-center">
                      <input
                        type="checkbox"
                        checked={selectedStudentIds.includes(st.id)}
                        onChange={(e) => {
                          if (e.target.checked) setSelectedStudentIds([...selectedStudentIds, st.id]);
                          else setSelectedStudentIds(selectedStudentIds.filter((id) => id !== st.id));
                        }}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                    </td>
                    {visibleColumns.photo && (
                      <td className="px-3 py-3">
                        {st.photo_url && isSafeImageSrc(st.photo_url) ? (
                          <img
                            src={st.photo_url}
                            alt={st.full_name}
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                              const fallback = e.currentTarget.nextElementSibling as HTMLElement;
                              if (fallback) fallback.style.display = 'flex';
                            }}
                            className="w-8 h-8 rounded-full object-cover border border-slate-200 bg-white"
                          />
                        ) : null}
                        <div
                          className="w-8 h-8 rounded-full bg-slate-200 text-slate-700 font-bold text-xs items-center justify-center"
                          style={{ display: st.photo_url && isSafeImageSrc(st.photo_url) ? 'none' : 'flex' }}
                        >
                          {(st.full_name || 'S')[0].toUpperCase()}
                        </div>
                      </td>
                    )}
                    {visibleColumns.studentCode && (
                      <td className="px-3 py-3 font-mono tabular-nums text-slate-900 font-medium whitespace-nowrap">
                        {st.student_code || '—'}
                      </td>
                    )}
                    {visibleColumns.loginUserId && (
                      <td className="px-3 py-3 font-mono tabular-nums text-blue-700 font-semibold whitespace-nowrap">
                        {st.login_user_id || '—'}
                      </td>
                    )}
                    {visibleColumns.admissionNumber && (
                      <td className="px-3 py-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {st.admission_number || '—'}
                      </td>
                    )}
                    {visibleColumns.name && (
                      <td className="px-3 py-3">
                        <div className="font-medium text-slate-900">
                          {st.full_name}
                          {st.is_archived ? (
                            <span className="ml-1.5 px-1.5 py-0.5 text-[10px] bg-slate-100 text-slate-600 rounded">Archived</span>
                          ) : null}
                        </div>
                        {st.full_name_en && st.full_name_en !== st.full_name && (
                          <p className="text-[11px] text-slate-500">{st.full_name_en}</p>
                        )}
                      </td>
                    )}
                    {visibleColumns.className && (
                      <td className="px-3 py-3 text-slate-800 whitespace-nowrap">{st.class_name || 'Unassigned'}</td>
                    )}
                    {visibleColumns.sectionName && (
                      <td className="px-3 py-3 text-slate-700 whitespace-nowrap">{st.section_name || '—'}</td>
                    )}
                    {visibleColumns.rollNumber && (
                      <td className="px-3 py-3 font-mono tabular-nums text-slate-800">{st.roll_number || '—'}</td>
                    )}
                    {visibleColumns.gender && (
                      <td className="px-3 py-3 text-slate-700">{st.gender || '—'}</td>
                    )}
                    {visibleColumns.guardianName && (
                      <td className="px-3 py-3 text-slate-700">{st.guardian_name || st.father_name || '—'}</td>
                    )}
                    {visibleColumns.guardianPhone && (
                      <td className="px-3 py-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {st.guardian_phone || st.father_mobile || st.mobile || '—'}
                      </td>
                    )}
                    {visibleColumns.session && (
                      <td className="px-3 py-3 text-slate-700 whitespace-nowrap">{st.session_name || 'Current'}</td>
                    )}
                    {visibleColumns.admissionDate && (
                      <td className="px-3 py-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {st.admission_date || st.created_at?.slice(0, 10) || '—'}
                      </td>
                    )}
                    {visibleColumns.status && (
                      <td className="px-3 py-3">
                        <StatusText
                          status={
                            st.enrollment_status && st.enrollment_status !== 'active'
                              ? st.enrollment_status
                              : st.academic_status && st.academic_status !== 'active'
                                ? st.academic_status
                                : st.status
                          }
                        />
                      </td>
                    )}
                    {visibleColumns.admissionStatus && (
                      <td className="px-3 py-3">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded text-[11px] font-medium uppercase tracking-wide ${
                            (st.admission_status || 'approved').toLowerCase() === 'approved'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : (st.admission_status || '').toLowerCase() === 'pending'
                                ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                : 'bg-red-50 text-red-700 border border-red-200'
                          }`}
                        >
                          {st.admission_status || 'approved'}
                        </span>
                      </td>
                    )}
                    <td className="px-3 py-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => openStudent360Profile(st.id)}
                          className="p-1.5 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded"
                          title="View Student 360° Profile"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditStudentModal(st)}
                          className="p-1.5 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded"
                          title="Edit Information"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAdmissionUpdateTarget(st);
                            setAdmissionStatusVal(st.admission_status || 'approved');
                          }}
                          className="p-1.5 text-slate-600 hover:text-amber-700 hover:bg-amber-50 rounded"
                          title="Update Admission Status"
                        >
                          <Award className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const effClass = st.current_class_id ?? st.class_id;
                            const effSection = st.current_section_id ?? st.section_id;
                            const effRoll = st.current_roll_number ?? st.roll_number ?? '';
                            setClassChangeTarget(st);
                            setNewClassId(effClass ? String(effClass) : '');
                            setNewSectionId(effSection ? String(effSection) : '');
                            setNewRollNumber(effRoll);
                          }}
                          className="p-1.5 text-slate-600 hover:text-purple-700 hover:bg-purple-50 rounded"
                          title="Change Class or Section"
                        >
                          <Layers className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setArchiveTarget(st)}
                          className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded"
                          title={st.is_archived ? 'Restore Student' : 'Archive Student'}
                        >
                          {st.is_archived ? <RotateCcw className="w-4 h-4 text-emerald-600" /> : <Archive className="w-4 h-4" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(st)}
                          className="p-1.5 text-slate-600 hover:text-red-600 hover:bg-red-50 rounded"
                          title="Delete Student"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Student Admission Modal */}
      <Modal
        open={studentModalOpen}
        onClose={() => setStudentModalOpen(false)}
        title={editingStudent ? `Edit Student: ${editingStudent.full_name}` : 'New Student Admission Form'}
        maxWidth="xl"
      >
        <form onSubmit={handleSaveStudent} className="space-y-5 max-h-[75vh] overflow-y-auto pr-1">
          {formDropdownError && (
            <div className="bg-red-50 border border-red-200 text-red-700 rounded-md px-3 py-2 text-xs">
              {formDropdownError}
            </div>
          )}

          {/* 1. Student Personal Information */}
          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">1. Student Personal Information</h3>
              <button
                type="button"
                onClick={handleGenerateNextCodes}
                disabled={generatingCodes}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded border border-blue-200 disabled:opacity-60"
              >
                {generatingCodes ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                <span>Auto Generate ID &amp; Admission No</span>
              </button>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Student ID (Digits Only)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={studentForm.studentCode}
                  onChange={(e) =>
                    setStudentForm({ ...studentForm, studentCode: e.target.value.replace(/\D+/g, '') })
                  }
                  placeholder="Auto-generated numeric ID"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Admission Number</label>
                <input
                  type="text"
                  value={studentForm.admissionNumber}
                  onChange={(e) => setStudentForm({ ...studentForm, admissionNumber: e.target.value })}
                  placeholder="Auto-generated if empty"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Student Name *</label>
                <input
                  type="text"
                  required
                  value={studentForm.fullName}
                  onChange={(e) => setStudentForm({ ...studentForm, fullName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Student Name (English)</label>
                <input
                  type="text"
                  value={studentForm.fullNameEn}
                  onChange={(e) => setStudentForm({ ...studentForm, fullNameEn: e.target.value })}
                  placeholder="English full name"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Student Mobile</label>
                <input
                  type="text"
                  value={studentForm.mobile}
                  onChange={(e) => setStudentForm({ ...studentForm, mobile: e.target.value })}
                  placeholder="+8801XXXXXXXXX"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
            </div>

            {/* Auto-Generated / Managed Login Credentials Strip */}
            <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-900">
                  <KeyRound className="w-3.5 h-3.5 text-blue-700" />
                  <span>Student Portal Login Credentials</span>
                </span>
                <span className="text-[11px] text-blue-700">
                  {!editingStudent ? 'Included in admission document' : 'Editable by administrator'}
                </span>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1">
                    <span>Login User ID (Immutable)</span>
                    <Lock className="w-3 h-3 text-slate-400" />
                  </label>
                  <input
                    type="text"
                    readOnly
                    value={
                      editingStudent
                        ? editingStudent.login_user_id || 'Not assigned'
                        : loginUserIdPreview || 'Auto-assigned 8–10 digit ID'
                    }
                    className="w-full px-3 py-2 text-sm font-mono font-semibold text-blue-800 bg-white/80 border border-blue-200 rounded-md cursor-not-allowed"
                  />
                </div>
                <div>
                  <label className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1">
                    <span>{editingStudent ? 'Student Login Password' : 'Auto-Generated Password'}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setStudentForm((prev) => ({ ...prev, password: createClientReadablePassword(10) }));
                        setPasswordEdited(true);
                        setShowPasswordInput(true);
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
                        type={showPasswordInput ? 'text' : 'password'}
                        minLength={8}
                        value={studentForm.password}
                        onChange={(e) => {
                          setStudentForm({ ...studentForm, password: e.target.value });
                          setPasswordEdited(true);
                        }}
                        placeholder={
                          editingStudent
                            ? 'Enter new 8+ char password to reset'
                            : 'Auto-generated password'
                        }
                        className="w-full pl-3 pr-9 py-2 text-sm font-mono font-semibold text-slate-900 bg-white border border-blue-200 rounded-md"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPasswordInput((prev) => !prev)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 cursor-pointer"
                        title={showPasswordInput ? 'Hide password' : 'Show password'}
                        aria-label={showPasswordInput ? 'Hide password' : 'Show password'}
                      >
                        {showPasswordInput ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                    {studentForm.password && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(studentForm.password);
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
              <p className="text-[11px] text-blue-900/80">
                {!editingStudent
                  ? 'No email address is required. Both the permanent Login User ID and auto-generated password above are saved with the student admission document.'
                  : Number(editingStudent.password_changed_by_student) === 1 && !passwordEdited
                    ? 'Notice: This student changed their password after initial login. Enter or generate a new password above and save to reset it.'
                    : 'View the stored admission password or enter/generate a new 8+ character password above and save if the student forgot their password.'}
              </p>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Date of Birth</label>
                <input
                  type="date"
                  value={studentForm.dateOfBirth}
                  onChange={(e) => setStudentForm({ ...studentForm, dateOfBirth: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Gender</label>
                <select
                  value={studentForm.gender}
                  onChange={(e) => setStudentForm({ ...studentForm, gender: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="">{genderOptions.length === 0 ? 'Loading...' : 'Select Gender'}</option>
                  {genderOptions.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Blood Group</label>
                <select
                  value={studentForm.bloodGroup}
                  onChange={(e) => setStudentForm({ ...studentForm, bloodGroup: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="">Select Blood Group</option>
                  {bloodGroupOptions.map((bg) => (
                    <option key={bg} value={bg}>
                      {bg}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Religion (Optional)</label>
                <input
                  type="text"
                  value={studentForm.religion}
                  onChange={(e) => setStudentForm({ ...studentForm, religion: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Nationality</label>
                <input
                  type="text"
                  value={studentForm.nationality}
                  onChange={(e) => setStudentForm({ ...studentForm, nationality: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Birth Registration Number</label>
                <input
                  type="text"
                  value={studentForm.birthRegNo}
                  onChange={(e) => setStudentForm({ ...studentForm, birthRegNo: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Previous Institution</label>
                <input
                  type="text"
                  value={studentForm.previousInstitution}
                  onChange={(e) => setStudentForm({ ...studentForm, previousInstitution: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-md p-3 flex flex-col sm:flex-row sm:items-center gap-3">
              {studentForm.photoUrl ? (
                <img
                  src={studentForm.photoUrl}
                  alt="Student preview"
                  referrerPolicy="no-referrer"
                  className="w-14 h-14 rounded-full object-cover border border-slate-300 bg-white shrink-0"
                />
              ) : (
                <div className="w-14 h-14 rounded-full bg-slate-200 text-slate-600 font-semibold text-xs flex items-center justify-center shrink-0">
                  Photo
                </div>
              )}
              <div className="flex-1 grid sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">Student Photo Upload (max 500KB)</label>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={handlePhotoUpload}
                    className="block w-full text-xs text-slate-600 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border file:border-slate-300 file:bg-white file:text-xs file:font-medium hover:file:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">Or Photo URL</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={studentForm.photoUrl}
                      onChange={(e) => setStudentForm({ ...studentForm, photoUrl: e.target.value })}
                      placeholder="https://..."
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white"
                    />
                    {studentForm.photoUrl && (
                      <button
                        type="button"
                        onClick={() => setStudentForm({ ...studentForm, photoUrl: '' })}
                        className="px-2 py-1 text-xs text-slate-600 border border-slate-300 rounded bg-white hover:bg-slate-100"
                        title="Clear photo"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 2. Academic Information (Cascading Dropdowns) */}
          <div className="space-y-3 pt-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 border-b border-slate-200 pb-1.5">
              2. Academic Information (Cascading Selection)
            </h3>

            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Academic Year *</label>
                <select
                  required
                  value={studentForm.sessionId}
                  onChange={(e) =>
                    setStudentForm({
                      ...studentForm,
                      sessionId: e.target.value,
                      classId: '',
                      sectionId: '',
                      groupName: '',
                    })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="">
                    {sessions.length === 0 ? 'No academic years configured' : 'Select Academic Year'}
                  </option>
                  {sessions.map((ses) => (
                    <option key={ses.id} value={String(ses.id)}>
                      {ses.name} {ses.status === 'active' ? '(Active)' : ''}
                    </option>
                  ))}
                </select>
                {sessions.length === 0 && (
                  <p className="text-[11px] text-amber-700 mt-1">Create an academic session under Academic Sessions first.</p>
                )}
              </div>

              <div>
                <label className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1">
                  <span>Class *</span>
                  {loadingFormClasses && <Loader2 className="w-3 h-3 animate-spin text-blue-600" />}
                </label>
                <select
                  required
                  disabled={!studentForm.sessionId || loadingFormClasses}
                  value={studentForm.classId}
                  onChange={(e) =>
                    setStudentForm({
                      ...studentForm,
                      classId: e.target.value,
                      sectionId: '',
                      groupName: '',
                    })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-100 disabled:text-slate-400"
                >
                  <option value="">
                    {!studentForm.sessionId
                      ? 'Select Academic Year first'
                      : loadingFormClasses
                        ? 'Loading active classes...'
                        : formClasses.length === 0
                          ? 'No active classes available'
                          : 'Select Class'}
                  </option>
                  {formClasses.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}
                    </option>
                  ))}
                </select>
                {studentForm.sessionId && !loadingFormClasses && formClasses.length === 0 && (
                  <p className="text-[11px] text-amber-700 mt-1">No active classes found. Add classes under Class Management.</p>
                )}
              </div>

              <div>
                <label className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1">
                  <span>Section</span>
                  {loadingFormSections && <Loader2 className="w-3 h-3 animate-spin text-blue-600" />}
                </label>
                <select
                  disabled={!studentForm.classId || loadingFormSections}
                  value={studentForm.sectionId}
                  onChange={(e) => setStudentForm({ ...studentForm, sectionId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-100 disabled:text-slate-400"
                >
                  <option value="">
                    {!studentForm.classId
                      ? 'Select Class first'
                      : loadingFormSections
                        ? 'Loading sections...'
                        : formSections.length === 0
                          ? 'No sections configured for class'
                          : 'Select Section'}
                  </option>
                  {formSections.map((sec) => (
                    <option key={sec.id} value={String(sec.id)}>
                      {sec.name}
                    </option>
                  ))}
                </select>
                {studentForm.classId && !loadingFormSections && formSections.length === 0 && (
                  <p className="text-[11px] text-slate-500 mt-1">Optional — no sections created for this class yet.</p>
                )}
              </div>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Group (If applicable)</label>
                <select
                  disabled={!studentForm.classId || (formSections.length > 0 && !studentForm.sectionId && !studentForm.groupName)}
                  value={studentForm.groupName}
                  onChange={(e) => setStudentForm({ ...studentForm, groupName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-100 disabled:text-slate-400"
                >
                  <option value="">
                    {!studentForm.classId
                      ? 'Select Class first'
                      : formSections.length > 0 && !studentForm.sectionId && !studentForm.groupName
                        ? 'Select Section first'
                        : !enableGroups && availableGroups.length === 0
                          ? 'Groups not configured'
                          : 'None / Select Group'}
                  </option>
                  {availableGroups.map((grp) => (
                    <option key={grp} value={grp}>
                      {grp}
                    </option>
                  ))}
                </select>
                {availableGroups.length === 0 && (
                  <p className="text-[11px] text-slate-500 mt-1">Configure groups in Student Settings (gear icon) if needed.</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Shift (If applicable)</label>
                <select
                  disabled={!studentForm.sessionId}
                  value={studentForm.shiftName}
                  onChange={(e) => setStudentForm({ ...studentForm, shiftName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-100 disabled:text-slate-400"
                >
                  <option value="">
                    {!enableShifts && availableShifts.length === 0 ? 'Shifts not configured' : 'None / Select Shift'}
                  </option>
                  {availableShifts.map((sh) => (
                    <option key={sh} value={sh}>
                      {sh}
                    </option>
                  ))}
                </select>
                {availableShifts.length === 0 && (
                  <p className="text-[11px] text-slate-500 mt-1">Configure shifts in Student Settings (gear icon) if needed.</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Roll Number</label>
                <input
                  type="text"
                  value={studentForm.rollNumber}
                  onChange={(e) => setStudentForm({ ...studentForm, rollNumber: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Admission Date</label>
                <input
                  type="date"
                  value={studentForm.admissionDate}
                  onChange={(e) => setStudentForm({ ...studentForm, admissionDate: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Academic Status</label>
                <select
                  value={studentForm.academicStatus}
                  onChange={(e) => setStudentForm({ ...studentForm, academicStatus: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  {studentStatusOptions.map((st) => (
                    <option key={st.value} value={st.value}>
                      {st.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Admission Status</label>
                <select
                  value={studentForm.admissionStatus}
                  onChange={(e) => setStudentForm({ ...studentForm, admissionStatus: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  {admissionStatusOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* 3. Guardian Information */}
          <div className="space-y-3 pt-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 border-b border-slate-200 pb-1.5">
              3. Guardian Information
            </h3>
            <div className="grid sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Father&apos;s Name</label>
                <input
                  type="text"
                  value={studentForm.fatherName}
                  onChange={(e) => setStudentForm({ ...studentForm, fatherName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Father&apos;s Mobile Number</label>
                <input
                  type="text"
                  value={studentForm.fatherMobile}
                  onChange={(e) => setStudentForm({ ...studentForm, fatherMobile: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Mother&apos;s Name</label>
                <input
                  type="text"
                  value={studentForm.motherName}
                  onChange={(e) => setStudentForm({ ...studentForm, motherName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Mother&apos;s Mobile Number</label>
                <input
                  type="text"
                  value={studentForm.motherMobile}
                  onChange={(e) => setStudentForm({ ...studentForm, motherMobile: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Guardian Name</label>
                <input
                  type="text"
                  value={studentForm.guardianName}
                  onChange={(e) => setStudentForm({ ...studentForm, guardianName: e.target.value })}
                  placeholder="Defaults to Father Name"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Guardian Relationship</label>
                <input
                  type="text"
                  value={studentForm.guardianRelation}
                  onChange={(e) => setStudentForm({ ...studentForm, guardianRelation: e.target.value })}
                  placeholder="Father / Mother / Uncle"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Guardian Mobile Number</label>
                <input
                  type="text"
                  value={studentForm.guardianPhone}
                  onChange={(e) => setStudentForm({ ...studentForm, guardianPhone: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Guardian Email</label>
                <input
                  type="email"
                  value={studentForm.guardianEmail}
                  onChange={(e) => setStudentForm({ ...studentForm, guardianEmail: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Guardian Address</label>
              <input
                type="text"
                value={studentForm.guardianAddress}
                onChange={(e) => setStudentForm({ ...studentForm, guardianAddress: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          {/* 4. Address Information */}
          <div className="space-y-3 pt-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 border-b border-slate-200 pb-1.5">
              4. Address Information
            </h3>
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Present Address</label>
                <input
                  type="text"
                  value={studentForm.presentAddress}
                  onChange={(e) => setStudentForm({ ...studentForm, presentAddress: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Permanent Address</label>
                <input
                  type="text"
                  value={studentForm.permanentAddress}
                  onChange={(e) => setStudentForm({ ...studentForm, permanentAddress: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
            </div>
            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">District</label>
                <input
                  type="text"
                  value={studentForm.district}
                  onChange={(e) => setStudentForm({ ...studentForm, district: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Upazila</label>
                <input
                  type="text"
                  value={studentForm.upazila}
                  onChange={(e) => setStudentForm({ ...studentForm, upazila: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Village / Area</label>
                <input
                  type="text"
                  value={studentForm.villageArea}
                  onChange={(e) => setStudentForm({ ...studentForm, villageArea: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
            </div>
          </div>

          {/* 5. Additional Information */}
          <div className="space-y-3 pt-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 border-b border-slate-200 pb-1.5">
              5. Additional Information
            </h3>
            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Emergency Contact</label>
                <input
                  type="text"
                  value={studentForm.emergencyContact}
                  onChange={(e) => setStudentForm({ ...studentForm, emergencyContact: e.target.value })}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Student Notes</label>
                <input
                  type="text"
                  value={studentForm.notes}
                  onChange={(e) => setStudentForm({ ...studentForm, notes: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
                <input
                  type="text"
                  value={studentForm.remarks}
                  onChange={(e) => setStudentForm({ ...studentForm, remarks: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-2">
              <label className="block text-xs font-medium text-slate-700">Admission Documents (max 400KB each)</label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={docNameInput}
                  onChange={(e) => setDocNameInput(e.target.value)}
                  placeholder="Document title (e.g. Birth Certificate, TC)"
                  className="flex-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                />
                <input
                  type="file"
                  accept="image/*,.pdf"
                  onChange={handleDocumentUpload}
                  className="text-xs text-slate-600 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border file:border-slate-300 file:bg-white file:text-xs file:font-medium hover:file:bg-slate-100"
                />
              </div>
              {attachedDocuments.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {attachedDocuments.map((doc) => (
                    <div
                      key={doc.id}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border border-slate-200 rounded text-xs text-slate-700"
                    >
                      <FileText className="w-3.5 h-3.5 text-blue-600" />
                      <span>{doc.name}</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveDocument(doc.id)}
                        className="text-slate-400 hover:text-red-600"
                        title="Remove document"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 sticky bottom-0 bg-white">
            <button
              type="button"
              onClick={() => setStudentModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60"
            >
              {saving ? 'Saving...' : editingStudent ? 'Save Changes' : 'Admit Student'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Student 360° Full Profile, Print & PDF Download Modal */}
      <StudentProfileModal
        profile={student360}
        onClose={() => setStudent360(null)}
        institutionName={user?.organizationName || 'Educational Institution'}
        institutionLogoUrl={logoUrl}
        canViewAudit={Boolean(
          user?.roles?.some((r) => ['org_owner', 'org_admin', 'academic_admin'].includes(r)) ||
            ['org_owner', 'org_admin', 'academic_admin'].includes(user?.primaryRole || '')
        )}
        canManagePassword={Boolean(
          user?.roles?.some((r) => ['super_admin', 'org_owner', 'org_admin', 'academic_admin'].includes(r)) ||
            ['super_admin', 'org_owner', 'org_admin', 'academic_admin'].includes(user?.primaryRole || '')
        )}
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
          refreshAll();
        }}
        onEditStudent={(st) => {
          setStudent360(null);
          openEditStudentModal(st);
        }}
      />

      {/* Update Admission Status Modal */}
      <Modal
        open={Boolean(admissionUpdateTarget)}
        onClose={() => setAdmissionUpdateTarget(null)}
        title="Update Admission Status"
        maxWidth="sm"
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-600">
            Change admission status for <strong>{admissionUpdateTarget?.full_name}</strong> ({admissionUpdateTarget?.student_code}).
          </p>
          <select
            value={admissionStatusVal}
            onChange={(e) => setAdmissionStatusVal(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white capitalize"
          >
            {admissionStatusOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAdmissionUpdateTarget(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={async () => {
                if (!admissionUpdateTarget) return;
                setSaving(true);
                try {
                  await apiFetch(`/api/org/users/${admissionUpdateTarget.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ admissionStatus: admissionStatusVal }),
                  });
                  addToast('success', 'Admission status updated');
                  setAdmissionUpdateTarget(null);
                  await refreshAll();
                } catch (err: unknown) {
                  addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
                } finally {
                  setSaving(false);
                }
              }}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
            >
              Save Status
            </button>
          </div>
        </div>
      </Modal>

      {/* Change Class / Section Modal (Cascading) */}
      <Modal
        open={Boolean(classChangeTarget)}
        onClose={() => setClassChangeTarget(null)}
        title="Change Class or Section"
        maxWidth="sm"
      >
        <div className="space-y-4 text-xs">
          <p className="text-slate-600">
            Reassign class, section, or roll for <strong>{classChangeTarget?.full_name}</strong>.
          </p>
          <div>
            <label className="block text-slate-700 mb-1">New Class</label>
            <select
              value={newClassId}
              onChange={(e) => {
                setNewClassId(e.target.value);
                setNewSectionId('');
              }}
              className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
            >
              <option value="">Select Class</option>
              {changeClasses.map((c) => (
                <option key={c.id} value={String(c.id)}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="flex items-center justify-between text-slate-700 mb-1">
              <span>New Section</span>
              {loadingChangeSections && <Loader2 className="w-3 h-3 animate-spin text-blue-600" />}
            </label>
            <select
              disabled={!newClassId || loadingChangeSections}
              value={newSectionId}
              onChange={(e) => setNewSectionId(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white disabled:bg-slate-100"
            >
              <option value="">
                {!newClassId
                  ? 'Select Class First'
                  : loadingChangeSections
                    ? 'Loading sections...'
                    : changeSections.length === 0
                      ? 'No sections for class'
                      : 'None'}
              </option>
              {changeSections.map((sec) => (
                <option key={sec.id} value={String(sec.id)}>
                  {sec.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-slate-700 mb-1">Roll Number</label>
            <input
              type="text"
              value={newRollNumber}
              onChange={(e) => setNewRollNumber(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setClassChangeTarget(null)}
              className="px-4 py-2 font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || !newClassId}
              onClick={async () => {
                if (!classChangeTarget) return;
                setSaving(true);
                try {
                  await apiFetch(`/api/org/users/${classChangeTarget.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({
                      classId: Number(newClassId),
                      sectionId: newSectionId ? Number(newSectionId) : null,
                      rollNumber: newRollNumber,
                    }),
                  });
                  addToast('success', 'Class/section updated successfully');
                  setClassChangeTarget(null);
                  await refreshAll();
                } catch (err: unknown) {
                  addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
                } finally {
                  setSaving(false);
                }
              }}
              className="px-4 py-2 font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60"
            >
              Save Reassignment
            </button>
          </div>
        </div>
      </Modal>

      {/* Settings Modal (Prefixes, Groups, Shifts) */}
      <Modal open={settingsModalOpen} onClose={() => setSettingsModalOpen(false)} title="Student Management Settings" maxWidth="md">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            try {
              const parsedGroups = groupsText
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
              const parsedShifts = shiftsText
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
              const updatedConfig: StudentConfig = {
                ...studentConfig,
                enableGroups: Boolean(studentConfig.enableGroups || parsedGroups.length > 0),
                availableGroups: parsedGroups,
                enableShifts: Boolean(studentConfig.enableShifts || parsedShifts.length > 0),
                availableShifts: parsedShifts,
              };
              await apiFetch('/api/org/student-settings', {
                method: 'PATCH',
                body: JSON.stringify({ studentConfig: updatedConfig }),
              });
              addToast('success', 'Student settings saved');
              setSettingsModalOpen(false);
              await loadDropdownOptions();
            } catch (err: unknown) {
              addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
            } finally {
              setSaving(false);
            }
          }}
          className="space-y-4 text-xs"
        >
          <p className="text-slate-600">
            Configure ID prefixes, default admission status, and institution-specific Groups &amp; Shifts loaded dynamically in admission dropdowns.
          </p>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-700 mb-1">Student ID Format</label>
              <div className="w-full px-3 py-2 border border-slate-200 bg-slate-50 rounded-md font-mono text-slate-700">
                Numeric Only (Digits 0-9, no text prefix)
              </div>
            </div>
            <div>
              <label className="block text-slate-700 mb-1">Admission Number Prefix</label>
              <input
                type="text"
                value={studentConfig.admissionNumberPrefix}
                onChange={(e) => setStudentConfig({ ...studentConfig, admissionNumberPrefix: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>
          <div>
            <label className="block text-slate-700 mb-1">Default Admission Status</label>
            <select
              value={studentConfig.defaultAdmissionStatus}
              onChange={(e) => setStudentConfig({ ...studentConfig, defaultAdmissionStatus: e.target.value })}
              className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white capitalize"
            >
              <option value="approved">Approved</option>
              <option value="pending">Pending</option>
            </select>
          </div>
          <div className="pt-2 border-t border-slate-100 space-y-3">
            <div>
              <label className="flex items-center gap-2 font-medium text-slate-800 mb-1">
                <input
                  type="checkbox"
                  checked={Boolean(studentConfig.enableGroups)}
                  onChange={(e) => setStudentConfig({ ...studentConfig, enableGroups: e.target.checked })}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Enable Academic Groups (comma-separated)</span>
              </label>
              <input
                type="text"
                value={groupsText}
                onChange={(e) => setGroupsText(e.target.value)}
                placeholder="e.g. Science, Commerce, Humanities"
                className="w-full px-3 py-2 border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="flex items-center gap-2 font-medium text-slate-800 mb-1">
                <input
                  type="checkbox"
                  checked={Boolean(studentConfig.enableShifts)}
                  onChange={(e) => setStudentConfig({ ...studentConfig, enableShifts: e.target.checked })}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>Enable Institution Shifts (comma-separated)</span>
              </label>
              <input
                type="text"
                value={shiftsText}
                onChange={(e) => setShiftsText(e.target.value)}
                placeholder="e.g. Morning, Day"
                className="w-full px-3 py-2 border border-slate-300 rounded-md"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSettingsModalOpen(false)}
              className="px-4 py-2 font-medium text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 font-medium text-white bg-blue-700 rounded-md">
              Save Settings
            </button>
          </div>
        </form>
      </Modal>

      {/* Modals for Import & Print */}
      <StudentImportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        onSuccess={refreshAll}
        classes={allActiveClasses}
      />

      <StudentPdfReportModal
        isOpen={pdfReportModalOpen}
        onClose={() => setPdfReportModalOpen(false)}
        title="Student Information & Admission Directory"
        subtitle={classFilter !== 'all' ? 'Filtered Student Directory' : 'All Enrolled Students'}
        institutionName={user?.organizationName || 'Educational Institution'}
        institutionLogoUrl={logoUrl}
        filtersSummary={`Class: ${classFilter}, Status: ${statusFilter}${dateFrom || dateTo ? `, Date: ${dateFrom || '...'} to ${dateTo || '...'}` : ''}`}
        totalCount={displayedStudents.length}
        students={displayedStudents as unknown as Array<Record<string, unknown>>}
      />

      {/* Confirmations */}
      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onClose={() => setArchiveTarget(null)}
        onConfirm={async () => {
          if (!archiveTarget) return;
          setSaving(true);
          try {
            const nextArchived = archiveTarget.is_archived ? 0 : 1;
            await apiFetch(`/api/org/users/${archiveTarget.id}`, {
              method: 'PATCH',
              body: JSON.stringify({
                isArchived: nextArchived,
                academicStatus: nextArchived ? 'inactive' : 'active',
                status: nextArchived ? 'inactive' : 'active',
              }),
            });
            addToast('success', nextArchived ? 'Student archived' : 'Student restored');
            setArchiveTarget(null);
            await refreshAll();
          } catch (err: unknown) {
            addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
          } finally {
            setSaving(false);
          }
        }}
        title={archiveTarget?.is_archived ? 'Restore Student Record' : 'Archive Student Record'}
        message={`Are you sure you want to ${archiveTarget?.is_archived ? 'restore' : 'archive'} ${archiveTarget?.full_name}?`}
        confirmLabel={archiveTarget?.is_archived ? 'Restore' : 'Archive'}
        loading={saving}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          setSaving(true);
          try {
            await apiFetch(`/api/org/users/${deleteTarget.id}`, { method: 'DELETE' });
            addToast('success', 'Student removed');
            setDeleteTarget(null);
            await refreshAll();
          } catch (err: unknown) {
            addToast('error', 'Failed', err instanceof ApiError ? err.message : undefined);
          } finally {
            setSaving(false);
          }
        }}
        title="Permanently Delete Student Record"
        message={`Are you sure you want to permanently delete ${deleteTarget?.full_name}? This action will permanently remove all associated records including profiles, exam results, marks, attendance, promotions, enrollments, financial dues, guardian links, and portal credentials from the system. This cannot be undone.`}
        confirmLabel="Permanently Delete"
        destructive
        loading={saving}
      />

      {/* Generated Student Login Credentials Modal (Printable & Copyable) */}
      {generatedCredentials && !student360 && !pdfReportModalOpen && (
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
                <h2 className="text-sm font-semibold text-slate-900">Student Login Credentials</h2>
              </div>
              <button
                type="button"
                onClick={() => setGeneratedCredentials(null)}
                className="p-1 text-slate-500 hover:text-slate-900 rounded"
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
                  Student Portal Access Slip
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  Share these login details with the student or guardian. The temporary password can be changed after signing in.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-md p-4">
                <div>
                  <span className="text-[11px] text-slate-500 block">Student Name</span>
                  <span className="font-semibold text-slate-900">{generatedCredentials.fullName}</span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Class</span>
                  <span className="font-semibold text-slate-900">{generatedCredentials.className || 'Assigned'}</span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Numeric Student ID</span>
                  <span className="font-mono font-semibold text-slate-900">{generatedCredentials.studentCode}</span>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 block">Admission Number</span>
                  <span className="font-mono font-semibold text-slate-900">{generatedCredentials.admissionNumber}</span>
                </div>
                <div className="col-span-2 pt-2 border-t border-slate-200">
                  <span className="text-[11px] text-slate-500 block">Login User ID (Permanent &amp; Immutable)</span>
                  <span className="text-base font-mono font-bold text-blue-700 tracking-wide">
                    {generatedCredentials.loginUserId}
                  </span>
                </div>
                <div className="col-span-2">
                  <span className="text-[11px] text-slate-500 block">Temporary Password</span>
                  <span className="text-base font-mono font-bold text-slate-900 tracking-wide">
                    {generatedCredentials.temporaryPassword}
                  </span>
                </div>
              </div>

              <div className="no-print flex flex-wrap items-center justify-end gap-2 pt-2">
                {generatedCredentials.userId && (
                  <button
                    type="button"
                    onClick={() => {
                      const uid = generatedCredentials.userId!;
                      setGeneratedCredentials(null);
                      openStudent360Profile(uid);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>View Admission Document</span>
                  </button>
                )}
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
                          title: 'Student Portal Access Slip',
                          subtitle:
                            'Share these login details with the student or guardian. The temporary password can be changed after signing in.',
                          fullName: generatedCredentials.fullName,
                          roleOrClassLabel: 'Class',
                          roleOrClassValue: generatedCredentials.className || 'Assigned',
                          studentCode: generatedCredentials.studentCode,
                          admissionNumber: generatedCredentials.admissionNumber,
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
    </div>
  );
}
