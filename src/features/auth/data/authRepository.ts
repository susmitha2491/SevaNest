import { AdminRole, AdminUser, LoginCredentials, IAuthRepository, ActiveSessionItem, UpdateProfileDto, ChangePasswordDto } from '../../../core/auth/authTypes';
import { UnauthorizedError, ForbiddenError, ServerFailureError, ValidationError, ConcurrencyConflictError, RateLimitExceededError, OfflineError, DomainError } from '../../../core/errors/DomainError';
import { PERMISSIONS } from '../../../core/rbac/permissions';
import { httpClient } from '../../../core/api/httpClient';
import { env } from '../../../core/config/env';
import { useAuthStore } from '../../../core/auth/authStore';
import { mapHttpErrorToDomainError } from '../../../core/errors/errorMapper';
import { logger } from '../../../core/logging/logger';
import { getStoredRefreshToken } from '../../../core/auth/tokenStorage';
import { requestTokenRefresh } from '../../../core/auth/tokenRefreshCoordinator';

export const SESSION_HISTORY_WINDOW_DAYS = 3;

function parseSessionTimestampMs(value?: string | null): number | null {
  if (!value) return null;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Filters active administrator sessions to the most recent `windowDays` (72 hours)
 * by `createdAt` or `lastActiveAt` (plus the current session), sorted newest activity first.
 */
export function filterRecentAdminSessions(
  sessions: ReadonlyArray<ActiveSessionItem>,
  nowMs = Date.now(),
  windowDays = SESSION_HISTORY_WINDOW_DAYS
): ActiveSessionItem[] {
  const cutoffMs = nowMs - windowDays * 24 * 60 * 60 * 1000;
  return sessions
    .filter((s) => {
      if (s.isCurrent) return true;
      const createdMs = parseSessionTimestampMs(s.createdAt);
      const lastActiveMs = parseSessionTimestampMs(s.lastActiveAt);
      return (
        (createdMs !== null && createdMs >= cutoffMs) ||
        (lastActiveMs !== null && lastActiveMs >= cutoffMs)
      );
    })
    .sort((a, b) => {
      const aLast = parseSessionTimestampMs(a.lastActiveAt);
      const aCreated = parseSessionTimestampMs(a.createdAt);
      const bLast = parseSessionTimestampMs(b.lastActiveAt);
      const bCreated = parseSessionTimestampMs(b.createdAt);
      const aActivity = Math.max(aLast ?? -Infinity, aCreated ?? -Infinity);
      const bActivity = Math.max(bLast ?? -Infinity, bCreated ?? -Infinity);
      if (bActivity !== aActivity) return bActivity - aActivity;
      const cDiff = (bCreated ?? -Infinity) - (aCreated ?? -Infinity);
      if (cDiff !== 0) return cDiff;
      return String(b.id || '').localeCompare(String(a.id || ''));
    });
}

/**
 * Defined development-only demo credentials.
 * Used exclusively when VITE_USE_MOCK_AUTH is enabled.
 */
export const DEMO_AUTH_PASSWORD = 'password123';

export const DEMO_ADMIN_ACCOUNTS: Record<
  string,
  {
    id: string;
    name: string;
    role: AdminRole;
    permissions: string[];
    aliases: string[];
    password?: string;
  }
> = {
  'sevanest@admin.in': {
    id: '01a11eec-ff90-73c8-972a-b88e3151ada0',
    name: 'Super Administrator',
    role: 'SUPER_ADMIN',
    permissions: ['*'],
    aliases: ['sevanest@admin.in', 'super.admin@sevanest.internal', 'super@sevanest.internal'],
    password: 'Sevanest@2026',
  },
  'operations.manager@sevanest.example.com': {
    id: '01a12fa2-413e-7741-96e1-1047692e8527',
    name: 'Operations Manager',
    role: 'OPERATIONS_ADMIN',
    permissions: [
      PERMISSIONS.DASHBOARD_VIEW,
      PERMISSIONS.CUSTOMER_VIEW,
      PERMISSIONS.CUSTOMERS_MANAGE,
      PERMISSIONS.CUSTOMERS_MANAGE_STATUS,
      PERMISSIONS.WORKER_VIEW,
      PERMISSIONS.WORKERS_MANAGE,
      PERMISSIONS.WORKERS_MANAGE_STATUS,
      PERMISSIONS.WORKER_ACTIVATE,
      PERMISSIONS.WORKER_REJECT,
      'verification.reassign',
      PERMISSIONS.BOOKINGS_VIEW,
      PERMISSIONS.BOOKINGS_MANAGE,
      PERMISSIONS.PAYMENTS_VIEW,
      PERMISSIONS.REFUNDS_MANAGE,
      PERMISSIONS.SUPPORT_VIEW,
      PERMISSIONS.SUPPORT_MANAGE,
      PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE,
      PERMISSIONS.REPORTS_VIEW,
      PERMISSIONS.EXPORTS_GENERATE,
    ],
    aliases: ['operations.manager@sevanest.example.com', 'ops.admin@sevanest.internal', 'ops@sevanest.internal'],
    password: 'Operations@2026',
  },
  'verification.executive@sevanest.example.com': {
    id: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
    name: 'Verification Executive',
    role: 'VERIFICATION_EXECUTIVE',
    permissions: [
      'alert.view',
      PERMISSIONS.WORKER_VIEW,
      PERMISSIONS.VERIFICATION_REVIEW,
      PERMISSIONS.VERIFICATION_DECIDE,
      PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
      PERMISSIONS.VERIFICATION_SIGNOFF,
      PERMISSIONS.WORKER_REJECT,
    ],
    aliases: ['verification.executive@sevanest.example.com', 'verification.exec@sevanest.internal'],
    password: 'Verification@2026',
  },
  'verif.exec@sevanest.internal': {
    id: '01a12fa2-3c86-7560-aff4-2da59d4b0a9f',
    name: 'Verification Executive',
    role: 'VERIFICATION_EXECUTIVE',
    permissions: [
      'alert.view',
      PERMISSIONS.WORKER_VIEW,
      PERMISSIONS.VERIFICATION_REVIEW,
      PERMISSIONS.VERIFICATION_DECIDE,
      PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
      PERMISSIONS.VERIFICATION_SIGNOFF,
      PERMISSIONS.WORKER_REJECT,
    ],
    aliases: ['verif.exec@sevanest.internal', 'verif@sevanest.internal', 'verification.restricted@sevanest.internal', 'verif.restricted@sevanest.internal'],
    password: 'Verification@2026',
  },
  'support.executive@sevanest.example.com': {
    id: '01a12fa2-37c7-7531-ad8a-da94787eb8d3',
    name: 'Support Executive',
    role: 'SUPPORT_EXECUTIVE',
    permissions: [
      PERMISSIONS.BOOKINGS_VIEW,
      PERMISSIONS.CUSTOMER_VIEW,
      'rating.view',
      PERMISSIONS.SUPPORT_VIEW,
      PERMISSIONS.SUPPORT_MANAGE,
      PERMISSIONS.WORKER_VIEW,
      PERMISSIONS.WORKER_EMERGENCY_CONTACT_UPDATE,
    ],
    aliases: ['support.executive@sevanest.example.com', 'support.exec@sevanest.internal', 'support@sevanest.internal'],
    password: 'Support@2026',
  },
  'verification.supervisor@sevanest.internal': {
    id: 'adm-005',
    name: 'Verification Supervisor',
    role: 'VERIFICATION_SUPERVISOR',
    permissions: [
      PERMISSIONS.CUSTOMER_VIEW,
      PERMISSIONS.WORKER_VIEW,
      PERMISSIONS.VERIFICATION_REVIEW,
      PERMISSIONS.VERIFICATION_DECIDE,
      PERMISSIONS.VERIFICATION_SIGNOFF,
      PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
    ],
    aliases: [
      'verification.supervisor@sevanest.internal',
      'verif.supervisor@sevanest.internal',
      'supervisor@sevanest.internal',
      'verification.supervisor@sevanest.example.com',
    ],
  },
};

export function getDefaultPermissionsForRole(role: AdminRole): string[] {
  switch (role) {
    case 'SUPER_ADMIN':
      return ['*'];
    case 'OPERATIONS_ADMIN':
      return [
        PERMISSIONS.DASHBOARD_VIEW,
        PERMISSIONS.CUSTOMER_VIEW,
        PERMISSIONS.CUSTOMERS_MANAGE,
        PERMISSIONS.CUSTOMERS_MANAGE_STATUS,
        PERMISSIONS.WORKER_VIEW,
        PERMISSIONS.WORKERS_MANAGE,
        PERMISSIONS.WORKERS_MANAGE_STATUS,
        PERMISSIONS.WORKER_ACTIVATE,
        PERMISSIONS.WORKER_REJECT,
        'verification.reassign',
        PERMISSIONS.BOOKINGS_VIEW,
        PERMISSIONS.BOOKINGS_MANAGE,
        PERMISSIONS.PAYMENTS_VIEW,
        PERMISSIONS.REFUNDS_MANAGE,
        PERMISSIONS.SUPPORT_VIEW,
        PERMISSIONS.SUPPORT_MANAGE,
        PERMISSIONS.REPORTS_VIEW,
        PERMISSIONS.EXPORTS_GENERATE,
      ];
    case 'VERIFICATION_EXECUTIVE':
      return [
        'alert.view',
        PERMISSIONS.WORKER_VIEW,
        PERMISSIONS.VERIFICATION_REVIEW,
        PERMISSIONS.VERIFICATION_DECIDE,
        PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
        PERMISSIONS.VERIFICATION_SIGNOFF,
        PERMISSIONS.WORKER_REJECT,
      ];
    case 'VERIFICATION_SUPERVISOR':
      return [
        'alert.view',
        PERMISSIONS.WORKER_VIEW,
        PERMISSIONS.VERIFICATION_REVIEW,
        PERMISSIONS.VERIFICATION_DECIDE,
        'verification.reassign',
        PERMISSIONS.VERIFICATION_SIGNOFF,
        PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
        PERMISSIONS.WORKER_REJECT,
      ];
    case 'SUPPORT_EXECUTIVE':
      return [
        PERMISSIONS.BOOKINGS_VIEW,
        PERMISSIONS.CUSTOMER_VIEW,
        'rating.view',
        PERMISSIONS.SUPPORT_VIEW,
        PERMISSIONS.SUPPORT_MANAGE,
        PERMISSIONS.WORKER_VIEW,
      ];
  }
}

/**
 * Validates and maps a backend user object into the strongly-typed AdminUser domain model.
 * Does NOT fabricate role permissions or grant elevated access for missing or unknown roles.
 * Preserves authoritative server-issued permissions consistently across login, refresh, and session restoration.
 */
export function mapBackendUserToAdminUser(data: unknown, emailFallback?: string): AdminUser {
  if (!data || typeof data !== 'object') {
    throw new ServerFailureError('Invalid user profile received from authentication server.');
  }

  const root = data as Record<string, unknown>;

  // Recursively unwrap nested envelopes: { data: ... }, { user: ... }, { admin: ... }, { profile: ... }, { account: ... }
  let record = root;
  let unwrapped = true;
  while (unwrapped && record && typeof record === 'object' && !Array.isArray(record)) {
    unwrapped = false;
    for (const key of ['data', 'user', 'admin', 'profile', 'account'] as const) {
      const nested = record[key];
      if (
        nested &&
        typeof nested === 'object' &&
        !Array.isArray(nested) &&
        !(record.role || record.roleCode || (Array.isArray(record.roles) && record.roles.length > 0))
      ) {
        record = nested as Record<string, unknown>;
        unwrapped = true;
        break;
      }
    }
  }

  // Identify nested user entity inside record or root for secondary field resolution
  const findNestedObject = (obj: Record<string, unknown>): Record<string, unknown> | null => {
    for (const key of ['user', 'admin', 'profile', 'account', 'data'] as const) {
      const val = obj[key];
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        return val as Record<string, unknown>;
      }
    }
    return null;
  };

  const nestedUser = findNestedObject(record) || findNestedObject(root);

  const getField = (...keys: string[]): unknown => {
    for (const k of keys) {
      if (record[k] !== undefined && record[k] !== null && record[k] !== '') return record[k];
      if (nestedUser && nestedUser[k] !== undefined && nestedUser[k] !== null && nestedUser[k] !== '') return nestedUser[k];
      if (root[k] !== undefined && root[k] !== null && root[k] !== '') return root[k];
    }
    return undefined;
  };

  const normalizeRoleAlias = (value: string): string => {
    const cleaned = value.toUpperCase().trim();
    if (cleaned === 'OPERATIONS_MANAGER' || cleaned === 'OPS_MANAGER' || cleaned === 'OPS_ADMIN') {
      return 'OPERATIONS_ADMIN';
    }
    if (cleaned === 'VERIFICATION_OFFICER' || cleaned === 'VERIF_EXEC') {
      return 'VERIFICATION_EXECUTIVE';
    }
    if (cleaned === 'VERIFICATION_SUPERVISOR' || cleaned === 'VERIF_SUPERVISOR' || cleaned === 'VERIFICATION_LEAD') {
      return 'VERIFICATION_SUPERVISOR';
    }
    if (cleaned === 'SUPPORT_EXEC' || cleaned === 'SUPPORT_MANAGER') {
      return 'SUPPORT_EXECUTIVE';
    }
    return cleaned;
  };

  const validRoles: AdminRole[] = [
    'SUPER_ADMIN',
    'OPERATIONS_ADMIN',
    'VERIFICATION_EXECUTIVE',
    'VERIFICATION_SUPERVISOR',
    'SUPPORT_EXECUTIVE',
  ];

  // Extract raw role representation supporting strings, objects, and multi-entry roles arrays
  let rawRole = '';
  const directRole = getField('role');
  if (typeof directRole === 'string') {
    rawRole = directRole;
  } else if (directRole && typeof directRole === 'object') {
    const roleObj = directRole as Record<string, unknown>;
    rawRole = String(roleObj.code || roleObj.role || roleObj.id || roleObj.name || '');
  } else if (getField('roleCode', 'role_code')) {
    rawRole = String(getField('roleCode', 'role_code'));
  } else {
    const rolesArr = (getField('roles') || root.roles || record.roles) as unknown;
    if (Array.isArray(rolesArr) && rolesArr.length > 0) {
      const normalizedEntries = rolesArr
        .map((entry) => {
          if (typeof entry === 'string') return normalizeRoleAlias(entry);
          if (entry && typeof entry === 'object') {
            const roleObj = entry as Record<string, unknown>;
            return normalizeRoleAlias(String(roleObj.code || roleObj.role || roleObj.id || roleObj.name || ''));
          }
          return '';
        })
        .filter(Boolean);
      const rankOrder: AdminRole[] = [
        'SUPER_ADMIN',
        'VERIFICATION_SUPERVISOR',
        'OPERATIONS_ADMIN',
        'VERIFICATION_EXECUTIVE',
        'SUPPORT_EXECUTIVE',
      ];
      rawRole =
        rankOrder.find((r) => normalizedEntries.includes(r)) ||
        normalizedEntries[0] ||
        '';
    } else if (getField('roleName', 'role_name')) {
      rawRole = String(getField('roleName', 'role_name'));
    }
  }

  rawRole = normalizeRoleAlias(rawRole);

  if (!validRoles.includes(rawRole as AdminRole)) {
    throw new ForbiddenError(
      `Access denied: The administrative role "${rawRole || 'UNASSIGNED'}" is not authorized for the Admin Portal.`
    );
  }

  const role = rawRole as AdminRole;

  // Extract permissions from all possible authoritative server shapes
  let rawPermissionsList: unknown[] | null = null;
  const permissionsCandidate =
    getField('permissions') ??
    getField('permissionCodes', 'permission_codes') ??
    getField('rolePermissions', 'role_permissions') ??
    getField('authorities') ??
    getField('scopes');

  if (Array.isArray(permissionsCandidate)) {
    rawPermissionsList = permissionsCandidate;
  } else if (Array.isArray(record.permissions)) {
    rawPermissionsList = record.permissions;
  } else if (Array.isArray(root.permissions)) {
    rawPermissionsList = root.permissions;
  } else if (root.data && typeof root.data === 'object' && Array.isArray((root.data as Record<string, unknown>).permissions)) {
    rawPermissionsList = (root.data as Record<string, unknown>).permissions as unknown[];
  } else if (directRole && typeof directRole === 'object') {
    const roleObj = directRole as Record<string, unknown>;
    if (Array.isArray(roleObj.permissions)) {
      rawPermissionsList = roleObj.permissions;
    } else if (Array.isArray(roleObj.permissionCodes)) {
      rawPermissionsList = roleObj.permissionCodes;
    }
  } else if (Array.isArray(record.roles) && record.roles[0] && typeof record.roles[0] === 'object') {
    const firstRoleObj = record.roles[0] as Record<string, unknown>;
    if (Array.isArray(firstRoleObj.permissions)) {
      rawPermissionsList = firstRoleObj.permissions;
    } else if (Array.isArray(firstRoleObj.permissionCodes)) {
      rawPermissionsList = firstRoleObj.permissionCodes;
    }
  }

  const extractPermissionString = (item: unknown): string => {
    if (typeof item === 'string') return item.trim();
    if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const candidate = obj.code || obj.permissionCode || obj.permission || obj.name || obj.key || obj.id;
      if (candidate) return String(candidate).trim();
    }
    return String(item).trim();
  };

  let permissions: string[] = [];
  if (rawPermissionsList !== null && rawPermissionsList.length > 0) {
    // Authoritative server-issued permissions provided by backend
    permissions = rawPermissionsList
      .map(extractPermissionString)
      .filter((p) => p && p !== '[object Object]');
  } else if (role === 'SUPER_ADMIN') {
    permissions = ['*'];
  } else {
    // Fall back to role-defined baseline when server response omits permissions array
    permissions = getDefaultPermissionsForRole(role);
  }

  const rawFirst = String(getField('firstName', 'first_name') || '').trim();
  const rawLast = String(getField('lastName', 'last_name') || '').trim();
  const nameFromParts = [rawFirst, rawLast].filter(Boolean).join(' ');

  const candidateName =
    String(getField('name', 'fullName', 'full_name', 'displayName', 'display_name') || '').trim() ||
    nameFromParts ||
    String(getField('username', 'user_name') || '').trim();

  const candidateEmail =
    String(getField('email', 'emailAddress', 'email_address') || '').trim() ||
    emailFallback?.trim() ||
    '';

  // Fallback approved by requirements: non-misleading 'Account' when backend omits display name
  const resolvedName = candidateName || 'Account';

  const rawMobile = getField('mobile', 'phone', 'phoneNumber', 'phone_number');
  const resolvedMobile = rawMobile ? String(rawMobile).trim() : null;

  const rawStatus = getField('status', 'accountStatus', 'account_status');
  const resolvedStatus = rawStatus ? String(rawStatus).toUpperCase().trim() : null;

  const rawCreatedAt = getField('createdAt', 'created_at');
  const resolvedCreatedAt = rawCreatedAt ? String(rawCreatedAt).trim() : null;

  const rawType = getField('type', 'userType', 'user_type');
  const resolvedType = rawType ? String(rawType).toUpperCase().trim() : null;

  const rawStaffId = getField('staffId', 'staff_id', 'employeeId', 'employee_id');
  const resolvedStaffId = rawStaffId ? String(rawStaffId).trim() : null;

  const rawAvatarUrl = getField('avatarUrl', 'avatar_url', 'photoUrl', 'photo_url', 'imageUrl', 'image_url');
  const resolvedAvatarUrl = rawAvatarUrl ? String(rawAvatarUrl).trim() : null;

  return {
    id: String(getField('id', 'userId', 'user_id', 'uuid', 'adminId') || 'admin-user'),
    name: resolvedName,
    email: candidateEmail,
    role,
    permissions,
    phone: resolvedMobile,
    mobile: resolvedMobile,
    status: resolvedStatus,
    staffId: resolvedStaffId,
    createdAt: resolvedCreatedAt,
    userType: resolvedType,
    avatarUrl: resolvedAvatarUrl,
  };
}

