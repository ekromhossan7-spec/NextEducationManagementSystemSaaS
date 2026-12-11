'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Award,
  Banknote,
  Bell,
  BookOpen,
  Briefcase,
  Building2,
  CalendarCheck2,
  ClipboardEdit,
  ClipboardList,
  FileSpreadsheet,
  LayoutDashboard,
  Table2,
  Users,
} from 'lucide-react';
import { AssignmentsModule } from '../components/institution/AssignmentsModule';
import { AttendanceModule } from '../components/institution/AttendanceModule';
import { EmployeeServiceBook } from '../components/institution/EmployeeServiceBook';
import { ExaminationModule } from '../components/institution/ExaminationModule';
import { GovernanceModule } from '../components/institution/GovernanceModule';
import { StaffSalaryManagementModule } from '../components/institution/StaffSalaryManagementModule';
import { DashboardLayout, type NavItem } from '../components/layout/DashboardLayout';
import { DataTable, type ColumnDef } from '../components/ui/DataTable';
import { Modal } from '../components/ui/Modal';
import { StatusText } from '../components/ui/StatusText';
import { useAuth } from '../context/AuthContext';
import { useUiConfig } from '../context/ThemeUiContext';
import { ApiError, apiFetch } from '../lib/api';
import { ProfilePage } from './ProfilePage';

interface TeacherClassRow {
  id: number;
  name: string;
  code: string;
  grade_level: string;
  schedule: string;
  room: string;
  student_count: number;
}

interface SubjectAssignmentRow {
  id: number;
  class_name: string;
  class_code: string;
  subject_name: string;
  subject_code: string;
  full_marks: number;
  pass_marks: number;
}

interface RosterStudent {
  id: number;
  full_name: string;
  email: string;
  status: string;
  student_code: string;
  roll_number: string;
  guardian_phone?: string;
  present_address?: string;
}

const TEACHER_EXAM_TABS: Record<string, 'exams' | 'marks' | 'results' | 'tabulation'> = {
  'exam-management': 'exams',
  'exam-marks': 'marks',
  'exam-results': 'results',
  'exam-tabulation': 'tabulation',
  marks: 'marks',
  results: 'results',
};

