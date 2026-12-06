'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Edit2, Pin, Plus, Search, Trash2, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiFetch } from '../../lib/api';
import type { OrganizationRecord, PlatformAnnouncementRecord } from '../../types/index';

interface PlatformAnnouncementsManagerProps {
  organizations: OrganizationRecord[];
}

export function PlatformAnnouncementsManager({ organizations }: PlatformAnnouncementsManagerProps) {
  const { addToast } = useAuth();
  const [announcements, setAnnouncements] = useState<PlatformAnnouncementRecord[]>([]);
  const [loadingAnnouncements, setLoadingAnnouncements] = useState(false);
  const [annSearch, setAnnSearch] = useState('');
  const [annModalOpen, setAnnModalOpen] = useState(false);
  const [editingAnn, setEditingAnn] = useState<PlatformAnnouncementRecord | null>(null);
  const [annForm, setAnnForm] = useState({
    title: '',
    message: '',
    priority: 'normal' as 'low' | 'normal' | 'high' | 'urgent',
    displayCategory: 'important' as 'pinned' | 'normal' | 'important' | 'warning' | 'general',
    isPinned: false,
    isPublished: true,
    targetAll: true,
    targetOrganizationIds: [] as number[],
    publishDate: '',
    expiryDate: '',
  });
  const [savingAnn, setSavingAnn] = useState(false);

  const loadAnnouncements = useCallback(async () => {
    setLoadingAnnouncements(true);
    try {
      const data = await apiFetch<{ announcements: PlatformAnnouncementRecord[] }>('/api/super-admin/announcements');
      setAnnouncements(data.announcements || []);
    } catch (err) {
      addToast('error', 'Load Failed', err instanceof ApiError ? err.message : 'Unable to load announcements.');
    } finally {
      setLoadingAnnouncements(false);
    }
  }, [addToast]);

  useEffect(() => {
    loadAnnouncements();
  }, [loadAnnouncements]);

  const openCreateAnnouncement = () => {
    setEditingAnn(null);
    setAnnForm({
      title: '',
      message: '',
      priority: 'normal',
      displayCategory: 'important',
      isPinned: false,
      isPublished: true,
      targetAll: true,
      targetOrganizationIds: [],
      publishDate: '',
      expiryDate: '',
    });
    setAnnModalOpen(true);
  };

  const openEditAnnouncement = (ann: PlatformAnnouncementRecord) => {
    setEditingAnn(ann);
    setAnnForm({
      title: ann.title || '',
      message: ann.message || '',
      priority: ann.priority || 'normal',
      displayCategory: ann.display_category || 'general',
      isPinned: Number(ann.is_pinned) === 1,
      isPublished: Number(ann.is_published) === 1,
      targetAll: Number(ann.target_all) === 1,
      targetOrganizationIds: ann.target_organization_ids || [],
      publishDate: ann.publish_date || '',
      expiryDate: ann.expiry_date || '',
    });
    setAnnModalOpen(true);
  };

  const handleSaveAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAnn(true);
    try {
      const endpoint = editingAnn
        ? `/api/super-admin/announcements/${editingAnn.id}`
        : '/api/super-admin/announcements';
      const method = editingAnn ? 'PATCH' : 'POST';
      const res = await apiFetch<{ message: string }>(endpoint, {
        method,
        body: JSON.stringify(annForm),
      });
      addToast('success', editingAnn ? 'Announcement Updated' : 'Announcement Created', res.message);
      setAnnModalOpen(false);
      await loadAnnouncements();
    } catch (err) {
      addToast('error', 'Save Failed', err instanceof ApiError ? err.message : 'Unable to save announcement.');
    } finally {
      setSavingAnn(false);
    }
  };

  const handleQuickPatchAnnouncement = async (
    ann: PlatformAnnouncementRecord,
    patch: { isPinned?: boolean; isPublished?: boolean }
  ) => {
    try {
      await apiFetch(`/api/super-admin/announcements/${ann.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      await loadAnnouncements();
      addToast('success', 'Updated', 'Announcement status updated.');
    } catch (err) {
      addToast('error', 'Update Failed', err instanceof ApiError ? err.message : 'Unable to update announcement.');
    }
  };

  const handleDeleteAnnouncement = async (ann: PlatformAnnouncementRecord) => {
    try {
      await apiFetch(`/api/super-admin/announcements/${ann.id}`, { method: 'DELETE' });
      await loadAnnouncements();
      addToast('success', 'Deleted', `Removed announcement "${ann.title}".`);
    } catch (err) {
      addToast('error', 'Delete Failed', err instanceof ApiError ? err.message : 'Unable to delete announcement.');
    }
  };

  const filteredAnnouncements = announcements.filter((a) => {
    const q = annSearch.trim().toLowerCase();
    if (!q) return true;
    const orgMatch = (a.target_organizations || []).some(
      (o) => o.name.toLowerCase().includes(q) || o.code.toLowerCase().includes(q)
    );
    return a.title.toLowerCase().includes(q) || a.message.toLowerCase().includes(q) || orgMatch;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Institution Notes &amp; Announcements</h1>
          <p className="text-sm text-slate-500 mt-1">
            Publish pinned notices, warnings, and operational announcements exclusively to institution owners, admins, and academic admins.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateAnnouncement}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap cursor-pointer shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          New Announcement
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={annSearch}
            onChange={(e) => setAnnSearch(e.target.value)}
            placeholder="Search title, content, or institution..."
            className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-md"
          />
        </div>
        <div className="text-xs text-slate-500 font-mono tabular-nums">
          Total Notices: <strong className="text-slate-900">{filteredAnnouncements.length}</strong>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loadingAnnouncements ? (
          <div className="p-10 text-center text-xs text-slate-500">Loading platform announcements...</div>
        ) : filteredAnnouncements.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            No announcements found. Create an announcement to notify selected institutions.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {filteredAnnouncements.map((ann) => {
              const isPinned = Number(ann.is_pinned) === 1;
              const isPublished = Number(ann.is_published) === 1;
              return (
                <div
                  key={ann.id}
                  className="p-4 flex flex-col lg:flex-row lg:items-start justify-between gap-4 hover:bg-slate-50/50"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 text-[11px] font-semibold uppercase rounded bg-slate-100 text-slate-700 border border-slate-200">
                        {ann.display_category}
                      </span>
                      <span className="px-2 py-0.5 text-[11px] font-semibold uppercase rounded bg-blue-50 text-blue-800 border border-blue-200">
                        {ann.priority}
                      </span>
                      {isPinned && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                          <Pin className="w-3 h-3" />
                          Pinned
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                          isPublished
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {isPublished ? 'Published' : 'Unpublished'}
                      </span>
                      <h3 className="text-sm font-semibold text-slate-900">{ann.title}</h3>
                    </div>
                    <p className="text-xs text-slate-600 whitespace-pre-line">{ann.message}</p>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 pt-1">
                      <span>
                        Targets:{' '}
                        <strong className="text-slate-800">
                          {Number(ann.target_all) === 1
                            ? 'All Institutions'
                            : (ann.target_organizations || []).map((o) => `${o.name} (${o.code})`).join(', ') || 'None'}
                        </strong>
                      </span>
                      {ann.publish_date && <span className="font-mono">Publish: {ann.publish_date}</span>}
                      {ann.expiry_date && <span className="font-mono">Expires: {ann.expiry_date}</span>}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleQuickPatchAnnouncement(ann, { isPinned: !isPinned })}
                      className="px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-md hover:bg-slate-100 text-slate-700 whitespace-nowrap cursor-pointer"
                    >
                      {isPinned ? 'Unpin' : 'Pin'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickPatchAnnouncement(ann, { isPublished: !isPublished })}
                      className="px-2.5 py-1.5 text-xs font-medium border border-slate-200 rounded-md hover:bg-slate-100 text-slate-700 whitespace-nowrap cursor-pointer"
                    >
                      {isPublished ? 'Unpublish' : 'Publish'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditAnnouncement(ann)}
                      className="p-1.5 text-slate-600 hover:text-blue-700 border border-slate-200 rounded-md hover:bg-blue-50 cursor-pointer"
                      title="Edit announcement"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteAnnouncement(ann)}
                      className="p-1.5 text-slate-600 hover:text-red-700 border border-slate-200 rounded-md hover:bg-red-50 cursor-pointer"
                      title="Delete announcement"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {annModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-lg w-full max-w-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                {editingAnn ? 'Edit Platform Announcement' : 'Create Institution Note / Announcement'}
              </h3>
              <button
                type="button"
                onClick={() => setAnnModalOpen(false)}
                className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAnnouncement} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Announcement Title *</label>
                <input
                  type="text"
                  required
                  value={annForm.title}
                  onChange={(e) => setAnnForm((p) => ({ ...p, title: e.target.value }))}
                  placeholder="e.g., Annual Academic Audit Notice or Subscription Renewal Reminder"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Message Content *</label>
                <textarea
                  required
                  rows={4}
                  value={annForm.message}
                  onChange={(e) => setAnnForm((p) => ({ ...p, message: e.target.value }))}
                  placeholder="Enter detailed notice instructions for targeted institutions..."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Display Category</label>
                  <select
                    value={annForm.displayCategory || 'general'}
                    onChange={(e) =>
                      setAnnForm((p) => ({
                        ...p,
                        displayCategory: e.target.value as typeof annForm.displayCategory,
                        isPinned: e.target.value === 'pinned' ? true : p.isPinned,
                      }))
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    <option value="pinned">Pinned Notice</option>
                    <option value="important">Important Notice</option>
                    <option value="warning">Warning Notice</option>
                    <option value="general">General Information</option>
                    <option value="normal">Normal</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Priority Level</label>
                  <select
                    value={annForm.priority || 'normal'}
                    onChange={(e) => setAnnForm((p) => ({ ...p, priority: e.target.value as typeof annForm.priority }))}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
                  >
                    <option value="low">Low</option>
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Publish Date (Optional)</label>
                  <input
                    type="date"
                    value={annForm.publishDate}
                    onChange={(e) => setAnnForm((p) => ({ ...p, publishDate: e.target.value }))}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Expiry Date (Optional)</label>
                  <input
                    type="date"
                    value={annForm.expiryDate}
                    onChange={(e) => setAnnForm((p) => ({ ...p, expiryDate: e.target.value }))}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5 pt-1">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={annForm.isPinned}
                    onChange={(e) => setAnnForm((p) => ({ ...p, isPinned: e.target.checked }))}
                  />
                  Pin to top of dashboard
                </label>
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={annForm.isPublished}
                    onChange={(e) => setAnnForm((p) => ({ ...p, isPublished: e.target.checked }))}
                  />
                  Publish immediately
                </label>
              </div>

              <div className="border border-slate-200 rounded-md p-3 space-y-2.5 bg-slate-50/50">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-800">Target Institutions *</label>
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={annForm.targetAll}
                      onChange={(e) => setAnnForm((p) => ({ ...p, targetAll: e.target.checked }))}
                    />
                    All Institutions
                  </label>
                </div>

                {!annForm.targetAll && (
                  <div className="grid sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto p-1">
                    {organizations.map((org) => {
                      const checked = annForm.targetOrganizationIds.includes(org.id);
                      return (
                        <label
                          key={org.id}
                          className={`flex items-center gap-2 px-2.5 py-1.5 text-xs rounded border cursor-pointer ${
                            checked ? 'bg-blue-50 border-blue-300 text-blue-900 font-medium' : 'bg-white border-slate-200 text-slate-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setAnnForm((p) => ({
                                ...p,
                                targetOrganizationIds: checked
                                  ? p.targetOrganizationIds.filter((id) => id !== org.id)
                                  : [...p.targetOrganizationIds, org.id],
                              }))
                            }
                          />
                          <span className="truncate">{org.name} ({org.code})</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setAnnModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingAnn}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 cursor-pointer"
                >
                  {savingAnn ? 'Saving...' : editingAnn ? 'Save Changes' : 'Create Announcement'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
