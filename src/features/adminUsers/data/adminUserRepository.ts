import {
  AdminAccountItem,
  CreateAdminAccountDto,
  ChangeAdminAccountRoleDto,
  UpdateAdminAccountStatusDto,
  PaginatedAdminAccounts,
  IAdminUserRepository,
} from '../domain/types';
import { AdminRole } from '../../../core/auth/authTypes';
import { httpClient } from '../../../core/api/httpClient';
import { env } from '../../../core/config/env';
import { mapHttpErrorToDomainError, readHeaderValue } from '../../../core/errors/errorMapper';
import {
  ValidationError,
  ForbiddenError,
  ConcurrencyConflictError,
  ServerFailureError,
} from '../../../core/errors/DomainError';
import { formatPhoneNumber } from '../../../core/utils/phoneDirectory';

const VALID_ADMIN_ROLES: AdminRole[] = [
  'SUPER_ADMIN',
  'OPERATIONS_ADMIN',
  'VERIFICATION_EXECUTIVE',
  'VERIFICATION_SUPERVISOR',
  'SUPPORT_EXECUTIVE',
];

export function mapBackendAccountToAdminItem(raw: Record<string, unknown>, etag?: string): AdminAccountItem {
  const id = String(raw.id || raw.userId || '');
  const email = String(raw.email || '');
  const rawRole = String(raw.roleCode || raw.role || (Array.isArray(raw.roles) ? raw.roles[0] : '') || '');

  if (!VALID_ADMIN_ROLES.includes(rawRole as AdminRole)) {
    throw new ForbiddenError(
      `Access denied: Account "${id || email}" does not possess an authorized administrative role.`
    );
  }

  const role = rawRole as AdminRole;
  const status = String(raw.status || '').toUpperCase() === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE';
  const type = 'ADMIN';

  // Contact phone number (unmasked standard format)
  let mobileMasked = raw.mobileMasked ? String(raw.mobileMasked) : undefined;
  if (raw.mobile) {
    const rawMobile = String(raw.mobile).trim();
    mobileMasked = formatPhoneNumber(rawMobile);
  }

  const name = String(raw.name || raw.fullName || email.split('@')[0] || 'Admin User');
  const createdAt = String(raw.createdAt || new Date().toISOString());
  const updatedAt = raw.updatedAt ? String(raw.updatedAt) : undefined;
  const resolvedEtag =
    etag?.trim() || (typeof raw.etag === 'string' && raw.etag.trim() ? raw.etag.trim() : undefined);

  return {
    id,
    email,
    name,
    mobileMasked,
    type,
    status,
    role,
    createdAt,
    updatedAt,
    ...(resolvedEtag ? { etag: resolvedEtag } : {}),
  };
}

