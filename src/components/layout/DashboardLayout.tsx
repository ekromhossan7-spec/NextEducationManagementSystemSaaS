'use client';

import React, { useEffect, useState } from 'react';
import {
  CalendarClock,
  ChevronDown,
  ChevronRight,
  GraduationCap,
  LogOut,
  Menu,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useUiConfig } from '../../context/ThemeUiContext';
import { getContrastingTextColor } from '../../lib/uiRegistry';

export interface NavSubItem {
  id: string;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
}

export interface NavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  children?: NavSubItem[];
  featured?: boolean;
  section?: string;
}

interface DashboardLayoutProps {
  navItems: NavItem[];
  activeTab: string;
  onTabChange: (tabId: string) => void;
  breadcrumbSection: string;
  breadcrumbCurrent: string;
  headerAction?: React.ReactNode;
  children: React.ReactNode;
}

const ROLE_LABELS: Record<string, string> = {
  super_admin: 'Super Admin',
  org_owner: 'Institution Owner',
  org_admin: 'Institution Admin',
  academic_admin: 'Academic Admin',
  accountant: 'Accountant',
  teacher: 'Teacher',
  student: 'Student',
  guardian: 'Guardian',
  others: 'Others',
};

const SUB_STATUS_STYLES: Record<string, { label: string; classes: string }> = {
  active: { label: 'Active', classes: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  expiring_soon: { label: 'Expiring Soon', classes: 'bg-amber-50 text-amber-800 border-amber-300' },
  expired: { label: 'Expired', classes: 'bg-rose-50 text-rose-800 border-rose-300' },
  suspended: { label: 'Suspended', classes: 'bg-slate-100 text-slate-700 border-slate-300' },
};

export function DashboardLayout({
  navItems,
  activeTab,
  onTabChange,
  breadcrumbSection,
  breadcrumbCurrent,
  headerAction,
  children,
}: DashboardLayoutProps) {
  const { user, logout } = useAuth();
  const { isThemedScope, themedStyleVars, logoUrl, brandColor, t } = useUiConfig();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    navItems.forEach((item) => {
      if (item.featured && item.children && item.children.length > 0) {
        initial[item.id] = true;
      }
    });
    return initial;
  });

  useEffect(() => {
    setLogoFailed(false);
  }, [logoUrl]);

  useEffect(() => {
    setExpandedGroups((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const item of navItems) {
        if (item.featured && item.children?.length && next[item.id] === undefined) {
          next[item.id] = true;
          changed = true;
        }
        if (item.children?.some((child) => child.id === activeTab) && !next[item.id]) {
          next[item.id] = true;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [activeTab, navItems]);

  const isInstituteUser = Boolean(user && user.primaryRole !== 'super_admin');
  const showInstituteLogo = isInstituteUser && Boolean(logoUrl) && !logoFailed;
  const showTopbarSubscription = Boolean(
    user &&
      ['org_owner', 'org_admin', 'academic_admin'].includes(user.primaryRole) &&
      user.subscription
  );

  const handleNavClick = (id: string) => {
    onTabChange(id);
    setMobileOpen(false);
  };

  const handleGroupToggle = (item: NavItem) => {
    const children = item.children || [];
    const hasActiveChild = children.some((c) => c.id === activeTab);
    const isCurrentlyOpen = Boolean(expandedGroups[item.id]);

    if (!isCurrentlyOpen) {
      setExpandedGroups((prev) => ({ ...prev, [item.id]: true }));
      if (!hasActiveChild && children.length > 0) {
        onTabChange(children[0].id);
        setMobileOpen(false);
      }
      return;
    }

    setExpandedGroups((prev) => ({ ...prev, [item.id]: false }));
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 ui-sidebar">
      <div className="h-14 flex items-center gap-2.5 px-4 border-b ui-sidebar-divider shrink-0">
        {showInstituteLogo ? (
          <img
            src={logoUrl}
            alt={user?.organizationName || 'Institute Logo'}
            referrerPolicy="no-referrer"
            onError={() => setLogoFailed(true)}
            className="w-8 h-8 rounded-md object-cover border ui-sidebar-divider bg-white shrink-0"
          />
        ) : (
          <div
            className="w-7 h-7 rounded-md bg-blue-700 text-white flex items-center justify-center shrink-0"
            style={
              brandColor
                ? { backgroundColor: brandColor, color: getContrastingTextColor(brandColor) }
                : undefined
            }
          >
            <GraduationCap className="w-4 h-4" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold tracking-tight text-slate-900 truncate ui-sidebar-heading leading-tight">
            {isInstituteUser && user?.organizationName
              ? user.organizationName
              : t('app.brandName', 'EduManage')}
          </p>
          <p className="text-[11px] truncate ui-sidebar-subtext leading-tight mt-0.5">
            {user ? ROLE_LABELS[user.primaryRole] || user.primaryRole : ''}
            {user?.organizationCode && isInstituteUser ? ` · ${user.organizationCode}` : ''}
          </p>
        </div>
      </div>

      <nav className="flex-1 px-2.5 py-2.5 space-y-0.5 overflow-y-auto" aria-label="Dashboard navigation">
        {navItems.map((item, idx) => {
          const Icon = item.icon;
          const children = item.children;
          const prevSection = idx > 0 ? navItems[idx - 1].section : undefined;
          const showSectionHeader = Boolean(item.section && item.section !== prevSection);

          const sectionHeading = showSectionHeader ? (
            <div
              className={`${idx > 0 ? 'pt-3 mt-2 border-t ui-sidebar-divider' : ''} px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider ui-sidebar-section-label`}
            >
              {item.section}
            </div>
          ) : null;

          if (children && children.length > 0) {
            const hasActiveChild = children.some((c) => c.id === activeTab);
            const isOpen = Boolean(expandedGroups[item.id] ?? (item.featured || hasActiveChild));

            return (
              <React.Fragment key={item.id}>
                {sectionHeading}
                <div className="space-y-0.5">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => handleGroupToggle(item)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 text-[13px] rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      hasActiveChild
                        ? 'ui-sidebar-item font-semibold'
                        : 'ui-sidebar-item font-medium'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {isOpen ? (
                      <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-70" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-70" />
                    )}
                  </button>

                  {isOpen && (
                    <div className="ml-4 pl-2.5 py-0.5 space-y-0.5 border-l ui-sidebar-tree">
                      {children.map((child) => {
                        const childActive = activeTab === child.id;
                        const ChildIcon = child.icon;
                        return (
                          <button
                            key={child.id}
                            type="button"
                            onClick={() => handleNavClick(child.id)}
                            className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 text-[12.5px] rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                              childActive
                                ? 'bg-blue-50 text-blue-800 font-semibold ui-sidebar-item-active'
                                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-medium ui-sidebar-item'
                            }`}
                          >
                            {ChildIcon && <ChildIcon className="w-3.5 h-3.5 shrink-0" />}
                            <span className="truncate">{child.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </React.Fragment>
            );
          }

          const isActive = activeTab === item.id;
          return (
            <React.Fragment key={item.id}>
              {sectionHeading}
              <button
                type="button"
                onClick={() => handleNavClick(item.id)}
                className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-blue-50 text-blue-800 font-semibold ui-sidebar-item-active'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-medium ui-sidebar-item'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            </React.Fragment>
          );
        })}

        <div className="pt-2.5 mt-2.5 border-t ui-sidebar-divider">
          <button
            type="button"
            onClick={() => handleNavClick('profile')}
            className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 text-[13px] rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'profile'
                ? 'bg-blue-50 text-blue-800 font-semibold ui-sidebar-item-active'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 font-medium ui-sidebar-item'
            }`}
          >
            <UserIcon className="w-4 h-4 shrink-0" />
            <span className="truncate">{t('nav.profile', 'Personal Profile')}</span>
          </button>
        </div>
      </nav>

      <div className="p-2.5 border-t ui-sidebar-divider shrink-0 space-y-2">
        <div className="px-2">
          <p className="text-xs font-semibold text-slate-900 truncate ui-sidebar-heading">{user?.fullName}</p>
          <p className="text-[11px] text-slate-500 truncate ui-sidebar-subtext">{user?.email}</p>
        </div>
        <button
          type="button"
          onClick={logout}
          className="w-full flex items-center justify-center gap-2 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ui-sidebar-signout"
        >
          <LogOut className="w-3.5 h-3.5 shrink-0" />
          <span>{t('nav.signOut', 'Sign Out')}</span>
        </button>
      </div>
    </div>
  );

  const subMeta = user?.subscription
    ? SUB_STATUS_STYLES[user.subscription.computedStatus] || SUB_STATUS_STYLES.active
    : null;

  return (
    <div
      data-ui-themed={isThemedScope ? 'true' : undefined}
      style={isThemedScope ? themedStyleVars : undefined}
      className="min-h-screen flex bg-slate-50 text-slate-900"
    >
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative w-64 max-w-[80vw] h-full z-10">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              className="absolute top-3.5 right-3 p-1.5 text-slate-500 hover:text-slate-900 rounded-md z-20"
            >
              <X className="w-4 h-4" />
            </button>
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-20 ui-topbar">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md ui-topbar-icon"
            >
              <Menu className="w-5 h-5" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
              {showInstituteLogo && (
                <img
                  src={logoUrl}
                  alt={user?.organizationName || 'Institute Logo'}
                  referrerPolicy="no-referrer"
                  onError={() => setLogoFailed(true)}
                  className="w-6 h-6 rounded object-cover border border-slate-200 shrink-0 sm:hidden"
                />
              )}
              <span className="text-slate-500 truncate hidden sm:inline ui-topbar-muted">
                {user?.organizationName || `${t('app.brandName', 'EduManage')} SaaS`}
              </span>
              <span className="text-slate-300 hidden sm:inline ui-topbar-muted" aria-hidden="true">/</span>
              <span className="text-slate-500 truncate ui-topbar-muted">{breadcrumbSection}</span>
              <span className="text-slate-300 ui-topbar-muted" aria-hidden="true">/</span>
              <span className="font-semibold text-slate-900 truncate ui-topbar-text">{breadcrumbCurrent}</span>
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {showTopbarSubscription && user?.subscription && subMeta && (
              <div
                className={`hidden md:flex items-center gap-2 px-2.5 py-1 rounded-md border text-xs whitespace-nowrap ${subMeta.classes}`}
                title={`Plan: ${user.subscription.planName} | Start: ${user.subscription.startDate || 'N/A'} | Expiry: ${user.subscription.expiryDate || 'N/A'}`}
              >
                <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                <span className="font-semibold">{subMeta.label}</span>
                <span className="opacity-60">·</span>
                <span className="font-mono tabular-nums font-medium">
                  Exp: {user.subscription.expiryDate || 'N/A'}
                  {user.subscription.daysRemaining !== null && user.subscription.computedStatus !== 'expired'
                    ? ` (${user.subscription.daysRemaining}d)`
                    : ''}
                </span>
              </div>
            )}
            {headerAction}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-5 lg:p-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}