export function TeacherDashboard() {
  const { user, addToast } = useAuth();
  const { t, logoUrl } = useUiConfig();
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [organization, setOrganization] = useState<{
    name: string;
    code: string;
    email: string;
    phone: string;
    address: string;
    institution_type?: string;
    logo_url?: string;
  } | null>(null);

  const navItems: NavItem[] = [
    { id: 'overview', label: t('nav.teacherOverview', 'Teacher Overview'), icon: LayoutDashboard },
    { id: 'classes', label: t('nav.teacherClasses', 'Assigned Classes'), icon: BookOpen },
    { id: 'attendance', label: t('nav.attendance', 'Attendance'), icon: CalendarCheck2 },
    {
      id: 'exam-grading-group',
      label: t('nav.examGrading', 'Examination & Grading'),
      icon: Award,
      featured: true,
      children: [
        { id: 'exam-management', label: t('nav.examManagement', 'Examination'), icon: FileSpreadsheet },
        { id: 'exam-marks', label: t('nav.markEntry', 'Mark Entry'), icon: ClipboardEdit },
        { id: 'exam-results', label: t('nav.examResult', 'Result'), icon: Award },
        { id: 'exam-tabulation', label: t('nav.tabulation', 'Tabulation'), icon: Table2 },
      ],
    },
    { id: 'assignments', label: t('nav.assignments', 'Assignments'), icon: ClipboardList },
    { id: 'my-salary', label: t('nav.mySalary', 'My Salary'), icon: Banknote },
    { id: 'my-service-book', label: t('nav.myServiceBook', 'My Service Book'), icon: Briefcase },
    { id: 'notices', label: t('nav.teacherNotices', 'Notice Board'), icon: Bell },
  ];
  const [teacherProfile, setTeacherProfile] = useState<{
    employee_code: string;
    designation: string;
    department: string;
    qualification: string;
    hire_date: string;
  } | null>(null);
  const [classes, setClasses] = useState<TeacherClassRow[]>([]);
  const [subjectAssignments, setSubjectAssignments] = useState<SubjectAssignmentRow[]>([]);
  const [pendingGradingCount, setPendingGradingCount] = useState(0);
  const [search, setSearch] = useState('');

  // Roster modal
  const [rosterOpen, setRosterOpen] = useState(false);
  const [rosterClass, setRosterClass] = useState<{ id: number; name: string; code: string } | null>(null);
  const [rosterStudents, setRosterStudents] = useState<RosterStudent[]>([]);
  const [rosterLoading, setRosterLoading] = useState(false);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{
        organization: typeof organization;
        teacherProfile: typeof teacherProfile;
        classes: TeacherClassRow[];
        subjectAssignments: SubjectAssignmentRow[];
        pendingGradingCount: number;
      }>('/api/teacher/dashboard');
      setOrganization(data.organization);
      setTeacherProfile(data.teacherProfile);
      setClasses(data.classes);
      setSubjectAssignments(data.subjectAssignments || []);
      setPendingGradingCount(data.pendingGradingCount || 0);
    } catch (err) {
      addToast('error', 'Failed to load teacher data', err instanceof ApiError ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const openRoster = async (cls: TeacherClassRow) => {
    setRosterClass({ id: cls.id, name: cls.name, code: cls.code });
    setRosterOpen(true);
    setRosterLoading(true);
    try {
      const data = await apiFetch<{ students: RosterStudent[] }>(`/api/teacher/classes/${cls.id}/students`);
      setRosterStudents(data.students);
    } catch (err) {
      addToast('error', 'Failed to load class roster', err instanceof ApiError ? err.message : undefined);
    } finally {
      setRosterLoading(false);
    }
  };

  const totalStudentsAssigned = classes.reduce((sum, c) => sum + Number(c.student_count || 0), 0);

  const filteredClasses = classes.filter((c) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      c.name.toLowerCase().includes(q) ||
      c.code.toLowerCase().includes(q) ||
      c.grade_level.toLowerCase().includes(q)
    );
  });

  const columns: ColumnDef<TeacherClassRow>[] = [
    {
      key: 'name',
      header: 'Class Name',
      render: (row) => (
        <div>
          <p className="font-medium text-slate-900">{row.name}</p>
          <p className="text-xs font-mono text-slate-500">{row.code}</p>
        </div>
      ),
    },
    {
      key: 'grade',
      header: 'Grade Level',
      render: (row) => <span>{row.grade_level || '—'}</span>,
    },
    {
      key: 'schedule',
      header: 'Schedule',
      render: (row) => <span>{row.schedule || 'Not scheduled'}</span>,
    },
    {
      key: 'room',
      header: 'Room',
      render: (row) => <span className="font-mono text-xs">{row.room || '—'}</span>,
    },
    {
      key: 'students',
      header: 'Enrolled Students',
      align: 'right',
      render: (row) => <span className="font-mono tabular-nums font-medium">{row.student_count}</span>,
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (row) => (
        <button
          type="button"
          onClick={() => openRoster(row)}
          className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition-colors whitespace-nowrap"
        >
          View Roster
        </button>
      ),
    },
  ];

  const breadcrumbCurrent = (() => {
    if (activeTab === 'profile') return t('nav.profile', 'Personal Profile');
    for (const item of navItems) {
      if (item.id === activeTab) return item.label;
      if (item.children) {
        const matched = item.children.find((c) => c.id === activeTab);
        if (matched) return matched.label;
      }
    }
    return t('nav.overview', 'Overview');
  })();

  return (
    <DashboardLayout
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      breadcrumbSection="Teacher Portal"
      breadcrumbCurrent={breadcrumbCurrent}
    >
      {activeTab === 'profile' ? (
        <ProfilePage />
      ) : TEACHER_EXAM_TABS[activeTab] ? (
        <ExaminationModule initialView={TEACHER_EXAM_TABS[activeTab]} />
      ) : activeTab === 'attendance' ? (
        <AttendanceModule />
      ) : activeTab === 'assignments' ? (
        <AssignmentsModule />
      ) : activeTab === 'my-salary' ? (
        <StaffSalaryManagementModule mode="staff" />
      ) : activeTab === 'my-service-book' ? (
        <EmployeeServiceBook mode="self" />
      ) : activeTab === 'notices' ? (
        <GovernanceModule initialTab="notices" noticesOnly />
      ) : activeTab === 'classes' ? (
        <div className="space-y-5">
          <div>
            <h1 className="text-2xl font-semibold text-slate-900">Assigned Classes & Subjects</h1>
            <p className="text-sm text-slate-500 mt-1">
              Classes and subject sections assigned to you within {organization?.name || 'your institution'}.
            </p>
          </div>

          <DataTable
            data={filteredClasses}
            columns={columns}
            keyExtractor={(r) => r.id}
            loading={loading}
            searchValue={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search assigned classes..."
            emptyTitle="No classes assigned yet"
            emptyDescription="Your academic administrator has not assigned any classes or subjects to your account yet."
          />

          {subjectAssignments.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
                <h2 className="text-sm font-semibold text-slate-900">Subject Teaching Schedule</h2>
              </div>
              <div className="divide-y divide-slate-100">
                {subjectAssignments.map((sa) => (
                  <div key={sa.id} className="px-4 py-3 flex items-center justify-between text-sm">
                    <div>
                      <p className="font-medium text-slate-900">
                        {sa.subject_name} <span className="font-mono text-xs text-slate-500">({sa.subject_code})</span>
                      </p>
                      <p className="text-xs text-slate-500">{sa.class_name}</p>
                    </div>
                    <span className="font-mono text-xs text-slate-600 tabular-nums">
                      Full {sa.full_marks} · Pass {sa.pass_marks}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          <div className="flex items-center gap-3.5">
            {(organization?.logo_url || logoUrl) && (
              <img
                src={organization?.logo_url || logoUrl}
                alt={organization?.name || 'Institute Logo'}
                referrerPolicy="no-referrer"
                className="w-11 h-11 rounded-lg object-cover border border-slate-200 bg-white shrink-0"
              />
            )}
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">Welcome, {user?.fullName}</h1>
              <p className="text-sm text-slate-500 mt-0.5">
                Faculty portal for {organization?.name || user?.organizationName || 'your institution'}
                {organization?.code ? ` (${organization.code})` : ''}.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Assigned Classes</span>
                <BookOpen className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-3xl font-semibold text-slate-900 tabular-nums mt-2">
                {loading ? '—' : classes.length}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">{subjectAssignments.length} subject assignments</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Enrolled Students</span>
                <Users className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-3xl font-semibold text-slate-900 tabular-nums mt-2">
                {loading ? '—' : totalStudentsAssigned}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Pending Evaluations</span>
                <ClipboardList className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-3xl font-semibold text-amber-700 tabular-nums mt-2">
                {loading ? '—' : pendingGradingCount}
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('assignments')}
                className="text-xs font-medium text-blue-700 hover:underline mt-1"
              >
                Review submissions →
              </button>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Department</span>
                <Building2 className="w-4 h-4 text-slate-400" />
              </div>
              <p className="text-lg font-semibold text-slate-900 mt-2 truncate">
                {teacherProfile?.department || 'General Faculty'}
              </p>
              <p className="text-xs font-mono text-slate-500 mt-0.5">
                {teacherProfile?.employee_code || '—'}
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <h2 className="text-base font-semibold text-slate-900 mb-4">Faculty Profile & Quick Actions</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
              <div>
                <p className="text-xs text-slate-500">Designation</p>
                <p className="font-medium text-slate-900 mt-0.5">{teacherProfile?.designation || 'Teacher'}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Qualification</p>
                <p className="text-slate-900 mt-0.5">{teacherProfile?.qualification || 'Not specified'}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Hire Date</p>
                <p className="tabular-nums text-slate-900 mt-0.5">{teacherProfile?.hire_date || '—'}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('exam-marks')}
                  className="px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
                >
                  Enter Exam Marks
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('my-service-book')}
                  className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
                >
                  My Service Book
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Your Assigned Classes</h2>
              <button
                type="button"
                onClick={() => setActiveTab('classes')}
                className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
              >
                View all classes
              </button>
            </div>
            <DataTable
              data={classes}
              columns={columns}
              keyExtractor={(r) => r.id}
              loading={loading}
              emptyTitle="No classes assigned"
              emptyDescription="Once your academic administrator assigns a class or subject to you, it will appear here."
            />
          </div>
        </div>
      )}

      <Modal
        open={rosterOpen}
        onClose={() => setRosterOpen(false)}
        title={rosterClass ? `Class Roster: ${rosterClass.name}` : 'Class Roster'}
        description={rosterClass ? `Code: ${rosterClass.code}` : undefined}
        maxWidth="lg"
      >
        {rosterLoading ? (
          <div className="space-y-2 py-4">
            <div className="h-10 bg-slate-100 rounded animate-pulse" />
            <div className="h-10 bg-slate-100 rounded animate-pulse" />
          </div>
        ) : rosterStudents.length === 0 ? (
          <p className="text-sm text-slate-500 py-6 text-center">
            No students are currently enrolled in this class.
          </p>
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-md">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="px-3 py-2 text-xs font-semibold text-slate-600">Roll</th>
                  <th className="px-3 py-2 text-xs font-semibold text-slate-600">Student</th>
                  <th className="px-3 py-2 text-xs font-semibold text-slate-600">ID</th>
                  <th className="px-3 py-2 text-xs font-semibold text-slate-600">Guardian Phone</th>
                  <th className="px-3 py-2 text-xs font-semibold text-slate-600">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rosterStudents.map((s) => (
                  <tr key={s.id}>
                    <td className="px-3 py-2 font-mono text-xs text-slate-700">{s.roll_number || '—'}</td>
                    <td className="px-3 py-2">
                      <p className="font-medium text-slate-900">{s.full_name}</p>
                      <p className="text-xs text-slate-500">{s.email}</p>
                    </td>
                    <td className="px-3 py-2 font-mono text-xs text-slate-600">{s.student_code}</td>
                    <td className="px-3 py-2 font-mono text-xs text-slate-600">{s.guardian_phone || 'Restricted'}</td>
                    <td className="px-3 py-2"><StatusText status={s.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>
    </DashboardLayout>
  );
}
