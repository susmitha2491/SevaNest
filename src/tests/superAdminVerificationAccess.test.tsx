/**
 * Super Admin Worker Verification Access Tests
 *
 * Verifies that Super Admin can perform the complete worker verification workflow:
 * - View verification queue (navigation + route access)
 * - Start review (claim check)
 * - Approve/reject individual checks
 * - Request document corrections
 * - Add notes to checks
 * - Reassign checks
 * - Request re-check
 * - Final sign-off (approve or reject worker application)
 * - View verification history
 *
 * Backend-issued permissions for SUPER_ADMIN (from live /auth/admin/login):
 *   verification.review, verification.decide, verification.signoff,
 *   verification.reassign, verification.document.view, verification.configure
 *
 * No wildcard '*' is issued — permissions are explicit and must be mapped correctly.
 */

import { describe, it, expect } from 'vitest';
import { PERMISSIONS, hasPermission } from '../core/rbac/permissions';
import { getAccessibleNavigation } from '../core/rbac/navigationRegistry';
import { isRouteAccessibleForUser } from '../core/rbac/navigationRegistry';
import { mapBackendUserToAdminUser, getDefaultPermissionsForRole } from '../features/auth/data/authRepository';
import type { AdminUser } from '../core/auth/authTypes';

/** Exact backend permissions issued to Super Admin by /auth/admin/login */
const SUPER_ADMIN_BACKEND_PERMISSIONS = [
  'admin.manage_users',
  'user.view',
  'user.status.manage',
  'customer.view',
  'customer.manage',
  'worker.view',
  'worker.manage',
  'category.manage',
  'area.manage',
  'verification.review',
  'verification.decide',
  'verification.document.view',
  'verification.configure',
  'matching.run',
  'booking.view',
  'booking.manage',
  'payment.view',
  'payment.refund',
  'payment.manage',
  'notification.manage',
  'attendance.view',
  'attendance.manage',
  'replacement.view',
  'replacement.manage',
  'rating.view',
  'rating.moderate',
  'support.view',
  'support.manage',
  'support.category.manage',
  'report.view',
  'role.manage',
  'audit.view',
  'alert.view',
  'alert.manage',
  'verification.signoff',
  'verification.reassign',
  'worker.activate',
  'worker.blacklist',
  'worker.blacklist.lift',
  'worker.reveal_emergency_contact',
  'config.manage',
];

const SUPER_ADMIN_USER: AdminUser = {
  id: '01a11eec-ff90-73c8-972a-b88e3151ada0',
  name: 'Super Administrator',
  email: 'sevanest@admin.in',
  role: 'SUPER_ADMIN',
  permissions: SUPER_ADMIN_BACKEND_PERMISSIONS,
  status: 'ACTIVE',
};