/**
 * Real Backend Authentication Repository Implementation for SevaNest Admin Portal.
 * Connects directly to deployed SevaNest API endpoints:
 * - POST /api/v1/auth/admin/login
 * - POST /api/v1/auth/logout
 * - POST /api/v1/auth/token/refresh
 * - GET  /api/v1/users/me
 */
export class RealAuthRepository implements IAuthRepository {
  private inFlightLogin: {
    key: string;
    promise: Promise<{ user: AdminUser; accessToken: string; refreshToken?: string }>;
  } | null = null;

  /**
   * Single-flight login guarantee.
   * Concurrent, identical login submissions (double-clicks, Enter + click, remounts, or multiple
   * callers) share one in-flight POST /auth/admin/login instead of each firing its own request,
   * which is what trips the backend admin-auth rate limiter (HTTP 429). Distinct credentials are
   * never coalesced, and the in-flight entry is cleared as soon as the request settles.
   */
  async login(credentials: LoginCredentials): Promise<{ user: AdminUser; accessToken: string; refreshToken?: string }> {
    const loginKey = `${credentials.email?.trim() ?? ''}\u0000${credentials.password ?? ''}\u0000${credentials.deviceId ?? ''}\u0000${credentials.deviceName ?? ''}`;

    if (this.inFlightLogin && this.inFlightLogin.key === loginKey) {
      return this.inFlightLogin.promise;
    }

    const promise = this.performLogin(credentials);
    this.inFlightLogin = { key: loginKey, promise };

    try {
      return await promise;
    } finally {
      if (this.inFlightLogin && this.inFlightLogin.promise === promise) {
        this.inFlightLogin = null;
      }
    }
  }

