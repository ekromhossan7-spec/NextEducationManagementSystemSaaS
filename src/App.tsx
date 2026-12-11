'use client';

import React, { Suspense, lazy } from 'react';
import { ToastContainer } from './components/ui/ToastContainer';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeUiProvider } from './context/ThemeUiContext';
import { AuthPage } from './views/AuthPage';
import { OthersDashboard } from './views/OthersDashboard';

const GuardianDashboard = lazy(() =>
  import('./views/GuardianDashboard').then((m) => ({ default: m.GuardianDashboard }))
);
const OrgAdminDashboard = lazy(() =>
  import('./views/OrgAdminDashboard').then((m) => ({ default: m.OrgAdminDashboard }))
);
const StudentDashboard = lazy(() =>
  import('./views/StudentDashboard').then((m) => ({ default: m.StudentDashboard }))
);
const SuperAdminDashboard = lazy(() =>
  import('./views/SuperAdminDashboard').then((m) => ({ default: m.SuperAdminDashboard }))
);
const TeacherDashboard = lazy(() =>
  import('./views/TeacherDashboard').then((m) => ({ default: m.TeacherDashboard }))
);

function FullscreenLoader({ label = 'Loading EduManage SaaS...' }: { label?: string }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50">
      <div className="flex flex-col items-center gap-3">
        <div className="w-7 h-7 border-2 border-blue-700 border-t-transparent rounded-full animate-spin" />
        <p className="text-xs font-medium text-slate-500">{label}</p>
      </div>
    </div>
  );
}

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'An unexpected error occurred.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-6 text-center space-y-3">
            <h1 className="text-lg font-semibold text-slate-900">Something went wrong</h1>
            <p className="text-sm text-slate-600">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppRouter() {
  const { user, isBooting, logout } = useAuth();

  if (isBooting) {
    return <FullscreenLoader />;
  }

  if (!user) {
    return <AuthPage />;
  }

  if (!user.roles || user.roles.length === 0 || user.primaryRole === 'unassigned') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-6 text-center space-y-3">
          <h1 className="text-lg font-semibold text-slate-900">No Active Role Assigned</h1>
          <p className="text-sm text-slate-600">
            Your account does not currently have an active portal role assigned. Please contact your institution administrator or Super Admin.
          </p>
          <button
            type="button"
            onClick={() => void logout()}
            className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  const renderPortal = () => {
    switch (user.primaryRole) {
      case 'super_admin':
        return <SuperAdminDashboard />;
      case 'org_owner':
      case 'org_admin':
      case 'academic_admin':
      case 'accountant':
        return <OrgAdminDashboard />;
      case 'teacher':
        return <TeacherDashboard />;
      case 'guardian':
        return <GuardianDashboard />;
      case 'student':
        return <StudentDashboard />;
      case 'others':
        return <OthersDashboard />;
      default:
        return (
          <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
            <div className="max-w-md w-full bg-white border border-slate-200 rounded-lg p-6 text-center space-y-3">
              <h1 className="text-lg font-semibold text-slate-900">Portal Unavailable</h1>
              <p className="text-sm text-slate-600">
                No dashboard matches your current role assignment. Please contact support.
              </p>
              <button
                type="button"
                onClick={() => void logout()}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
              >
                Sign Out
              </button>
            </div>
          </div>
        );
    }
  };

  return <Suspense fallback={<FullscreenLoader label="Loading portal..." />}>{renderPortal()}</Suspense>;
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <ThemeUiProvider>
          <AppRouter />
          <ToastContainer />
        </ThemeUiProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