export class RealAdminUserRepository implements IAdminUserRepository {
  async getAdminUsers(params?: {
    page?: number;
    limit?: number;
    status?: 'ACTIVE' | 'SUSPENDED';
  }): Promise<PaginatedAdminAccounts> {
    try {
      const page = params?.page || 1;
      const limit = params?.limit || 20;
      const queryParams: Record<string, unknown> = {
        type: 'ADMIN',
        page,
        limit,
      };

      if (params?.status) {
        queryParams.status = params.status;
      }

      const response = await httpClient.get('/admin/users', { params: queryParams });
      const data = response.data;

      let items: unknown[] = [];
      let totalCount = 0;

      if (Array.isArray(data)) {
        items = data;
        totalCount = data.length;
      } else if (data && typeof data === 'object') {
        const record = data as Record<string, unknown>;
        if (Array.isArray(record.items)) items = record.items;
        else if (Array.isArray(record.users)) items = record.users;
        else if (Array.isArray(record.data)) items = record.data;

        totalCount =
          typeof record.totalCount === 'number'
            ? record.totalCount
            : typeof record.total === 'number'
            ? record.total
            : items.length;
      }

      const mappedItems = items
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => mapBackendAccountToAdminItem(item));

      const totalPages = Math.max(1, Math.ceil(totalCount / limit));

      return {
        items: mappedItems,
        totalCount,
        page,
        limit,
        totalPages,
      };
    } catch (err: unknown) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async getAdminUserById(userId: string): Promise<AdminAccountItem> {
    if (!userId?.trim()) {
      throw new ValidationError('User identifier is required.');
    }

    try {
      const response = await httpClient.get(`/admin/users/${encodeURIComponent(userId.trim())}`);
      if (!response.data || typeof response.data !== 'object') {
        throw new ServerFailureError(`Invalid response received for user ${userId}.`);
      }
      const etag = readHeaderValue(response.headers, 'etag');
      return mapBackendAccountToAdminItem(response.data as Record<string, unknown>, etag);
    } catch (err: unknown) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  private async resolveIfMatchHeader(userId: string, providedEtag?: string): Promise<string> {
    const explicit = providedEtag?.trim();
    if (explicit) {
      return explicit;
    }

    const current = await this.getAdminUserById(userId);
    const loadedEtag = current.etag?.trim();
    if (!loadedEtag) {
      throw new ValidationError(
        'Unable to verify the current administrator record version (missing ETag). Please refresh the administrator list and try again.'
      );
    }
    return loadedEtag;
  }

  async createAdminUser(dto: CreateAdminAccountDto): Promise<AdminAccountItem> {
    const email = dto.email?.trim();
    const password = dto.password;
    const roleCode = dto.roleCode;

    if (!email || email.length > 254 || !email.includes('@')) {
      throw new ValidationError('A valid email address (max 254 characters) is required for administrator provisioning.');
    }

    if (!password || !password.trim()) {
      throw new ValidationError('Password cannot be blank.');
    }
    if (password.length < 12) {
      throw new ValidationError('Password must be at least 12 characters long.');
    }
    if (password.length > 256) {
      throw new ValidationError('Password must not exceed 256 characters.');
    }

    if (!VALID_ADMIN_ROLES.includes(roleCode)) {
      throw new ValidationError(`Invalid role code "${roleCode}".`);
    }

    try {
      const response = await httpClient.post('/admin/users', {
        email,
        password,
        roleCode,
      });

      if (!response.data || typeof response.data !== 'object') {
        throw new ServerFailureError('Unexpected response from administrator creation endpoint.');
      }

      const etag = readHeaderValue(response.headers, 'etag');
      return mapBackendAccountToAdminItem(response.data as Record<string, unknown>, etag);
    } catch (err: unknown) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async changeAdminUserRole(userId: string, dto: ChangeAdminAccountRoleDto): Promise<AdminAccountItem> {
    if (!userId?.trim()) {
      throw new ValidationError('User identifier is required.');
    }

    if (!VALID_ADMIN_ROLES.includes(dto.roleCode)) {
      throw new ValidationError(`Invalid role code "${dto.roleCode}".`);
    }

    try {
      const ifMatch = await this.resolveIfMatchHeader(userId, dto.etag);
      const response = await httpClient.put(
        `/admin/users/${encodeURIComponent(userId.trim())}/role`,
        {
          roleCode: dto.roleCode,
          reason: dto.reason?.trim() || undefined,
        },
        {
          headers: {
            'If-Match': ifMatch,
          },
        }
      );

      if (!response.data || typeof response.data !== 'object') {
        throw new ServerFailureError('Unexpected response from role modification endpoint.');
      }

      const updatedEtag = readHeaderValue(response.headers, 'etag');
      return mapBackendAccountToAdminItem(response.data as Record<string, unknown>, updatedEtag);
    } catch (err: unknown) {
      throw mapHttpErrorToDomainError(err);
    }
  }

  async updateAdminUserStatus(userId: string, dto: UpdateAdminAccountStatusDto): Promise<AdminAccountItem> {
    if (!userId?.trim()) {
      throw new ValidationError('User identifier is required.');
    }

    if (!dto.reason?.trim()) {
      throw new ValidationError('Operational justification remarks are mandatory for status changes.');
    }

    if (dto.status !== 'ACTIVE' && dto.status !== 'SUSPENDED') {
      throw new ValidationError('Status must be either ACTIVE or SUSPENDED.');
    }

    try {
      const ifMatch = await this.resolveIfMatchHeader(userId, dto.etag);
      const response = await httpClient.patch(
        `/admin/users/${encodeURIComponent(userId.trim())}/status`,
        {
          status: dto.status,
          reason: dto.reason.trim(),
        },
        {
          headers: {
            'If-Match': ifMatch,
          },
        }
      );

      if (!response.data || typeof response.data !== 'object') {
        throw new ServerFailureError('Unexpected response from status modification endpoint.');
      }

      const updatedEtag = readHeaderValue(response.headers, 'etag');
      return mapBackendAccountToAdminItem(response.data as Record<string, unknown>, updatedEtag);
    } catch (err: unknown) {
      throw mapHttpErrorToDomainError(err);
    }
  }
}

export class MockAdminUserRepository implements IAdminUserRepository {
  private accounts: AdminAccountItem[] = [
    {
      id: 'adm-001',
      email: 'super.admin@sevanest.internal',
      name: 'Rajesh Sharma',
      mobileMasked: '+91 98111 23456',
      type: 'ADMIN',
      status: 'ACTIVE',
      role: 'SUPER_ADMIN',
      createdAt: '2026-01-15T09:00:00.000Z',
      etag: 'W/"mock-adm-001-v1"',
    },
    {
      id: 'adm-002',
      email: 'ops.admin@sevanest.internal',
      name: 'Vikram Joshi',
      mobileMasked: '+91 98222 34567',
      type: 'ADMIN',
      status: 'ACTIVE',
      role: 'OPERATIONS_ADMIN',
      createdAt: '2026-02-01T10:30:00.000Z',
      etag: 'W/"mock-adm-002-v1"',
    },
    {
      id: 'adm-003',
      email: 'verification.exec@sevanest.internal',
      name: 'Pooja Varma',
      mobileMasked: '+91 98333 45678',
      type: 'ADMIN',
      status: 'ACTIVE',
      role: 'VERIFICATION_EXECUTIVE',
      createdAt: '2026-02-15T11:00:00.000Z',
      etag: 'W/"mock-adm-003-v1"',
    },
    {
      id: 'adm-004',
      email: 'support.exec@sevanest.internal',
      name: 'Kavita Rao',
      mobileMasked: '+91 98444 56789',
      type: 'ADMIN',
      status: 'ACTIVE',
      role: 'SUPPORT_EXECUTIVE',
      createdAt: '2026-03-01T08:45:00.000Z',
      etag: 'W/"mock-adm-004-v1"',
    },
  ];

  async getAdminUsers(params?: {
    page?: number;
    limit?: number;
    status?: 'ACTIVE' | 'SUSPENDED';
  }): Promise<PaginatedAdminAccounts> {
    let list = this.accounts;
    if (params?.status) {
      list = list.filter((a) => a.status === params.status);
    }

    const page = params?.page || 1;
    const limit = params?.limit || 20;
    const totalCount = list.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / limit));
    const startIndex = (page - 1) * limit;
    const items = list.slice(startIndex, startIndex + limit);

    return {
      items: JSON.parse(JSON.stringify(items)),
      totalCount,
      page,
      limit,
      totalPages,
    };
  }

