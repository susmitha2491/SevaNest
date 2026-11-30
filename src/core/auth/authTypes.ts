export type AdminRole = 'SUPER_ADMIN' | 'OPERATIONS_ADMIN' | 'VERIFICATION_EXECUTIVE' | 'VERIFICATION_SUPERVISOR' | 'SUPPORT_EXECUTIVE';

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: AdminRole;
  permissions: string[];
  phone?: string | null;
  mobile?: string | null;
  status?: string | null;
  staffId?: string | null;
  createdAt?: string | null;
  userType?: string | null;
  avatarUrl?: string | null;
}

export interface AuthSession {
  user: AdminUser | null;
  accessToken: string | null;
  refreshToken: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
}

export interface LoginCredentials {
  email: string;
  password?: string;
  deviceId?: string;
  deviceName?: string;
}

export interface ActiveSessionItem {
  id: string;
  deviceId?: string;
  deviceName?: string;
  ipAddress?: string;
  lastActiveAt?: string;
  createdAt?: string;
  expiresAt?: string;
  isCurrent?: boolean;
}

export interface UpdateProfileDto {
  name?: string;
  fullName?: string;
  email?: string;
  phone?: string;
  phoneNumber?: string;
  avatarUrl?: string | null;
}

export interface ChangePasswordDto {
  currentPassword: string;
  newPassword: string;
}

export interface IAuthRepository {
  login(credentials: LoginCredentials): Promise<{ user: AdminUser; accessToken: string; refreshToken?: string }>;
  logout(token?: string): Promise<void>;
  refreshToken(token?: string): Promise<{ accessToken: string; refreshToken?: string; user?: AdminUser }>;
  getCurrentSession(accessToken?: string): Promise<AdminUser | null>;
  getAdminProfile?(): Promise<AdminUser>;
  listSessions(): Promise<ActiveSessionItem[]>;
  revokeSession(sessionId: string): Promise<void>;
  updateProfile(dto: UpdateProfileDto): Promise<AdminUser>;
  changePassword(dto: ChangePasswordDto): Promise<void>;
  uploadProfilePhoto?(file: File): Promise<{ photoUrl: string }>;
  supportsProfileUpdate: boolean;
  supportsProfilePhotoUpload?: boolean;
}
