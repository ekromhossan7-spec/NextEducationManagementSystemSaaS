'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Briefcase,
  Building2,
  RotateCcw,
  Search,
  UserCheck,
  UserSearch,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiFetch } from '../../lib/api';
import { StatusText } from '../ui/StatusText';
import { EmployeeServiceBook } from './EmployeeServiceBook';

interface ServiceBookDirectoryItem {
  user_id: number;
  full_name: string;
  email: string;
  login_user_id: string;
  mobile: string;
  role: string;
  role_display: string;
  employee_code: string;
  designation: string;
  department: string;
  photo_url: string;
  joining_date: string;
  initial_salary: number;
  current_salary: number;
  employment_status: string;
  events_count: number;
  promotions_count: number;
}

const ROLE_LABELS: Record<string, string> = {
  org_owner: 'Institution Owner',
  org_admin: 'Institute Admin',
  academic_admin: 'Academic Admin',
  accountant: 'Accountant',
  teacher: 'Teacher',
  others: 'Others (Staff)',
};

function formatBDT(amount: number | string | null | undefined): string {
  return `৳${Number(amount ?? 0).toLocaleString('en-BD', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

export const ServiceBookDirectoryModule: React.FC = () => {
  const { addToast } = useAuth();
  const [directory, setDirectory] = useState<ServiceBookDirectoryItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Search & Filter states
  const [quickQuery, setQuickQuery] = useState('');
  const [staffIdQuery, setStaffIdQuery] = useState('');
  const [nameQuery, setNameQuery] = useState('');
  const [designationQuery, setDesignationQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');

  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ staff: ServiceBookDirectoryItem[] }>(
        '/api/org/service-book/directory'
      );
      const list = res.staff || [];
      setDirectory(list);
      setSelectedUserId((prev) =>
        prev && list.some((item) => item.user_id === prev) ? prev : null
      );
    } catch (err) {
      addToast(
        'error',
        'Failed to load staff service book directory',
        err instanceof ApiError ? err.message : undefined
      );
    } finally {
      setLoading(false);
    }
  }, [addToast]);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  const uniqueDesignations = useMemo(() => {
    const set = new Set<string>();
    directory.forEach((item) => {
      if (item.designation && item.designation.trim()) {
        set.add(item.designation.trim());
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [directory]);

  const filteredStaff = useMemo(() => {
    const q = quickQuery.trim().toLowerCase();
    const idQ = staffIdQuery.trim().toLowerCase();
    const nameQ = nameQuery.trim().toLowerCase();
    const desigQ = designationQuery.trim().toLowerCase();

    return directory.filter((item) => {
      const empCode = (item.employee_code || '').toLowerCase();
      const loginId = (item.login_user_id || '').toLowerCase();
      const userIdStr = String(item.user_id || '');
      const fullName = (item.full_name || '').toLowerCase();
      const designation = (item.designation || '').toLowerCase();
      const department = (item.department || '').toLowerCase();

      if (
        q &&
        !empCode.includes(q) &&
        !loginId.includes(q) &&
        !userIdStr.includes(q) &&
        !fullName.includes(q) &&
        !designation.includes(q) &&
        !department.includes(q)
      ) {
        return false;
      }

      if (
        idQ &&
        !empCode.includes(idQ) &&
        !loginId.includes(idQ) &&
        !userIdStr.includes(idQ)
      ) {
        return false;
      }

      if (nameQ && !fullName.includes(nameQ)) {
        return false;
      }

      if (desigQ && !designation.includes(desigQ)) {
        return false;
      }

      if (roleFilter !== 'all' && item.role !== roleFilter) {
        return false;
      }

      return true;
    });
  }, [directory, quickQuery, staffIdQuery, nameQuery, designationQuery, roleFilter]);

  const hasActiveFilters = Boolean(
    quickQuery.trim() ||
      staffIdQuery.trim() ||
      nameQuery.trim() ||
      designationQuery.trim() ||
      roleFilter !== 'all'
  );

  const handleResetFilters = () => {
    setQuickQuery('');
    setStaffIdQuery('');
    setNameQuery('');
    setDesignationQuery('');
    setRoleFilter('all');
    setSelectedUserId(null);
  };

  const selectedStaff = useMemo(
    () => directory.find((item) => item.user_id === selectedUserId) || null,
    [directory, selectedUserId]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Service Book</h1>
          <p className="text-sm text-slate-500 mt-1">
            Search and filter teachers and staff by Staff ID Number, Staff Name, or Designation to
            view and manage their complete Employee Service Book.
          </p>
        </div>
        {selectedStaff && (
          <button
            type="button"
            onClick={() => setSelectedUserId(null)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer self-start sm:self-auto"
          >
            <UserSearch className="w-3.5 h-3.5" />
            <span>Show Full Directory</span>
          </button>
        )}
      </div>

      {/* Search & Filter Controls */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={quickQuery}
              onChange={(e) => setQuickQuery(e.target.value)}
              placeholder="Quick search by Staff ID Number, Staff Name, or Designation (complete or partial)..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>
          {(hasActiveFilters || selectedUserId !== null) && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear Filters</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Staff ID Number
            </label>
            <input
              type="text"
              value={staffIdQuery}
              onChange={(e) => setStaffIdQuery(e.target.value)}
              placeholder="e.g., TCH-001, EMP-005..."
              className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Staff Name
            </label>
            <input
              type="text"
              value={nameQuery}
              onChange={(e) => setNameQuery(e.target.value)}
              placeholder="Enter complete or partial name..."
              className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Designation
            </label>
            <input
              type="text"
              list="service-book-designation-options"
              value={designationQuery}
              onChange={(e) => setDesignationQuery(e.target.value)}
              placeholder="e.g., Senior Teacher, Clerk..."
              className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
            <datalist id="service-book-designation-options">
              {uniqueDesignations.map((desig) => (
                <option key={desig} value={desig} />
              ))}
            </datalist>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Role
            </label>
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            >
              <option value="all">All Teachers &amp; Staff</option>
              <option value="teacher">Teacher</option>
              <option value="org_admin">Institute Admin</option>
              <option value="academic_admin">Academic Admin</option>
              <option value="accountant">Accountant</option>
              <option value="others">Others (Staff)</option>
              <option value="org_owner">Institution Owner</option>
            </select>
          </div>
        </div>
      </div>

      {/* Matching Staff Results Directory */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UserSearch className="w-4 h-4 text-slate-600" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
              {hasActiveFilters
                ? `Matching Staff & Teachers (${filteredStaff.length})`
                : `Staff & Teacher Service Directory (${filteredStaff.length})`}
            </h2>
          </div>
          <span className="text-xs text-slate-500">
            Select a staff member to inspect and manage their Service Book
          </span>
        </div>

        {loading ? (
          <div className="p-6 space-y-2.5">
            <div className="h-12 bg-slate-100 rounded animate-pulse" />
            <div className="h-12 bg-slate-100 rounded animate-pulse" />
            <div className="h-12 bg-slate-100 rounded animate-pulse" />
          </div>
        ) : filteredStaff.length === 0 ? (
          <div className="p-10 text-center">
            <UserCheck className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-medium text-slate-800 mt-2.5">
              No matching staff members found
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Try adjusting the Staff ID Number, Staff Name, Designation, or Role filter.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
            {filteredStaff.map((member) => {
              const isSelected = selectedUserId === member.user_id;
              const initials = (member.full_name || 'EM')
                .split(/\s+/)
                .map((part) => part[0] || '')
                .join('')
                .toUpperCase()
                .slice(0, 2);

              return (
                <button
                  key={member.user_id}
                  type="button"
                  onClick={() => setSelectedUserId(member.user_id)}
                  className={`w-full px-4 py-3 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors cursor-pointer ${
                    isSelected ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {member.photo_url ? (
                      <img
                        src={member.photo_url}
                        alt={member.full_name}
                        className="w-10 h-10 rounded-lg object-cover border border-slate-200 shrink-0"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-lg bg-slate-100 border border-slate-200 text-slate-700 font-semibold text-xs flex items-center justify-center shrink-0">
                        {initials}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {member.full_name}
                        </p>
                        <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 border border-slate-200">
                          {member.employee_code}
                        </span>
                        {member.login_user_id && member.login_user_id !== member.employee_code && (
                          <span className="font-mono text-[11px] text-slate-500">
                            Login ID: {member.login_user_id}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600 mt-0.5">
                        <span className="font-medium text-slate-800">{member.designation}</span>
                        <span>·</span>
                        <span>{ROLE_LABELS[member.role] || member.role_display || member.role}</span>
                        {member.department && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-1 text-slate-500">
                              <Building2 className="w-3 h-3" />
                              {member.department}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 sm:gap-4 shrink-0 justify-between sm:justify-end">
                    <div className="text-left sm:text-right text-xs">
                      <p className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatBDT(member.current_salary)}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono">
                        Joined {member.joining_date}
                      </p>
                    </div>
                    <StatusText status={member.employment_status || 'active'} />
                    <span
                      className={`text-xs font-semibold whitespace-nowrap ${
                        isSelected ? 'text-blue-800' : 'text-blue-700'
                      }`}
                    >
                      {isSelected ? 'Viewing Book' : 'Open Service Book →'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Selected Staff Member's Full Service Book */}
      {selectedUserId ? (
        <EmployeeServiceBook
          key={selectedUserId}
          userId={selectedUserId}
          mode="admin"
          onUpdated={loadDirectory}
        />
      ) : (
        !loading &&
        filteredStaff.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
            <Briefcase className="w-9 h-9 text-slate-300 mx-auto" />
            <h2 className="text-base font-medium text-slate-900 mt-3">
              Select a Teacher or Staff Member
            </h2>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Choose any staff member from the matching directory above to view their full Service
              Book, employment information, promotion history, salary increments, and PDF export.
            </p>
          </div>
        )
      )}
    </div>
  );
};