describe('Super Admin Verification Access', () => {
  describe('1. RBAC Permission Resolution', () => {
    it('resolves verification.review permission correctly for Super Admin', () => {
      expect(hasPermission(SUPER_ADMIN_BACKEND_PERMISSIONS, PERMISSIONS.VERIFICATION_REVIEW)).toBe(true);
    });

    it('resolves verification.decide permission correctly for Super Admin', () => {
      expect(hasPermission(SUPER_ADMIN_BACKEND_PERMISSIONS, PERMISSIONS.VERIFICATION_DECIDE)).toBe(true);
    });

    it('resolves verification.signoff permission correctly for Super Admin', () => {
      expect(hasPermission(SUPER_ADMIN_BACKEND_PERMISSIONS, PERMISSIONS.VERIFICATION_SIGNOFF)).toBe(true);
    });

    it('resolves verification.reassign permission correctly for Super Admin', () => {
      expect(hasPermission(SUPER_ADMIN_BACKEND_PERMISSIONS, PERMISSIONS.VERIFICATION_REASSIGN)).toBe(true);
    });

    it('resolves verification.document.view permission correctly for Super Admin', () => {
      expect(hasPermission(SUPER_ADMIN_BACKEND_PERMISSIONS, PERMISSIONS.VERIFICATION_DOCUMENT_VIEW)).toBe(true);
    });

    it('resolves verification.configure permission correctly for Super Admin', () => {
      expect(hasPermission(SUPER_ADMIN_BACKEND_PERMISSIONS, PERMISSIONS.VERIFICATION_CONFIGURE)).toBe(true);
    });

    it('resolves worker.activate for enabling verified workers', () => {
      expect(hasPermission(SUPER_ADMIN_BACKEND_PERMISSIONS, PERMISSIONS.WORKER_ACTIVATE)).toBe(true);
    });

    it('resolves worker.blacklist for blacklisting workers', () => {
      expect(hasPermission(SUPER_ADMIN_BACKEND_PERMISSIONS, PERMISSIONS.WORKER_BLACKLIST)).toBe(true);
    });

    it('resolves worker.blacklist.lift for lifting blacklists (Super Admin only)', () => {
      expect(hasPermission(SUPER_ADMIN_BACKEND_PERMISSIONS, PERMISSIONS.WORKER_BLACKLIST_LIFT)).toBe(true);
    });

    it('handles backend permissions without wildcard — no "*" required', () => {
      expect(SUPER_ADMIN_BACKEND_PERMISSIONS.includes('*')).toBe(false);
      // All verification permissions work via explicit permission codes
      expect(hasPermission(SUPER_ADMIN_BACKEND_PERMISSIONS, 'verification.review')).toBe(true);
      expect(hasPermission(SUPER_ADMIN_BACKEND_PERMISSIONS, 'verification.decide')).toBe(true);
      expect(hasPermission(SUPER_ADMIN_BACKEND_PERMISSIONS, 'verification.signoff')).toBe(true);
    });
  });

  describe('2. Backend User Mapping', () => {
    it('correctly maps backend roles array to AdminUser.role', () => {
      // Backend returns { roles: ["SUPER_ADMIN"] } not { role: "SUPER_ADMIN" }
      const backendResponse = {
        id: '01a11eec-ff90-73c8-972a-b88e3151ada0',
        type: 'ADMIN',
        status: 'ACTIVE',
        mobile: null,
        email: 'sevanest@admin.in',
        roles: ['SUPER_ADMIN'],
        permissions: SUPER_ADMIN_BACKEND_PERMISSIONS,
        createdAt: '2026-10-09T04:30:10.832Z',
      };
      const user = mapBackendUserToAdminUser(backendResponse);
      expect(user.role).toBe('SUPER_ADMIN');
      expect(user.permissions).toEqual(SUPER_ADMIN_BACKEND_PERMISSIONS);
    });

    it('preserves full verification permission set from backend response', () => {
      const backendResponse = {
        id: '01a11eec-ff90-73c8-972a-b88e3151ada0',
        email: 'sevanest@admin.in',
        roles: ['SUPER_ADMIN'],
        permissions: SUPER_ADMIN_BACKEND_PERMISSIONS,
      };
      const user = mapBackendUserToAdminUser(backendResponse);
      expect(user.permissions).toContain('verification.review');
      expect(user.permissions).toContain('verification.decide');
      expect(user.permissions).toContain('verification.signoff');
      expect(user.permissions).toContain('verification.reassign');
      expect(user.permissions).toContain('verification.document.view');
    });

    it('falls back to ["*"] when backend omits permissions for SUPER_ADMIN role', () => {
      const backendResponseNoPerms = {
        id: '01a11eec-ff90-73c8-972a-b88e3151ada0',
        email: 'sevanest@admin.in',
        roles: ['SUPER_ADMIN'],
        // No permissions field
      };
      const user = mapBackendUserToAdminUser(backendResponseNoPerms);
      expect(user.role).toBe('SUPER_ADMIN');
      // Falls back to default: ['*']
      expect(user.permissions).toContain('*');
    });

    it('getDefaultPermissionsForRole returns wildcard for SUPER_ADMIN', () => {
      const defaults = getDefaultPermissionsForRole('SUPER_ADMIN');
      expect(defaults).toContain('*');
    });
  });

  describe('3. Navigation Access', () => {
    it('includes Verification in Super Admin navigation', () => {
      const nav = getAccessibleNavigation(SUPER_ADMIN_USER);
      const verificationNav = nav.find((m) => m.id === 'verification');
      expect(verificationNav).toBeDefined();
      expect(verificationNav?.path).toBe('/verification');
    });

    it('includes Worker Management in Super Admin navigation', () => {
      const nav = getAccessibleNavigation(SUPER_ADMIN_USER);
      const workersNav = nav.find((m) => m.id === 'workers');
      expect(workersNav).toBeDefined();
    });

    it('includes Audit Trail in Super Admin navigation', () => {
      const nav = getAccessibleNavigation(SUPER_ADMIN_USER);
      const auditNav = nav.find((m) => m.id === 'audit');
      expect(auditNav).toBeDefined();
    });

    it('includes Configuration in Super Admin navigation', () => {
      const nav = getAccessibleNavigation(SUPER_ADMIN_USER);
      const configNav = nav.find((m) => m.id === 'configuration');
      expect(configNav).toBeDefined();
    });
  });

  describe('4. Route Access', () => {
    it('allows Super Admin to access /verification', () => {
      expect(isRouteAccessibleForUser('/verification', SUPER_ADMIN_USER)).toBe(true);
    });

    it('allows Super Admin to access /verification/my-reviews', () => {
      expect(isRouteAccessibleForUser('/verification/my-reviews', SUPER_ADMIN_USER)).toBe(true);
    });

    it('allows Super Admin to access /verification/rechecks', () => {
      expect(isRouteAccessibleForUser('/verification/rechecks', SUPER_ADMIN_USER)).toBe(true);
    });

    it('allows Super Admin to access /verification/corrections', () => {
      expect(isRouteAccessibleForUser('/verification/corrections', SUPER_ADMIN_USER)).toBe(true);
    });

    it('allows Super Admin to access /verification/history', () => {
      expect(isRouteAccessibleForUser('/verification/history', SUPER_ADMIN_USER)).toBe(true);
    });

    it('allows Super Admin to access all other modules', () => {
      const routes = ['/dashboard', '/customers', '/workers', '/bookings', '/attendance', '/payments', '/support', '/reports', '/audit'];
      for (const route of routes) {
        expect(isRouteAccessibleForUser(route, SUPER_ADMIN_USER)).toBe(true);
      }
    });
  });

  describe('5. Action Permission Gates (17 Verification Actions)', () => {
    const perms = SUPER_ADMIN_BACKEND_PERMISSIONS;

    // Action 1: View verification queue
    it('Action 1 — View verification queue: verification.review', () => {
      expect(hasPermission(perms, 'verification.review')).toBe(true);
    });

    // Action 2: Start review (claim check)
    it('Action 2 — Start review / claim check: verification.decide', () => {
      expect(hasPermission(perms, 'verification.decide')).toBe(true);
    });

    // Action 3: View documents
    it('Action 3 — View verification documents: verification.document.view', () => {
      expect(hasPermission(perms, 'verification.document.view')).toBe(true);
    });

    // Action 4: Approve individual check
    it('Action 4 — Approve individual check: verification.decide', () => {
      expect(hasPermission(perms, 'verification.decide')).toBe(true);
    });

    // Action 5: Reject individual check
    it('Action 5 — Reject individual check: verification.decide', () => {
      expect(hasPermission(perms, 'verification.decide')).toBe(true);
    });

    // Action 6: Request re-check
    it('Action 6 — Request re-check: verification.decide', () => {
      expect(hasPermission(perms, 'verification.decide')).toBe(true);
    });

    // Action 7: Request document correction
    it('Action 7 — Request document correction: verification.decide', () => {
      expect(hasPermission(perms, 'verification.decide')).toBe(true);
    });

    // Action 8: Add notes to check
    it('Action 8 — Add notes to check: verification.decide', () => {
      expect(hasPermission(perms, 'verification.decide')).toBe(true);
    });

    // Action 9: Reassign check to another reviewer
    it('Action 9 — Reassign check: verification.reassign', () => {
      expect(hasPermission(perms, 'verification.reassign')).toBe(true);
    });

    // Action 10: Release / unassign review
    it('Action 10 — Release review: verification.decide', () => {
      expect(hasPermission(perms, 'verification.decide')).toBe(true);
    });

    // Action 11: Final worker approval (sign-off)
    it('Action 11 — Final worker sign-off (approve): verification.signoff', () => {
      expect(hasPermission(perms, 'verification.signoff')).toBe(true);
    });

    // Action 12: Final worker rejection
    it('Action 12 — Final worker rejection: verification.signoff + verification.decide', () => {
      expect(hasPermission(perms, 'verification.signoff')).toBe(true);
      expect(hasPermission(perms, 'verification.decide')).toBe(true);
    });

    // Action 13: Activate worker on platform
    it('Action 13 — Activate worker on platform: worker.activate', () => {
      expect(hasPermission(perms, 'worker.activate')).toBe(true);
    });

    // Action 14: Blacklist worker
    it('Action 14 — Blacklist worker: worker.blacklist', () => {
      expect(hasPermission(perms, 'worker.blacklist')).toBe(true);
    });

    // Action 15: Lift worker blacklist (Super Admin only)
    it('Action 15 — Lift worker blacklist (Super Admin only): worker.blacklist.lift', () => {
      expect(hasPermission(perms, 'worker.blacklist.lift')).toBe(true);
    });

    // Action 16: View verification history
    it('Action 16 — View verification history: verification.review', () => {
      expect(hasPermission(perms, 'verification.review')).toBe(true);
    });

    // Action 17: Configure verification requirements
    it('Action 17 — Configure verification requirements: verification.configure', () => {
      expect(hasPermission(perms, 'verification.configure')).toBe(true);
    });
  });

  describe('6. Role Isolation — Other Roles Not Affected', () => {
    const opsAdminPerms = [
      'dashboard.view',
      'customer.view',
      'customer.manage',
      'user.status.manage',
      'worker.view',
      'worker.manage',
      'user.status.manage',
      'worker.activate',
      'verification.reassign',
      'bookings.view',
      'bookings.manage',
      'payments.view',
      'refunds.manage',
      'support.view',
      'support.manage',
      'reports.view',
      'exports.generate',
    ];

    const verifExecPerms = [
      'alert.view',
      'worker.view',
      'verification.review',
      'verification.decide',
      'verification.document.view',
      'verification.signoff',
    ];

    const supportExecPerms = [
      'bookings.view',
      'customer.view',
      'rating.view',
      'support.view',
      'support.manage',
      'worker.view',
    ];

    it('Operations Admin does NOT have verification.review or verification.signoff', () => {
      expect(hasPermission(opsAdminPerms, 'verification.review')).toBe(false);
      expect(hasPermission(opsAdminPerms, 'verification.signoff')).toBe(false);
    });

    it('Operations Admin retains worker.activate as a separate lifecycle permission', () => {
      expect(hasPermission(opsAdminPerms, 'worker.activate')).toBe(true);
    });

    it('Verification Executive has verification.review, decide, and signoff without worker.activate', () => {
      expect(hasPermission(verifExecPerms, 'verification.review')).toBe(true);
      expect(hasPermission(verifExecPerms, 'verification.decide')).toBe(true);
      expect(hasPermission(verifExecPerms, 'verification.signoff')).toBe(true);
      expect(hasPermission(verifExecPerms, 'worker.activate')).toBe(false);
    });

    it('Support Executive has NO verification permissions', () => {
      expect(hasPermission(supportExecPerms, 'verification.review')).toBe(false);
      expect(hasPermission(supportExecPerms, 'verification.decide')).toBe(false);
      expect(hasPermission(supportExecPerms, 'verification.signoff')).toBe(false);
    });

    it('worker.blacklist.lift is exclusive to Super Admin', () => {
      // Other roles do NOT get this permission
      expect(hasPermission(opsAdminPerms, 'worker.blacklist.lift')).toBe(false);
      expect(hasPermission(verifExecPerms, 'worker.blacklist.lift')).toBe(false);
      expect(hasPermission(supportExecPerms, 'worker.blacklist.lift')).toBe(false);
      // Super Admin gets it
      expect(hasPermission(SUPER_ADMIN_BACKEND_PERMISSIONS, 'worker.blacklist.lift')).toBe(true);
    });
  });
});
