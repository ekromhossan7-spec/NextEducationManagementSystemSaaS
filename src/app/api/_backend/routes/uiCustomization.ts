import type { NextRouteApp as Express, ApiRequest as Request, ApiResponse as Response } from '../router';
import { execSql, queryAll, queryOne } from '../db';
import {
  extractTokenFromRequest,
  getClientIp,
  hasRole,
  hashSessionToken,
  loadUserById,
  logActivity,
  logAuditEvent,
  requireAuth,
  requireRole,
  type AuthRequest,
} from '../auth';
import { sanitizeHexColor, sanitizeText } from '../helpers';

const THEME_COLOR_KEYS = [
  'primaryColor',
  'primaryHoverColor',
  'primaryTextColor',
  'selectedBgColor',
  'selectedTextColor',
  'hoverBgColor',
  'backgroundColor',
  'surfaceColor',
  'textColor',
  'mutedTextColor',
  'borderColor',
  'buttonSecondaryBg',
  'buttonSecondaryText',
  'sidebarBgColor',
  'sidebarTextColor',
  'sidebarActiveBgColor',
  'sidebarActiveTextColor',
  'sidebarIconColor',
  'topbarBgColor',
  'topbarTextColor',
  'topbarIconColor',
  'topbarMenuBgColor',
  'topbarMenuTextColor',
] as const;

type ThemeColorKey = (typeof THEME_COLOR_KEYS)[number];

export interface ServerUiTheme {
  primaryColor?: string;
  primaryHoverColor?: string;
  primaryTextColor?: string;
  selectedBgColor?: string;
  selectedTextColor?: string;
  hoverBgColor?: string;
  backgroundColor?: string;
  surfaceColor?: string;
  textColor?: string;
  mutedTextColor?: string;
  borderColor?: string;
  buttonSecondaryBg?: string;
  buttonSecondaryText?: string;
  sidebarBgColor?: string;
  sidebarTextColor?: string;
  sidebarActiveBgColor?: string;
  sidebarActiveTextColor?: string;
  sidebarIconColor?: string;
  topbarBgColor?: string;
  topbarTextColor?: string;
  topbarIconColor?: string;
  topbarMenuBgColor?: string;
  topbarMenuTextColor?: string;
  fontScale?: 'compact' | 'standard' | 'comfortable';
  borderRadius?: 'sharp' | 'standard' | 'rounded';
}

function sanitizeThemePayload(raw: unknown): ServerUiTheme {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const obj = raw as Record<string, unknown>;
  const cleaned: ServerUiTheme = {};

  for (const key of THEME_COLOR_KEYS) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) {
      const hex = val.trim();
      if (!/^#[0-9a-fA-F]{6}$/.test(hex)) {
        throw new Error(`Invalid hex color for ${key}. Expected #RRGGBB format.`);
      }
      cleaned[key as ThemeColorKey] = hex.toLowerCase();
    }
  }

  if (obj.fontScale !== undefined) {
    if (!['compact', 'standard', 'comfortable'].includes(String(obj.fontScale))) {
      throw new Error('Invalid fontScale value.');
    }
    cleaned.fontScale = obj.fontScale as ServerUiTheme['fontScale'];
  }

  if (obj.borderRadius !== undefined) {
    if (!['sharp', 'standard', 'rounded'].includes(String(obj.borderRadius))) {
      throw new Error('Invalid borderRadius value.');
    }
    cleaned.borderRadius = obj.borderRadius as ServerUiTheme['borderRadius'];
  }

  return cleaned;
}

function sanitizeTextOverridesPayload(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > 400) {
    throw new Error('Too many text override keys (maximum 400).');
  }
  const cleaned: Record<string, string> = {};
  for (const [key, val] of entries) {
    if (!/^[a-zA-Z0-9._-]{1,80}$/.test(key)) continue;
    if (typeof val !== 'string') continue;
    const trimmed = sanitizeText(val, 240);
    if (trimmed) {
      cleaned[key] = trimmed;
    }
  }
  return cleaned;
}