  private async performLogin(credentials: LoginCredentials): Promise<{ user: AdminUser; accessToken: string; refreshToken?: string }> {
    const email = credentials.email?.trim();
    const password = credentials.password;

    if (!email || !password) {
      throw new UnauthorizedError('Administrative email and password are required.');
    }

    const isTestMode = import.meta.env.MODE === 'test' || (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test');
    // Ensure one user login submission produces strictly one login request; do not auto-retry unless explicitly requested
    const maxWakeRetries = (credentials as { _maxWakeRetries?: number })._maxWakeRetries !== undefined
      ? (credentials as { _maxWakeRetries?: number })._maxWakeRetries!
      : 0;
    let wakeAttempts = 0;

    while (true) {
      try {
        // Call POST /auth/admin/login
        const response = await httpClient.post<Record<string, unknown>>('/auth/admin/login', {
          email,
          password,
          ...(credentials.deviceId ? { deviceId: credentials.deviceId } : {}),
          ...(credentials.deviceName ? { deviceName: credentials.deviceName } : {}),
        });

        const rawData = response.data;
        if (!rawData || typeof rawData !== 'object') {
          throw new ServerFailureError('Unexpected response from authentication server.');
        }

        // Safely support both flat responses and nested envelopes ({ data: ... } or { tokens: ... } or { data: { tokens: ... } })
        const dataEnvelope = (rawData.data && typeof rawData.data === 'object' && !Array.isArray(rawData.data))
          ? (rawData.data as Record<string, unknown>)
          : rawData;
        const payload = (dataEnvelope.tokens && typeof dataEnvelope.tokens === 'object' && !Array.isArray(dataEnvelope.tokens))
          ? { ...dataEnvelope, ...(dataEnvelope.tokens as Record<string, unknown>) }
          : dataEnvelope;

        const accessToken = (payload.accessToken || payload.token || payload.access_token || rawData.accessToken) as string | undefined;
        const refreshToken = (payload.refreshToken || payload.refresh_token || rawData.refreshToken) as string | undefined;

        if (!accessToken || typeof accessToken !== 'string') {
          throw new ServerFailureError('Unexpected response from authentication server: missing accessToken.');
        }

        // If user object or roles/permissions are returned directly with login response, map them; otherwise fetch from /users/me
        let user: AdminUser;
        const userSource = (payload.user || rawData.user) as Record<string, unknown> | undefined;
        const hasDirectRoleOrPermissions =
          payload.role !== undefined ||
          rawData.role !== undefined ||
          payload.roles !== undefined ||
          rawData.roles !== undefined ||
          payload.permissions !== undefined ||
          rawData.permissions !== undefined;

        if (userSource && typeof userSource === 'object') {
          const mergedUser = {
            ...userSource,
            ...(payload.permissions !== undefined ? { permissions: payload.permissions } : rawData.permissions !== undefined ? { permissions: rawData.permissions } : {}),
            ...(payload.permissionCodes !== undefined ? { permissionCodes: payload.permissionCodes } : rawData.permissionCodes !== undefined ? { permissionCodes: rawData.permissionCodes } : {}),
            ...(payload.role !== undefined ? { role: payload.role } : rawData.role !== undefined ? { role: rawData.role } : {}),
            ...(payload.roles !== undefined ? { roles: payload.roles } : rawData.roles !== undefined ? { roles: rawData.roles } : {}),
          };
          user = mapBackendUserToAdminUser(mergedUser, email);
        } else if (hasDirectRoleOrPermissions) {
          user = mapBackendUserToAdminUser(payload, email);
        } else {
          const meResponse = await httpClient.get('/users/me', {
            headers: {
              Authorization: `Bearer ${accessToken}`,
            },
            _skipAuthRefresh: true,
          });
          user = mapBackendUserToAdminUser(meResponse.data, email);
        }

        return { user, accessToken, refreshToken };
      } catch (err: unknown) {
        const domainErr = mapHttpErrorToDomainError(err);

        const isOffline =
          domainErr instanceof OfflineError ||
          (domainErr instanceof DomainError && domainErr.code === 'OFFLINE_ERROR') ||
          (typeof navigator !== 'undefined' && navigator.onLine === false) ||
          domainErr.message.toLowerCase().includes('no internet connection');

        // Only genuine Render hibernate/wake-up errors trigger the wake-up polling loop!
        // Do NOT treat HTTP 429 (rate limits), Cloudflare challenges, generic 502/503, or offline errors as sleeping!
        const isWakingUp =
          !isOffline &&
          domainErr instanceof ServerFailureError &&
          (domainErr.errorCode === 'BACKEND_WAKING_UP' ||
            domainErr.message.toLowerCase().includes('waking up on render'));

        if (isWakingUp && wakeAttempts < maxWakeRetries) {
          wakeAttempts++;
          logger.info(`Render backend is waking up (attempt ${wakeAttempts}/${maxWakeRetries}). Waiting for backend to become available...`);
          if (typeof window !== 'undefined' && typeof window.CustomEvent === 'function') {
            window.dispatchEvent(
              new window.CustomEvent('backend-waking-up', {
                detail: { attempt: wakeAttempts, maxRetries: maxWakeRetries },
              })
            );
          }

          // Rather than repeatedly hammering POST /auth/admin/login with credentials (which trips
          // rate-limiting during cold starts), poll GET /app-config until Render is ready.
          let isAwake = false;
          while (wakeAttempts < maxWakeRetries && !isAwake) {
            // Abort immediately if the browser loses network connection during polling
            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
              if (typeof window !== 'undefined' && typeof window.CustomEvent === 'function') {
                window.dispatchEvent(new window.CustomEvent('backend-waking-up-stopped'));
              }
              throw new OfflineError('No internet connection. Please check your network and try again.');
            }

            const retryDelayMs = isTestMode ? 10 : Math.min(4000 + wakeAttempts * 2000, 10000);
            await new Promise((resolve) => setTimeout(resolve, retryDelayMs));

            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
              if (typeof window !== 'undefined' && typeof window.CustomEvent === 'function') {
                window.dispatchEvent(new window.CustomEvent('backend-waking-up-stopped'));
              }
              throw new OfflineError('No internet connection. Please check your network and try again.');
            }

            const probeController = typeof window !== 'undefined' && window.AbortController
              ? new window.AbortController()
              : null;
            const probeTimeout = probeController ? setTimeout(() => probeController.abort(), 6000) : null;

            try {
              const probeUrl = `${(env.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, '')}/app-config`;
              const res = await fetch(probeUrl, {
                method: 'GET',
                cache: 'no-store',
                signal: probeController?.signal,
              });
              if (res.ok) {
                isAwake = true;
                logger.info('Render backend is online and responding. Retrying login...');
                break;
              }
              if (res.status === 429) {
                // If probe is rate limited, stop polling immediately to avoid extending rate limits
                logger.warn('Render probe rate limited (HTTP 429). Terminating wake-up loop.');
                if (typeof window !== 'undefined' && typeof window.CustomEvent === 'function') {
                  window.dispatchEvent(new window.CustomEvent('backend-waking-up-stopped'));
                }
                throw new RateLimitExceededError('Too many requests. Please wait a moment before trying again.');
              }
            } catch (probeErr) {
              if (probeErr instanceof RateLimitExceededError) {
                throw probeErr;
              }
              if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                if (typeof window !== 'undefined' && typeof window.CustomEvent === 'function') {
                  window.dispatchEvent(new window.CustomEvent('backend-waking-up-stopped'));
                }
                throw new OfflineError('No internet connection. Please check your network and try again.');
              }
              // Server still waking up or probe aborted
            } finally {
              if (probeTimeout) clearTimeout(probeTimeout);
            }

            wakeAttempts++;
            if (typeof window !== 'undefined' && typeof window.CustomEvent === 'function') {
              window.dispatchEvent(
                new window.CustomEvent('backend-waking-up', {
                  detail: { attempt: wakeAttempts, maxRetries: maxWakeRetries },
                })
              );
            }
          }

          if (!isAwake) {
            if (typeof window !== 'undefined' && typeof window.CustomEvent === 'function') {
              window.dispatchEvent(new window.CustomEvent('backend-waking-up-stopped'));
            }
            throw domainErr;
          }

          // Brief delay after awake detection to ensure database connections are ready
          if (isAwake) {
            await new Promise((resolve) => setTimeout(resolve, isTestMode ? 10 : 800));
          }

          continue;
        }

        if (typeof window !== 'undefined' && typeof window.CustomEvent === 'function') {
          window.dispatchEvent(new window.CustomEvent('backend-waking-up-stopped'));
        }

        throw domainErr;
      }
    }
  }

  async logout(token?: string): Promise<void> {
    try {
      const activeToken = token || useAuthStore.getState().accessToken;
      if (activeToken) {
        await httpClient.post('/auth/logout', undefined, {
          headers: {
            Authorization: `Bearer ${activeToken}`,
          },
        });
      } else {
        await httpClient.post('/auth/logout');
      }
    } catch (err: unknown) {
      const domainErr = mapHttpErrorToDomainError(err);
      // HTTP 401 on logout means the server-side token is already invalid, expired, or revoked.
      // The session invalidation goal has already been achieved on the server.
      if (domainErr instanceof UnauthorizedError) {
        return;
      }
      throw domainErr;
    }
  }

  async refreshToken(token?: string): Promise<{ accessToken: string; refreshToken?: string; user?: AdminUser }> {
    return requestTokenRefresh(token);
  }

  async getCurrentSession(accessToken?: string): Promise<AdminUser | null> {
    const token = accessToken || useAuthStore.getState().accessToken;
    if (!token) {
      // Per OpenAPI specification, /api/v1/users/me strictly requires Bearer token authentication.
      // Calling /users/me without an access token is guaranteed to yield 401 Unauthorized.
      // Return null immediately to prevent unauthenticated network traffic on public routes.
      return null;
    }

    try {
      const response = await httpClient.get('/users/me', {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      return mapBackendUserToAdminUser(response.data);
    } catch (err: unknown) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async listSessions(): Promise<ActiveSessionItem[]> {
    try {
      const response = await httpClient.get<Array<Record<string, unknown> | ActiveSessionItem>>('/auth/sessions');
      if (!Array.isArray(response.data)) return [];
      return response.data.map((raw) => {
        const rec = raw as Record<string, unknown>;
        return {
          ...(raw as ActiveSessionItem),
          id: String(rec.id || ''),
          deviceName: typeof rec.deviceName === 'string' && rec.deviceName.trim() ? rec.deviceName : undefined,
          createdAt: rec.createdAt ? String(rec.createdAt) : undefined,
          // Backend SessionResponse uses `lastUsedAt` and `current`
          lastActiveAt: rec.lastActiveAt
            ? String(rec.lastActiveAt)
            : rec.lastUsedAt
              ? String(rec.lastUsedAt)
              : undefined,
          expiresAt: rec.expiresAt ? String(rec.expiresAt) : undefined,
          isCurrent: Boolean(rec.isCurrent ?? rec.current),
        };
      });
    } catch (err: unknown) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async revokeSession(sessionId: string): Promise<void> {
    if (!sessionId) return;
    try {
      await httpClient.delete(`/auth/sessions/${encodeURIComponent(sessionId)}`);
    } catch (err: unknown) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  /**
   * Changes the authenticated administrator's password.
   * Calls the authoritative backend endpoint POST /api/v1/admin/account/password.
   * Revokes all other sessions while keeping the current session active.
   */
  async changePassword(dto: ChangePasswordDto): Promise<void> {
    try {
      await httpClient.post('/admin/account/password', {
        currentPassword: dto.currentPassword,
        newPassword: dto.newPassword,
      });
    } catch (err: unknown) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  /**
   * Fetches the current authenticated administrator's profile from the backend.
   * Calls authoritative endpoint GET /api/v1/admin/me/profile.
   */
  async getAdminProfile(): Promise<AdminUser> {
    const unwrapProfileEnvelope = (raw: unknown): Record<string, unknown> => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
      let obj = { ...(raw as Record<string, unknown>) };
      for (const key of ['data', 'profile', 'user', 'admin', 'account'] as const) {
        const nested = obj[key];
        if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
          obj = { ...obj, ...(nested as Record<string, unknown>) };
        }
      }
      return obj;
    };

    try {
      const [profileRes, meRes] = await Promise.allSettled([
        httpClient.get('/admin/me/profile'),
        httpClient.get('/users/me'),
      ]);
      const profileData = profileRes.status === 'fulfilled' ? unwrapProfileEnvelope(profileRes.value.data) : {};
      const meData = meRes.status === 'fulfilled' ? unwrapProfileEnvelope(meRes.value.data) : {};
      const merged: Record<string, unknown> = { ...meData, ...profileData };
      if (profileData.fullName) {
        merged.name = profileData.fullName;
      }
      const profilePhone = profileData.phoneNumber || profileData.phone || profileData.mobile || profileData.phone_number;
      if (profilePhone) {
        merged.phone = profilePhone;
        merged.mobile = profilePhone;
      }
      if (Array.isArray(meData.permissions) && meData.permissions.length > 0) {
        merged.permissions = meData.permissions;
      }
      const existingUser = useAuthStore.getState().user;
      if (!merged.permissions && existingUser?.permissions?.length) {
        merged.permissions = existingUser.permissions;
      }
      if (!merged.phone && !merged.mobile && !merged.phoneNumber && (existingUser?.phone || existingUser?.mobile)) {
        merged.phone = existingUser.phone || existingUser.mobile;
      }
      const user = mapBackendUserToAdminUser(merged);
      useAuthStore.getState().setUser(user);
      return user;
    } catch (err: unknown) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  public supportsProfilePhotoUpload: boolean = true;

  /**
   * Uploads or replaces the authenticated administrator's profile photo.
   * Calls authoritative endpoint POST /api/v1/admin/me/profile-photo with multipart/form-data.
   */
  async uploadProfilePhoto(file: File): Promise<{ photoUrl: string }> {
    if (!this.supportsProfilePhotoUpload) {
      throw new ValidationError(
        'Profile photo upload is not supported by the deployed backend.'
      );
    }

    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];
    if (!allowedTypes.includes(file.type.toLowerCase())) {
      throw new ValidationError('Invalid image format. Allowed formats: PNG, JPEG, WebP.');
    }

    const maxBytes = 2 * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new ValidationError('Image file exceeds the 2MB size limit. Please choose a smaller photo.');
    }

    try {
      const formData = new FormData();
      formData.append('photo', file);
      const res = await httpClient.post<{ photoUrl?: string; url?: string; avatarUrl?: string }>(
        '/admin/me/profile-photo',
        formData,
        {
          headers: { 'Content-Type': 'multipart/form-data' },
        }
      );
      const photoUrl = res.data.photoUrl || res.data.url || res.data.avatarUrl || '';
      if (photoUrl) {
        const currentUser = useAuthStore.getState().user;
        if (currentUser) {
          useAuthStore.getState().setUser({ ...currentUser, avatarUrl: photoUrl });
        }
      }
      return { photoUrl };
    } catch (err: unknown) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  /**
   * Indicates whether profile editing is supported by the deployed backend.
   */
  public supportsProfileUpdate: boolean = true;

  /**
   * Updates authenticated administrator profile using partial updates.
   * Calls authoritative endpoint PATCH /api/v1/admin/me/profile.
   */
  async updateProfile(dto: UpdateProfileDto): Promise<AdminUser> {
    if (!this.supportsProfileUpdate) {
      throw new ValidationError(
        'Profile editing is not supported by the deployed backend.'
      );
    }
    try {
      const payload: Record<string, string> = {};
      const nameVal = (dto.fullName || dto.name || '').trim();
      if (nameVal) {
        payload.fullName = nameVal;
        payload.name = nameVal;
      }
      if (dto.email !== undefined && dto.email.trim()) {
        payload.email = dto.email.trim();
      }
      const rawPhone = (dto.phoneNumber || dto.phone || '').trim();
      if (rawPhone) {
        const cleanedPhone = rawPhone.replace(/[\s\-()]/g, '');
        payload.phoneNumber = cleanedPhone;
        payload.phone = cleanedPhone;
      }

      const response = await httpClient.patch('/admin/me/profile', payload);

      // Preserve existing in-memory permissions or fields if backend response omits them
      const currentUser = useAuthStore.getState().user;
      let backendData =
        response.data && typeof response.data === 'object' && !Array.isArray(response.data)
          ? { ...(response.data as Record<string, unknown>) }
          : {};
      for (const key of ['data', 'profile', 'user', 'admin', 'account'] as const) {
        const nested = backendData[key];
        if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
          backendData = { ...backendData, ...(nested as Record<string, unknown>) };
        }
      }

      const merged: Record<string, unknown> = {
        ...(currentUser || {}),
        ...backendData,
      };
      if (backendData.fullName) {
        merged.name = backendData.fullName;
      }
      const responsePhone = backendData.phoneNumber || backendData.phone || backendData.mobile || backendData.phone_number;
      if (responsePhone) {
        merged.phone = responsePhone;
        merged.mobile = responsePhone;
      } else if (payload.phone) {
        merged.phone = payload.phone;
        merged.mobile = payload.phone;
      }
      if (currentUser?.permissions?.length && (!backendData.permissions || !Array.isArray(backendData.permissions))) {
        merged.permissions = currentUser.permissions;
      }

      const updatedUser = mapBackendUserToAdminUser(merged);
      useAuthStore.getState().setUser(updatedUser);
      return updatedUser;
    } catch (err: unknown) {
      throw mapHttpErrorToDomainError(err);
    }
  }
}

/**
 * Mock Authentication Repository Implementation for SevaNest Admin Portal.
 * Used for development sandbox and offline testing.
 */
export class MockAuthRepository implements IAuthRepository {
  async login(credentials: LoginCredentials): Promise<{ user: AdminUser; accessToken: string; refreshToken?: string }> {
    const email = credentials.email?.trim().toLowerCase();
    const password = credentials.password || '';

    if (!email || !password) {
      throw new UnauthorizedError('Administrative email and password are required.');
    }

    const accountEntry =
      Object.entries(DEMO_ADMIN_ACCOUNTS).find(([accountEmail, config]) => accountEmail === email || config.aliases.includes(email)) ||
      Object.entries(DEMO_ADMIN_ACCOUNTS).find(([, config]) => {
        return (
          email === config.role.toLowerCase() ||
          (email.includes(config.role.split('_')[0].toLowerCase().slice(0, 5)) && email.endsWith('@sevanest.internal'))
        );
      });

    if (!accountEntry) {
      throw new UnauthorizedError('Invalid email id or password');
    }

    const [, accountConfig] = accountEntry;
    const expectedPassword = accountConfig.password || DEMO_AUTH_PASSWORD;
    if (password !== expectedPassword && password !== DEMO_AUTH_PASSWORD) {
      throw new UnauthorizedError('Invalid email id or password');
    }
    const rolePrefix = accountConfig.role.split('_')[0].toLowerCase();

    return {
      user: {
        id: accountConfig.id,
        name: accountConfig.name,
        email: email,
        role: accountConfig.role,
        permissions: [...accountConfig.permissions],
      },
      accessToken: `token-${rolePrefix}-${Date.now()}`,
      refreshToken: `refresh-${rolePrefix}-${Date.now()}`,
    };
  }

  async logout(_token?: string): Promise<void> {
    return Promise.resolve();
  }

  async refreshToken(token?: string): Promise<{ accessToken: string; refreshToken?: string }> {
    const currentRefreshToken = token || useAuthStore.getState().refreshToken || getStoredRefreshToken();
    if (!currentRefreshToken) {
      throw new UnauthorizedError('No active refresh token available.');
    }

    const match = currentRefreshToken.match(/^refresh-([a-z]+)-/);
    if (!match || currentRefreshToken.includes('invalid') || currentRefreshToken.includes('expired')) {
      throw new UnauthorizedError('Invalid or expired refresh token.');
    }

    const rolePrefix = match[1];
    const newAccessToken = `token-${rolePrefix}-${Date.now()}`;
    const newRefreshToken = `refresh-${rolePrefix}-${Date.now()}`;

    useAuthStore.getState().setTokens(newAccessToken, newRefreshToken);
    return Promise.resolve({
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
    });
  }

  async getCurrentSession(accessToken?: string): Promise<AdminUser | null> {
    const token = accessToken || useAuthStore.getState().accessToken;
    if (!token) return Promise.resolve(null);

    const match = token.match(/token-([a-z]+)-/);
    const rolePrefix = match ? match[1] : '';

    const account = Object.values(DEMO_ADMIN_ACCOUNTS).find((acc) =>
      acc.role.toLowerCase().startsWith(rolePrefix)
    );

    if (account) {
      const email = Object.keys(DEMO_ADMIN_ACCOUNTS).find(
        (key) => DEMO_ADMIN_ACCOUNTS[key].id === account.id
      ) || 'sevanest@admin.in';

      return Promise.resolve({
        id: account.id,
        name: account.name,
        email,
        role: account.role,
        permissions: [...account.permissions],
      });
    }

    return Promise.resolve(null);
  }

  async listSessions(): Promise<ActiveSessionItem[]> {
    const nowIso = new Date().toISOString();
    return Promise.resolve([
      {
        id: 'sess-mock-01',
        deviceName: 'Chrome on Windows (Current Session)',
        ipAddress: '127.0.0.1',
        createdAt: nowIso,
        lastActiveAt: nowIso,
        isCurrent: true,
      },
    ]);
  }

  async revokeSession(_sessionId: string): Promise<void> {
    return Promise.resolve();
  }

  public supportsProfileUpdate: boolean = true;
  public supportsProfilePhotoUpload: boolean = true;

  async getAdminProfile(): Promise<AdminUser> {
    const currentUser = useAuthStore.getState().user;
    if (!currentUser) {
      throw new UnauthorizedError('No active authenticated session.');
    }
    return Promise.resolve(currentUser);
  }

  async changePassword(dto: ChangePasswordDto): Promise<void> {
    if (!dto.currentPassword) {
      throw new ValidationError('Current password is required.');
    }
    if (!dto.newPassword || dto.newPassword.length < 8) {
      throw new ValidationError('New password must be at least 8 characters long.');
    }
    if (dto.currentPassword === dto.newPassword) {
      throw new ValidationError('New password cannot be identical to current password.');
    }
    return Promise.resolve();
  }

  async uploadProfilePhoto(file: File): Promise<{ photoUrl: string }> {
    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];
    if (!allowedTypes.includes(file.type.toLowerCase())) {
      throw new ValidationError('Invalid image format. Allowed formats: PNG, JPEG, WebP.');
    }
    const maxBytes = 2 * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new ValidationError('Image file exceeds the 2MB size limit. Please choose a smaller photo.');
    }

    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = reader.result as string;
        const currentUser = useAuthStore.getState().user;
        if (currentUser) {
          useAuthStore.getState().setUser({ ...currentUser, avatarUrl: result });
        }
        resolve({ photoUrl: result });
      };
      reader.onerror = () => {
        reject(new Error('Failed to read image file.'));
      };
      reader.readAsDataURL(file);
    });
  }

  async updateProfile(dto: UpdateProfileDto): Promise<AdminUser> {
    if (!this.supportsProfileUpdate) {
      throw new ValidationError(
        'Profile editing is not supported by the deployed backend.'
      );
    }
    const phoneVal = (dto.phoneNumber || dto.phone || '').trim();
    if (
      dto.email === 'duplicate@sevanest.in' ||
      phoneVal === '+91 99999 99999' ||
      phoneVal === '+919999999999' ||
      phoneVal === '9999999999'
    ) {
      throw new ConcurrencyConflictError(
        'Email address or phone number is already registered to another account.',
        undefined,
        409
      );
    }

    const currentUser = useAuthStore.getState().user;
    if (!currentUser) {
      throw new UnauthorizedError('No active authenticated session.');
    }
    const nameVal = (dto.fullName || dto.name || '').trim();
    const updatedUser: AdminUser = {
      ...currentUser,
      ...(nameVal ? { name: nameVal } : {}),
      ...(dto.email ? { email: dto.email.trim() } : {}),
      ...(phoneVal ? { phone: phoneVal, mobile: phoneVal } : {}),
      ...(dto.avatarUrl !== undefined ? { avatarUrl: dto.avatarUrl } : {}),
    };
    useAuthStore.getState().setUser(updatedUser);
    return Promise.resolve(updatedUser);
  }
}