  async getAdminUserById(userId: string): Promise<AdminAccountItem> {
    const acc = this.accounts.find((a) => a.id === userId);
    if (!acc) throw new ServerFailureError(`Admin account ${userId} not found.`);
    return JSON.parse(JSON.stringify(acc));
  }

  async createAdminUser(dto: CreateAdminAccountDto): Promise<AdminAccountItem> {
    if (!dto.email?.trim() || dto.email.trim().length > 254 || !dto.email.includes('@')) {
      throw new ValidationError('A valid email address (max 254 characters) is required.');
    }
    if (!dto.password || !dto.password.trim()) {
      throw new ValidationError('Password cannot be blank.');
    }
    if (dto.password.length < 12) {
      throw new ValidationError('Password must be at least 12 characters long.');
    }
    if (dto.password.length > 256) {
      throw new ValidationError('Password must not exceed 256 characters.');
    }
    if (this.accounts.some((a) => a.email.toLowerCase() === dto.email.trim().toLowerCase())) {
      throw new ValidationError(`An account with email "${dto.email}" already exists.`);
    }

    const newAcc: AdminAccountItem = {
      id: `adm-${Date.now().toString().slice(-4)}`,
      email: dto.email.trim().toLowerCase(),
      name: dto.email.split('@')[0],
      mobileMasked: '+91 98555 67890',
      type: 'ADMIN',
      status: 'ACTIVE',
      role: dto.roleCode,
      createdAt: new Date().toISOString(),
      etag: `W/"mock-adm-${Date.now()}-v1"`,
    };

    this.accounts.push(newAcc);
    return JSON.parse(JSON.stringify(newAcc));
  }

  async changeAdminUserRole(userId: string, dto: ChangeAdminAccountRoleDto): Promise<AdminAccountItem> {
    const acc = this.accounts.find((a) => a.id === userId);
    if (!acc) throw new ServerFailureError(`Admin account ${userId} not found.`);
    if (dto.etag?.trim() && acc.etag && dto.etag.trim() !== acc.etag) {
      throw new ConcurrencyConflictError(
        'STALE_VERSION: This administrator record was modified by another session. Please reload and retry.',
        undefined,
        412,
        'STALE_VERSION'
      );
    }

    acc.role = dto.roleCode;
    acc.updatedAt = new Date().toISOString();
    acc.etag = `W/"mock-${acc.id}-${Date.now()}"`;
    return JSON.parse(JSON.stringify(acc));
  }

  async updateAdminUserStatus(userId: string, dto: UpdateAdminAccountStatusDto): Promise<AdminAccountItem> {
    if (!dto.reason?.trim()) {
      throw new ValidationError('Operational justification remarks are mandatory for status changes.');
    }
    const acc = this.accounts.find((a) => a.id === userId);
    if (!acc) throw new ServerFailureError(`Admin account ${userId} not found.`);
    if (dto.etag?.trim() && acc.etag && dto.etag.trim() !== acc.etag) {
      throw new ConcurrencyConflictError(
        'STALE_VERSION: This administrator record was modified by another session. Please reload and retry.',
        undefined,
        412,
        'STALE_VERSION'
      );
    }

    acc.status = dto.status;
    acc.updatedAt = new Date().toISOString();
    acc.etag = `W/"mock-${acc.id}-${Date.now()}"`;
    return JSON.parse(JSON.stringify(acc));
  }
}

/**
 * Factory creating the active IAdminUserRepository instance based on application configuration.
 * Always forces RealAdminUserRepository in production builds so mock accounts cannot be selected
 * or bundled into production assets.
 */
export function createAdminUserRepository(
  useMock: boolean = env.VITE_USE_MOCK_AUTH
): IAdminUserRepository {
  if (import.meta.env.PROD) {
    return new RealAdminUserRepository();
  }
  return useMock ? new MockAdminUserRepository() : new RealAdminUserRepository();
}

export const adminUserRepository = createAdminUserRepository();
