import type { NextRouteApp as Express, ApiResponse as Response } from '../router';
import { execSql, queryAll, queryOne, withTransaction } from '../db';
import {
  getClientIp,
  logActivity,
  logAuditEvent,
  requireAuth,
  requireRole,
  type AuthRequest,
  type RoleName,
} from '../auth';
import { getTodayIsoDate, isValidIsoDate, sanitizeText } from '../helpers';

const VALID_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
const VALID_CATEGORIES = ['pinned', 'normal', 'important', 'warning', 'general'] as const;

interface AnnouncementRow {
  id: number;
  title: string;
  message: string;
  priority: string;
  display_category: string;
  is_pinned: number;
  is_published: number;
  target_all: number;
  publish_date: string;
  expiry_date: string;
  created_by_user_id: number | null;
  created_by_name?: string | null;
  created_at: string;
  updated_at: string;
}

export function registerAnnouncementRoutes(app: Express): void {
  // =========================================================================
  // SUPER ADMIN: INSTITUTION NOTES & ANNOUNCEMENTS MANAGEMENT
  // =========================================================================

  app.get(
    '/api/super-admin/announcements',
    requireAuth,
    requireRole(['super_admin']),
    async (_req: AuthRequest, res: Response) => {
      try {
        const [rows, targets] = await Promise.all([
          queryAll<AnnouncementRow>(
            `SELECT pa.*, u.full_name as created_by_name
             FROM platform_announcements pa
             LEFT JOIN users u ON u.id = pa.created_by_user_id
             ORDER BY pa.is_pinned DESC, pa.id DESC`
          ),
          queryAll<{
            announcement_id: number;
            organization_id: number;
            organization_name: string;
            organization_code: string;
          }>(
            `SELECT pat.announcement_id, pat.organization_id, o.name as organization_name, o.code as organization_code
             FROM platform_announcement_targets pat
             JOIN organizations o ON o.id = pat.organization_id
             ORDER BY o.name ASC`
          ),
        ]);

        const targetsByAnn = new Map<number, Array<{ id: number; name: string; code: string }>>();
        for (const t of targets) {
          const aid = Number(t.announcement_id);
          const list = targetsByAnn.get(aid) || [];
          list.push({ id: Number(t.organization_id), name: t.organization_name, code: t.organization_code });
          targetsByAnn.set(aid, list);
        }

        const announcements = rows.map((r) => {
          const orgList = targetsByAnn.get(Number(r.id)) || [];
          return {
            ...r,
            target_organization_ids: orgList.map((o) => o.id),
            target_organizations: orgList,
          };
        });

        res.json({ announcements });
      } catch (err) {
        console.error('List platform announcements failed:', err);
        res.status(500).json({ error: 'Failed to load announcements.' });
      }
    }
  );

  app.post(
    '/api/super-admin/announcements',
    requireAuth,
    requireRole(['super_admin']),
    async (req: AuthRequest, res: Response) => {
      try {
        const title = sanitizeText(req.body?.title, 180);
        const message = sanitizeText(req.body?.message, 2500);
        const priority = VALID_PRIORITIES.includes(req.body?.priority) ? req.body.priority : 'normal';
        const displayCategory = VALID_CATEGORIES.includes(req.body?.displayCategory)
          ? req.body.displayCategory
          : 'general';
        const isPinned = Boolean(req.body?.isPinned || displayCategory === 'pinned') ? 1 : 0;
        const isPublished = req.body?.isPublished === false ? 0 : 1;
        const targetAll = Boolean(req.body?.targetAll);
        const rawOrgIds = Array.isArray(req.body?.targetOrganizationIds)
          ? ([...new Set(req.body.targetOrganizationIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0))] as number[])
          : [];
        const publishDate = req.body?.publishDate ? sanitizeText(req.body.publishDate, 10) : '';
        const expiryDate = req.body?.expiryDate ? sanitizeText(req.body.expiryDate, 10) : '';

        if (!title || !message) {
          res.status(400).json({ error: 'Announcement title and message are required.' });
          return;
        }
        if (publishDate && !isValidIsoDate(publishDate)) {
          res.status(400).json({ error: 'Publish date must use YYYY-MM-DD format.' });
          return;
        }
        if (expiryDate && !isValidIsoDate(expiryDate)) {
          res.status(400).json({ error: 'Expiry date must use YYYY-MM-DD format.' });
          return;
        }
        if (publishDate && expiryDate && expiryDate < publishDate) {
          res.status(400).json({ error: 'Expiry date cannot be earlier than publish date.' });
          return;
        }
        if (!targetAll && rawOrgIds.length === 0) {
          res.status(400).json({ error: 'Select at least one target institution or choose All Institutions.' });
          return;
        }

        if (!targetAll && rawOrgIds.length > 0) {
          const pl = rawOrgIds.map(() => '?').join(',');
          const validOrgs = await queryAll<{ id: number }>(
            `SELECT id FROM organizations WHERE id IN (${pl})`,
            rawOrgIds
          );
          if (validOrgs.length !== rawOrgIds.length) {
            res.status(400).json({ error: 'One or more target institutions were not found.' });
            return;
          }
        }

        const createdId = await withTransaction(async (tx) => {
          const ins = await execSql(
            `INSERT INTO platform_announcements (
               title, message, priority, display_category, is_pinned, is_published,
               target_all, publish_date, expiry_date, created_by_user_id
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              title,
              message,
              priority,
              displayCategory,
              isPinned,
              isPublished,
              targetAll ? 1 : 0,
              publishDate,
              expiryDate,
              req.user!.id,
            ],
            tx
          );
          const announcementId = ins.lastInsertRowid;

          if (!targetAll) {
            for (const orgId of rawOrgIds) {
              await execSql(
                'INSERT OR IGNORE INTO platform_announcement_targets (announcement_id, organization_id) VALUES (?, ?)',
                [announcementId, orgId],
                tx
              );
            }
          }

          await logAuditEvent(
            {
              organizationId: rawOrgIds.length === 1 && !targetAll ? rawOrgIds[0] : null,
              actor: req.user!,
              actionType: 'CREATE',
              module: 'Announcements',
              entityType: 'PlatformAnnouncement',
              entityId: announcementId,
              entityLabel: title,
              fieldName: 'announcement',
              previousValue: '',
              newValue: `${displayCategory}/${priority} (${targetAll ? 'All Institutions' : `${rawOrgIds.length} orgs`})`,
              ipAddress: getClientIp(req),
            },
            tx
          );

          return announcementId;
        });

        await logActivity({
          organizationId: null,
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          actorRole: 'super_admin',
          action: 'Published Platform Announcement',
          module: 'Platform',
          details: `${title} (${targetAll ? 'All Institutions' : `${rawOrgIds.length} selected institution(s)`})`,
        });

        res.status(201).json({ id: createdId, message: 'Announcement created successfully.' });
      } catch (err) {
        console.error('Create platform announcement failed:', err);
        res.status(500).json({ error: 'Failed to create announcement.' });
      }
    }
  );

  app.patch(
    '/api/super-admin/announcements/:id',
    requireAuth,
    requireRole(['super_admin']),
    async (req: AuthRequest, res: Response) => {
      try {
        const id = Number(req.params.id);
        const existing = await queryOne<AnnouncementRow>(
          'SELECT * FROM platform_announcements WHERE id = ?',
          [id]
        );
        if (!existing) {
          res.status(404).json({ error: 'Announcement not found.' });
          return;
        }

        const title = req.body?.title !== undefined ? sanitizeText(req.body.title, 180) : existing.title;
        const message = req.body?.message !== undefined ? sanitizeText(req.body.message, 2500) : existing.message;
        const priority =
          req.body?.priority !== undefined && VALID_PRIORITIES.includes(req.body.priority)
            ? req.body.priority
            : existing.priority;
        const displayCategory =
          req.body?.displayCategory !== undefined && VALID_CATEGORIES.includes(req.body.displayCategory)
            ? req.body.displayCategory
            : existing.display_category;
        const isPinned =
          req.body?.isPinned !== undefined ? (req.body.isPinned ? 1 : 0) : existing.is_pinned;
        const isPublished =
          req.body?.isPublished !== undefined ? (req.body.isPublished ? 1 : 0) : existing.is_published;
        const targetAll =
          req.body?.targetAll !== undefined ? (req.body.targetAll ? 1 : 0) : existing.target_all;
        const publishDate =
          req.body?.publishDate !== undefined ? sanitizeText(req.body.publishDate, 10) : existing.publish_date;
        const expiryDate =
          req.body?.expiryDate !== undefined ? sanitizeText(req.body.expiryDate, 10) : existing.expiry_date;

        if (!title || !message) {
          res.status(400).json({ error: 'Announcement title and message cannot be empty.' });
          return;
        }
        if (publishDate && !isValidIsoDate(publishDate)) {
          res.status(400).json({ error: 'Publish date must use YYYY-MM-DD format.' });
          return;
        }
        if (expiryDate && !isValidIsoDate(expiryDate)) {
          res.status(400).json({ error: 'Expiry date must use YYYY-MM-DD format.' });
          return;
        }
        if (publishDate && expiryDate && expiryDate < publishDate) {
          res.status(400).json({ error: 'Expiry date cannot be earlier than publish date.' });
          return;
        }

        const hasTargetsUpdate = Array.isArray(req.body?.targetOrganizationIds);
        const rawOrgIds = hasTargetsUpdate
          ? ([...new Set(req.body.targetOrganizationIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0))] as number[])
          : null;

        if (!targetAll && rawOrgIds !== null && rawOrgIds.length === 0) {
          res.status(400).json({ error: 'Select at least one target institution or enable All Institutions.' });
          return;
        }

        await withTransaction(async (tx) => {
          await execSql(
            `UPDATE platform_announcements
             SET title = ?, message = ?, priority = ?, display_category = ?, is_pinned = ?,
                 is_published = ?, target_all = ?, publish_date = ?, expiry_date = ?, updated_at = datetime('now')
             WHERE id = ?`,
            [title, message, priority, displayCategory, isPinned, isPublished, targetAll, publishDate, expiryDate, id],
            tx
          );

          if (targetAll === 1) {
            await execSql('DELETE FROM platform_announcement_targets WHERE announcement_id = ?', [id], tx);
          } else if (rawOrgIds !== null) {
            await execSql('DELETE FROM platform_announcement_targets WHERE announcement_id = ?', [id], tx);
            for (const orgId of rawOrgIds) {
              await execSql(
                'INSERT OR IGNORE INTO platform_announcement_targets (announcement_id, organization_id) VALUES (?, ?)',
                [id, orgId],
                tx
              );
            }
          }

          await logAuditEvent(
            {
              organizationId: null,
              actor: req.user!,
              actionType: 'UPDATE',
              module: 'Announcements',
              entityType: 'PlatformAnnouncement',
              entityId: id,
              entityLabel: title,
              fieldName: 'announcement',
              previousValue: `published:${existing.is_published},pinned:${existing.is_pinned}`,
              newValue: `published:${isPublished},pinned:${isPinned}`,
              ipAddress: getClientIp(req),
            },
            tx
          );
        });

        res.json({ message: 'Announcement updated.' });
      } catch (err) {
        console.error('Update announcement failed:', err);
        res.status(500).json({ error: 'Failed to update announcement.' });
      }
    }
  );

  app.delete(
    '/api/super-admin/announcements/:id',
    requireAuth,
    requireRole(['super_admin']),
    async (req: AuthRequest, res: Response) => {
      try {
        const id = Number(req.params.id);
        const existing = await queryOne<AnnouncementRow>(
          'SELECT id, title FROM platform_announcements WHERE id = ?',
          [id]
        );
        if (!existing) {
          res.status(404).json({ error: 'Announcement not found.' });
          return;
        }
        await execSql('DELETE FROM platform_announcements WHERE id = ?', [id]);
        await logAuditEvent({
          organizationId: null,
          actor: req.user!,
          actionType: 'DELETE',
          module: 'Announcements',
          entityType: 'PlatformAnnouncement',
          entityId: id,
          entityLabel: existing.title,
          fieldName: 'deleted',
          previousValue: existing.title,
          newValue: 'deleted',
          ipAddress: getClientIp(req),
        });
        res.json({ message: 'Announcement deleted.' });
      } catch (err) {
        console.error('Delete announcement failed:', err);
        res.status(500).json({ error: 'Failed to delete announcement.' });
      }
    }
  );

  // =========================================================================
  // INSTITUTION DASHBOARD: ACTIVE SUPER ADMIN ANNOUNCEMENTS (TENANT-ISOLATED)
  // =========================================================================

  const ANNOUNCEMENT_ALLOWED_ROLES: RoleName[] = ['org_owner', 'org_admin', 'academic_admin'];

  app.get('/api/org/announcements', requireAuth, requireRole(ANNOUNCEMENT_ALLOWED_ROLES), async (req: AuthRequest, res: Response) => {
    try {
      const orgId = req.user!.organizationId;
      if (!orgId) {
        res.json({ announcements: [] });
        return;
      }

      const today = getTodayIsoDate();
      const rows = await queryAll<AnnouncementRow>(
        `SELECT pa.id, pa.title, pa.message, pa.priority, pa.display_category, pa.is_pinned,
                pa.publish_date, pa.expiry_date, pa.created_at, pa.updated_at,
                COALESCE(u.full_name, 'Super Admin') as created_by_name
         FROM platform_announcements pa
         LEFT JOIN users u ON u.id = pa.created_by_user_id
         WHERE pa.is_published = 1
           AND (pa.publish_date IS NULL OR pa.publish_date = '' OR pa.publish_date <= ?)
           AND (pa.expiry_date IS NULL OR pa.expiry_date = '' OR pa.expiry_date >= ?)
           AND (
             pa.target_all = 1
             OR EXISTS (
               SELECT 1 FROM platform_announcement_targets pat
               WHERE pat.announcement_id = pa.id AND pat.organization_id = ?
             )
           )
         ORDER BY
           pa.is_pinned DESC,
           CASE pa.priority
             WHEN 'urgent' THEN 4
             WHEN 'high' THEN 3
             WHEN 'normal' THEN 2
             ELSE 1
           END DESC,
           pa.id DESC`,
        [today, today, orgId]
      );

      res.json({ announcements: rows });
    } catch (err) {
      console.error('Load institution announcements failed:', err);
      res.status(500).json({ error: 'Failed to load announcements.' });
    }
  });
}