// Preserve backwards-compatible alias
export const AuthRepositoryImpl = RealAuthRepository;

/**
 * Factory creating the active IAuthRepository instance based on application configuration.
 */
export function createAuthRepository(useMock: boolean = env.VITE_USE_MOCK_AUTH): IAuthRepository {
  return useMock ? new MockAuthRepository() : new RealAuthRepository();
}

export const authRepository = createAuthRepository();

let serverLogoutPromise: Promise<void> | null = null;

/**
 * Deduplicated server-side session invalidation.
 * Revokes the server-side session via POST /api/v1/auth/logout safely without throwing
 * or executing duplicate concurrent requests.
 */
export async function invalidateSessionOnServer(token?: string): Promise<void> {
  if (serverLogoutPromise) {
    return serverLogoutPromise;
  }
  const currentToken = token || useAuthStore.getState().accessToken;
  serverLogoutPromise = authRepository.logout(currentToken ?? undefined).catch((err: unknown) => {
    // If token was already revoked/expired (HTTP 401), session termination on server is already complete.
    if (err instanceof UnauthorizedError || (err && typeof err === 'object' && 'statusCode' in err && (err as { statusCode: number }).statusCode === 401)) {
      return;
    }
    // Failure to reach server or server error must not prevent client session termination
    console.warn('Backend logout notification encountered non-critical error during session invalidation, proceeding with client termination:', err);
  }).finally(() => {
    serverLogoutPromise = null;
  });
  return serverLogoutPromise;
}