function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function hasAcademicAdminUiPermission(userId: number, orgId: number): Promise<boolean> {
  const row = await queryOne<{ can_customize_ui: number; organization_id: number }>(
    'SELECT can_customize_ui, organization_id FROM ui_customization_permissions WHERE user_id = ?',
    [userId]
  );
  return (
    Boolean(row) &&
    Number(row!.organization_id) === Number(orgId) &&
    Number(row!.can_customize_ui) === 1
  );
}

export function registerUiCustomizationRoutes(app: Express): void {
  // =========================================================================
  // EFFECTIVE UI CONFIG (Public for Sign-In Global Theme; Authenticated for Scoped Institute)
  // =========================================================================
  app.get('/api/ui-config/effective', async (req: Request, res: Response) => {
    try {
      let currentUser: Awaited<ReturnType<typeof loadUserById>> = null;
      const { token } = extractTokenFromRequest(req);
      if (token) {
        const tokenHash = await hashSessionToken(token);
        const sess = await queryOne<{ user_id: number }>(
          "SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > datetime('now')",
          [tokenHash]
        );
        if (sess) {
          currentUser = await loadUserById(Number(sess.user_id));
        }
      }

      const globalRow = await queryOne<{ theme_json: string; text_overrides_json: string }>(
        "SELECT theme_json, text_overrides_json FROM ui_customizations WHERE scope_key = 'global'"
      );
      const globalTheme = parseJsonSafe<ServerUiTheme>(globalRow?.theme_json, {});
      const globalText = parseJsonSafe<Record<string, string>>(globalRow?.text_overrides_json, {});

      const globalBrandColor = sanitizeHexColor(globalTheme.primaryColor, '#1d4ed8');

      if (!currentUser) {
        res.json({
          scope: 'global',
          brandColor: globalBrandColor,
          logoUrl: '',
          effectiveTheme: globalTheme,
          effectiveTextOverrides: globalText,
          canCustomizeUi: false,
        });
        return;
      }

      if (hasRole(currentUser, 'super_admin') || !currentUser.organizationId) {
        // Super Admin applies Global Theme styling across the platform while keeping navigation labels isolated
        res.json({
          scope: 'super_admin',
          brandColor: globalBrandColor,
          logoUrl: '',
          effectiveTheme: globalTheme,
          effectiveTextOverrides: {},
          globalTheme,
          globalTextOverrides: globalText,
          canCustomizeUi: true,
        });
        return;
      }

      const orgId = currentUser.organizationId;
      const [orgRow, instRow] = await Promise.all([
        queryOne<{ brand_color: string | null; logo_url: string | null }>(
          'SELECT brand_color, logo_url FROM organizations WHERE id = ?',
          [orgId]
        ),
        queryOne<{ theme_json: string; text_overrides_json: string }>(
          'SELECT theme_json, text_overrides_json FROM ui_customizations WHERE scope_key = ?',
          [`institute:${orgId}`]
        ),
      ]);

      const brandColor = sanitizeHexColor(orgRow?.brand_color, '#1d4ed8');
      const logoUrl = orgRow?.logo_url || '';
      const instituteTheme = parseJsonSafe<ServerUiTheme>(instRow?.theme_json, {});
      const instituteText = parseJsonSafe<Record<string, string>>(instRow?.text_overrides_json, {});

      const effectiveTheme: ServerUiTheme = {
        ...globalTheme,
        ...(brandColor && brandColor !== '#1d4ed8' && !instituteTheme.primaryColor ? { primaryColor: brandColor } : {}),
        ...instituteTheme,
      };
      if (!effectiveTheme.primaryColor && brandColor) {
        effectiveTheme.primaryColor = brandColor;
      }

      const effectiveBrandColor = sanitizeHexColor(effectiveTheme.primaryColor || brandColor, '#1d4ed8');

      const effectiveTextOverrides: Record<string, string> = {
        ...globalText,
        ...instituteText,
      };

      res.json({
        scope: 'institute',
        organizationId: orgId,
        brandColor: effectiveBrandColor,
        logoUrl,
        effectiveTheme,
        effectiveTextOverrides,
        canCustomizeUi: currentUser.canCustomizeUi,
      });
    } catch (err) {
      console.error('Load effective UI config failed:', err);
      res.status(500).json({ error: 'Failed to load UI customization configuration.' });
    }
  });

  // =========================================================================
  // SUPER ADMIN: GLOBAL & INSTITUTE UI CUSTOMIZATION + ACADEMIC ADMIN RBAC
  // =========================================================================
  app.get(
    '/api/super-admin/ui-customization',
    requireAuth,
    requireRole(['super_admin']),
    async (req: AuthRequest, res: Response) => {
      try {
        const scope = req.query.scope === 'institute' ? 'institute' : 'global';
        const orgId = req.query.organizationId ? Number(req.query.organizationId) : null;

        if (scope === 'institute') {
          if (!orgId || !Number.isInteger(orgId) || orgId <= 0) {
            res.status(400).json({ error: 'Valid organizationId is required for institute scope.' });
            return;
          }
          const org = await queryOne<{ id: number; name: string; code: string; brand_color: string; logo_url: string }>(
            'SELECT id, name, code, brand_color, logo_url FROM organizations WHERE id = ?',
            [orgId]
          );
          if (!org) {
            res.status(404).json({ error: 'Institution not found.' });
            return;
          }
          const row = await queryOne<{ theme_json: string; text_overrides_json: string; updated_at: string }>(
            'SELECT theme_json, text_overrides_json, updated_at FROM ui_customizations WHERE scope_key = ?',
            [`institute:${orgId}`]
          );
          res.json({
            scope: 'institute',
            organizationId: orgId,
            organization: org,
            theme: parseJsonSafe<ServerUiTheme>(row?.theme_json, {}),
            textOverrides: parseJsonSafe<Record<string, string>>(row?.text_overrides_json, {}),
            updatedAt: row?.updated_at || null,
          });
          return;
        }

        const row = await queryOne<{ theme_json: string; text_overrides_json: string; updated_at: string }>(
          "SELECT theme_json, text_overrides_json, updated_at FROM ui_customizations WHERE scope_key = 'global'"
        );
        res.json({
          scope: 'global',
          organizationId: null,
          theme: parseJsonSafe<ServerUiTheme>(row?.theme_json, {}),
          textOverrides: parseJsonSafe<Record<string, string>>(row?.text_overrides_json, {}),
          updatedAt: row?.updated_at || null,
        });
      } catch (err) {
        console.error('Load super admin UI customization failed:', err);
        res.status(500).json({ error: 'Failed to load UI customization settings.' });
      }
    }
  );

  app.put(
    '/api/super-admin/ui-customization',
    requireAuth,
    requireRole(['super_admin']),
    async (req: AuthRequest, res: Response) => {
      try {
        const scope = req.body?.scope === 'institute' ? 'institute' : req.body?.scope === 'global' ? 'global' : null;
        if (!scope) {
          res.status(400).json({ error: 'Invalid customization scope. Must be global or institute.' });
          return;
        }

        let organizationId: number | null = null;
        let scopeKey = 'global';
        let orgLabel = 'Global Defaults';

        if (scope === 'institute') {
          organizationId = Number(req.body?.organizationId);
          if (!Number.isInteger(organizationId) || organizationId <= 0) {
            res.status(400).json({ error: 'Valid organizationId is required for institute scope.' });
            return;
          }
          const org = await queryOne<{ id: number; name: string }>('SELECT id, name FROM organizations WHERE id = ?', [organizationId]);
          if (!org) {
            res.status(404).json({ error: 'Institution not found.' });
            return;
          }
          scopeKey = `institute:${organizationId}`;
          orgLabel = org.name;
        }

        const theme = sanitizeThemePayload(req.body?.theme);
        const textOverrides = sanitizeTextOverridesPayload(req.body?.textOverrides);

        await execSql(
          `INSERT INTO ui_customizations (scope, organization_id, scope_key, theme_json, text_overrides_json, updated_by_user_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT(scope_key) DO UPDATE SET
             theme_json = excluded.theme_json,
             text_overrides_json = excluded.text_overrides_json,
             updated_by_user_id = excluded.updated_by_user_id,
             updated_at = datetime('now')`,
          [scope, organizationId, scopeKey, JSON.stringify(theme), JSON.stringify(textOverrides), req.user!.id]
        );

        if (scope === 'institute' && organizationId && theme.primaryColor) {
          await execSql(
            "UPDATE organizations SET brand_color = ?, updated_at = datetime('now') WHERE id = ?",
            [theme.primaryColor, organizationId]
          );
        }

        await Promise.all([
          logActivity({
            organizationId,
            actorUserId: req.user!.id,
            actorName: req.user!.fullName,
            actorRole: 'super_admin',
            action: 'Updated UI Customization',
            module: 'Branding',
            details: `${scope === 'global' ? 'Global UI Customization' : `Institute UI (${orgLabel})`} saved (${Object.keys(textOverrides).length} label override(s))`,
          }),
          logAuditEvent({
            organizationId,
            actor: req.user!,
            actionType: 'UPDATE',
            module: 'Branding',
            entityType: 'UiCustomization',
            entityId: scopeKey,
            entityLabel: orgLabel,
            fieldName: 'ui_theme_and_labels',
            previousValue: '',
            newValue: `${Object.keys(theme).length} theme token(s), ${Object.keys(textOverrides).length} label(s)`,
            reason: `Super Admin updated ${scope} UI customization`,
            ipAddress: getClientIp(req),
          }),
        ]);

        res.json({
          scope,
          organizationId,
          theme,
          textOverrides,
          message: `${scope === 'global' ? 'Global UI customization' : `${orgLabel} UI customization`} saved successfully.`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save UI customization.';
        res.status(400).json({ error: msg });
      }
    }
  );

  app.delete(
    '/api/super-admin/ui-customization',
    requireAuth,
    requireRole(['super_admin']),
    async (req: AuthRequest, res: Response) => {
      try {
        const scope = req.query.scope === 'institute' ? 'institute' : 'global';
        const orgId = req.query.organizationId ? Number(req.query.organizationId) : null;
        if (scope === 'institute' && (!orgId || !Number.isInteger(orgId) || orgId <= 0)) {
          res.status(400).json({ error: 'Valid organizationId is required.' });
          return;
        }
        const scopeKey = scope === 'institute' ? `institute:${orgId}` : 'global';
        await execSql('DELETE FROM ui_customizations WHERE scope_key = ?', [scopeKey]);
        if (scope === 'institute' && orgId) {
          await execSql(
            "UPDATE organizations SET brand_color = '#1d4ed8', updated_at = datetime('now') WHERE id = ?",
            [orgId]
          );
        }

        await logActivity({
          organizationId: scope === 'institute' ? orgId : null,
          actorUserId: req.user!.id,
          actorName: req.user!.fullName,
          actorRole: 'super_admin',
          action: 'Reset UI Customization',
          module: 'Branding',
          details: `Reset ${scopeKey} to defaults`,
        });

        res.json({ message: 'UI customization reset to defaults.' });
      } catch (err) {
        console.error('Reset UI customization failed:', err);
        res.status(500).json({ error: 'Failed to reset UI customization.' });
      }
    }
  );

  app.get(
    '/api/super-admin/ui-customization/permissions',
    requireAuth,
    requireRole(['super_admin']),
    async (_req: AuthRequest, res: Response) => {
      try {
        const rows = await queryAll(
          `SELECT
             u.id as user_id,
             u.full_name,
             u.email,
             u.status,
             u.organization_id,
             o.name as organization_name,
             o.code as organization_code,
             COALESCE(p.can_customize_ui, 0) as can_customize_ui,
             p.updated_at as permission_updated_at
           FROM users u
           JOIN user_roles ur ON ur.user_id = u.id
           JOIN roles r ON r.id = ur.role_id AND r.name = 'academic_admin'
           LEFT JOIN organizations o ON o.id = u.organization_id
           LEFT JOIN ui_customization_permissions p ON p.user_id = u.id
           ORDER BY o.name ASC, u.full_name ASC`
        );
        res.json({ academicAdmins: rows });
      } catch (err) {
        console.error('Load UI customization permissions failed:', err);
        res.status(500).json({ error: 'Failed to load Academic Admin UI permissions.' });
      }
    }
  );

  app.put(
    '/api/super-admin/ui-customization/permissions',
    requireAuth,
    requireRole(['super_admin']),
    async (req: AuthRequest, res: Response) => {
      try {
        const targetUserId = Number(req.body?.userId);
        const canCustomizeUi = Boolean(req.body?.canCustomizeUi);
        if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
          res.status(400).json({ error: 'Valid Academic Admin userId is required.' });
          return;
        }

        const targetUser = await queryOne<{
          id: number;
          full_name: string;
          email: string;
          organization_id: number | null;
          role_name: string;
        }>(
          `SELECT u.id, u.full_name, u.email, u.organization_id, r.name as role_name
           FROM users u
           JOIN user_roles ur ON ur.user_id = u.id
           JOIN roles r ON r.id = ur.role_id
           WHERE u.id = ? AND r.name = 'academic_admin'`,
          [targetUserId]
        );

        if (!targetUser || !targetUser.organization_id) {
          res.status(404).json({ error: 'Academic Admin user not found in any institution.' });
          return;
        }

        await execSql(
          `INSERT INTO ui_customization_permissions (user_id, organization_id, can_customize_ui, granted_by_user_id, updated_at)
           VALUES (?, ?, ?, ?, datetime('now'))
           ON CONFLICT(user_id) DO UPDATE SET
             organization_id = excluded.organization_id,
             can_customize_ui = excluded.can_customize_ui,
             granted_by_user_id = excluded.granted_by_user_id,
             updated_at = datetime('now')`,
          [targetUserId, targetUser.organization_id, canCustomizeUi ? 1 : 0, req.user!.id]
        );

        await Promise.all([
          logActivity({
            organizationId: Number(targetUser.organization_id),
            actorUserId: req.user!.id,
            actorName: req.user!.fullName,
            actorRole: 'super_admin',
            action: canCustomizeUi ? 'Granted UI Customization Access' : 'Revoked UI Customization Access',
            module: 'RBAC',
            details: `${targetUser.full_name} (${targetUser.email})`,
          }),
          logAuditEvent({
            organizationId: Number(targetUser.organization_id),
            actor: req.user!,
            actionType: 'UPDATE',
            module: 'RBAC',
            entityType: 'UiCustomizationPermission',
            entityId: String(targetUserId),
            entityLabel: targetUser.full_name,
            fieldName: 'can_customize_ui',
            previousValue: canCustomizeUi ? '0' : '1',
            newValue: canCustomizeUi ? '1' : '0',
            reason: canCustomizeUi
              ? 'Super Admin granted Academic Admin UI Customization permission'
              : 'Super Admin revoked Academic Admin UI Customization permission',
            ipAddress: getClientIp(req),
          }),
        ]);

        res.json({
          userId: targetUserId,
          organizationId: Number(targetUser.organization_id),
          canCustomizeUi,
          message: canCustomizeUi
            ? `UI Customization access granted to ${targetUser.full_name}.`
            : `UI Customization access revoked from ${targetUser.full_name}.`,
        });
      } catch (err) {
        console.error('Update UI customization permission failed:', err);
        res.status(500).json({ error: 'Failed to update Academic Admin permission.' });
      }
    }
  );

  // =========================================================================
  // ACADEMIC ADMIN: INSTITUTE-SCOPED UI CUSTOMIZATION (STRICT RBAC CHECK)
  // =========================================================================
  app.get(
    '/api/org/ui-customization',
    requireAuth,
    requireRole(['academic_admin']),
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = req.user!.organizationId!;
        const permitted = await hasAcademicAdminUiPermission(req.user!.id, orgId);
        if (!permitted) {
          res.status(403).json({
            error: 'Forbidden: UI Customization permission has not been granted by Super Admin.',
          });
          return;
        }

        const [org, row] = await Promise.all([
          queryOne<{ id: number; name: string; code: string; brand_color: string; logo_url: string }>(
            'SELECT id, name, code, brand_color, logo_url FROM organizations WHERE id = ?',
            [orgId]
          ),
          queryOne<{ theme_json: string; text_overrides_json: string; updated_at: string }>(
            'SELECT theme_json, text_overrides_json, updated_at FROM ui_customizations WHERE scope_key = ?',
            [`institute:${orgId}`]
          ),
        ]);

        res.json({
          scope: 'institute',
          organizationId: orgId,
          organization: org,
          theme: parseJsonSafe<ServerUiTheme>(row?.theme_json, {}),
          textOverrides: parseJsonSafe<Record<string, string>>(row?.text_overrides_json, {}),
          updatedAt: row?.updated_at || null,
        });
      } catch (err) {
        console.error('Load org UI customization failed:', err);
        res.status(500).json({ error: 'Failed to load institute UI customization.' });
      }
    }
  );

  app.put(
    '/api/org/ui-customization',
    requireAuth,
    requireRole(['academic_admin']),
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = req.user!.organizationId!;
        const permitted = await hasAcademicAdminUiPermission(req.user!.id, orgId);
        if (!permitted) {
          res.status(403).json({
            error: 'Forbidden: UI Customization permission has not been granted by Super Admin.',
          });
          return;
        }

        if (req.body?.scope && req.body.scope !== 'institute') {
          res.status(403).json({
            error: 'Forbidden: Academic Admins can only customize their own institute interface, never global settings.',
          });
          return;
        }
        if (req.body?.organizationId !== undefined && Number(req.body.organizationId) !== orgId) {
          res.status(403).json({ error: 'Forbidden: Cross-institution UI customization is blocked.' });
          return;
        }

        const theme = sanitizeThemePayload(req.body?.theme);
        const textOverrides = sanitizeTextOverridesPayload(req.body?.textOverrides);
        const scopeKey = `institute:${orgId}`;

        await execSql(
          `INSERT INTO ui_customizations (scope, organization_id, scope_key, theme_json, text_overrides_json, updated_by_user_id, updated_at)
           VALUES ('institute', ?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT(scope_key) DO UPDATE SET
             theme_json = excluded.theme_json,
             text_overrides_json = excluded.text_overrides_json,
             updated_by_user_id = excluded.updated_by_user_id,
             updated_at = datetime('now')`,
          [orgId, scopeKey, JSON.stringify(theme), JSON.stringify(textOverrides), req.user!.id]
        );

        if (theme.primaryColor) {
          await execSql(
            "UPDATE organizations SET brand_color = ?, updated_at = datetime('now') WHERE id = ?",
            [theme.primaryColor, orgId]
          );
        }

        await logAuditEvent({
          organizationId: orgId,
          actor: req.user!,
          actionType: 'UPDATE',
          module: 'Branding',
          entityType: 'UiCustomization',
          entityId: scopeKey,
          entityLabel: req.user!.organizationName || `Org #${orgId}`,
          fieldName: 'institute_ui_customization',
          previousValue: '',
          newValue: `${Object.keys(textOverrides).length} label override(s)`,
          reason: 'Academic Admin updated institute UI customization',
          ipAddress: getClientIp(req),
        });

        res.json({
          scope: 'institute',
          organizationId: orgId,
          theme,
          textOverrides,
          message: 'Institute UI customization saved.',
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save institute UI customization.';
        res.status(400).json({ error: msg });
      }
    }
  );

  app.delete(
    '/api/org/ui-customization',
    requireAuth,
    requireRole(['academic_admin']),
    async (req: AuthRequest, res: Response) => {
      try {
        const orgId = req.user!.organizationId!;
        const permitted = await hasAcademicAdminUiPermission(req.user!.id, orgId);
        if (!permitted) {
          res.status(403).json({
            error: 'Forbidden: UI Customization permission has not been granted by Super Admin.',
          });
          return;
        }
        await execSql('DELETE FROM ui_customizations WHERE scope_key = ?', [`institute:${orgId}`]);
        await execSql(
          "UPDATE organizations SET brand_color = '#1d4ed8', updated_at = datetime('now') WHERE id = ?",
          [orgId]
        );
        await logAuditEvent({
          organizationId: orgId,
          actor: req.user!,
          actionType: 'DELETE',
          module: 'Branding',
          entityType: 'UiCustomization',
          entityId: `institute:${orgId}`,
          entityLabel: req.user!.organizationName || `Org #${orgId}`,
          fieldName: 'institute_ui_customization',
          previousValue: 'customized',
          newValue: 'reset_to_default',
          reason: 'Academic Admin reset institute UI customization',
          ipAddress: getClientIp(req),
        });
        res.json({ message: 'Institute UI customization reset to defaults.' });
      } catch (err) {
        console.error('Reset org UI customization failed:', err);
        res.status(500).json({ error: 'Failed to reset institute UI customization.' });
      }
    }
  );
}
