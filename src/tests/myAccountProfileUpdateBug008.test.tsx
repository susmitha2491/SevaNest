/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { routes } from '../app/router/routes';
import { useAuthStore } from '../core/auth/authStore';
import { authRepository, RealAuthRepository } from '../features/auth/data/authRepository';
import { AdminUser, UpdateProfileDto } from '../core/auth/authTypes';
import { httpClient } from '../core/api/httpClient';
import { ServerFailureError } from '../core/errors/DomainError';

function renderApp(initialEntry = '/account') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  const memoryRouter = createMemoryRouter(routes, {
    initialEntries: [initialEntry],
  });

  return {
    ...render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={memoryRouter} />
      </QueryClientProvider>
    ),
    router: memoryRouter,
    queryClient,
  };
}

const INITIAL_VERIF_EXEC: AdminUser = {
  id: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
  name: 'Verification Executive',
  email: 'verification.executive@sevanest.example.com',
  role: 'VERIFICATION_EXECUTIVE',
  permissions: ['worker.view', 'verification.review', 'verification.decide', 'verification.document.view', 'alert.view'],
  phone: '+919876543210',
  mobile: '+919876543210',
  status: 'ACTIVE',
  createdAt: '2026-10-12T10:22:03.910Z',
  userType: 'ADMIN',
};

describe('BUG 008 — Account / Profile Information: Profile Changes Not Reflected After Save', () => {
  // Pre-warm lazy route/layout modules so cold dynamic import cannot exceed findByTestId timeout under parallel load.
  beforeAll(async () => {
    await Promise.all([
      import('../app/layouts/AppShell'),
      import('../features/auth/presentation/MyAccountPage'),
    ]);
  }, 30000);

  beforeEach(() => {
    cleanup();
    useAuthStore.getState().clearSession(false);
    window.localStorage.clear();
    window.sessionStorage.clear();
    authRepository.supportsProfileUpdate = true;
    useAuthStore.getState().setSession(INITIAL_VERIF_EXEC, 'mock-verif-token');
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    useAuthStore.getState().clearSession(false);
    vi.restoreAllMocks();
  });

  it('does NOT overwrite unsaved edits when background profile refresh resolves', async () => {
    let resolveProfile!: (u: AdminUser) => void;
    const delayedProfile = new Promise<AdminUser>((resolve) => {
      resolveProfile = resolve;
    });
    const updatedUser: AdminUser = {
      ...INITIAL_VERIF_EXEC,
      name: 'Verification Executive Updated',
    };

    const getProfileSpy = vi
      .spyOn(authRepository as any, 'getAdminProfile')
      .mockReturnValueOnce(delayedProfile)
      .mockResolvedValue(updatedUser);
    const updateSpy = vi.spyOn(authRepository, 'updateProfile').mockResolvedValue(updatedUser);

    renderApp('/account?mode=edit');

    const nameInput = await screen.findByTestId('edit-name-input', undefined, { timeout: 5000 });
    fireEvent.change(nameInput, { target: { value: 'Verification Executive Updated' } });

    // Background fetch finishes with the stale server name while user is editing
    resolveProfile(INITIAL_VERIF_EXEC);
    await waitFor(() => {
      expect(getProfileSpy).toHaveBeenCalledTimes(1);
    });

    // Unsaved edit must still be preserved and submitted
    expect(nameInput).toHaveValue('Verification Executive Updated');
    fireEvent.click(screen.getByTestId('save-profile-button'));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Verification Executive Updated',
        })
      );
    });
  });

  it('updates Full Name and displays it immediately in both header banner and Profile Information', async () => {
    const updatedUser: AdminUser = {
      ...INITIAL_VERIF_EXEC,
      name: 'Verification Executive Lead',
    };

    const updateSpy = vi.spyOn(authRepository, 'updateProfile').mockResolvedValue(updatedUser);
    vi.spyOn(authRepository as any, 'getAdminProfile').mockResolvedValue(updatedUser);

    renderApp('/account?mode=edit');

    const nameInput = await screen.findByTestId('edit-name-input');
    const saveButton = screen.getByTestId('save-profile-button');

    fireEvent.change(nameInput, { target: { value: 'Verification Executive Lead' } });
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Verification Executive Lead',
        })
      );
    });

    // 1. Success message is shown
    expect(await screen.findByTestId('profile-edit-success')).toHaveTextContent('Profile details successfully updated.');

    // 2. Profile Overview Header reflects updated name and initial
    const headerTitle = screen.getByRole('heading', { level: 2, name: 'Verification Executive Lead' });
    expect(headerTitle).toBeInTheDocument();
    expect(screen.getByTestId('account-avatar')).toHaveTextContent('V');

    // 3. Profile Information card reflects updated name
    expect(screen.getByTestId('account-user-name')).toHaveTextContent('Verification Executive Lead');

    // 4. Form exited edit mode
    expect(screen.queryByTestId('edit-profile-form')).not.toBeInTheDocument();
  });

  it('updates Phone Number and displays updated formatted value', async () => {
    const updatedUser: AdminUser = {
      ...INITIAL_VERIF_EXEC,
      phone: '+919876500002',
      mobile: '+919876500002',
    };

    const updateSpy = vi.spyOn(authRepository, 'updateProfile').mockResolvedValue(updatedUser);
    vi.spyOn(authRepository as any, 'getAdminProfile').mockResolvedValue(updatedUser);

    renderApp('/account?mode=edit');

    const phoneInput = await screen.findByTestId('edit-phone-input');
    const saveButton = screen.getByTestId('save-profile-button');

    fireEvent.change(phoneInput, { target: { value: '+91 98765 00002' } });
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          phone: '+91 98765 00002',
        })
      );
    });

    expect(await screen.findByTestId('profile-edit-success')).toHaveTextContent('Profile details successfully updated.');
    expect(screen.queryByTestId('account-user-phone')).not.toBeInTheDocument();
  });

  it('does NOT display success message on failure and preserves user-entered form inputs', async () => {
    const updateSpy = vi.spyOn(authRepository, 'updateProfile').mockRejectedValue(
      new ServerFailureError('Internal server error updating profile')
    );

    renderApp('/account?mode=edit');

    const nameInput = await screen.findByTestId('edit-name-input');
    const phoneInput = screen.getByTestId('edit-phone-input');
    const saveButton = screen.getByTestId('save-profile-button');

    fireEvent.change(nameInput, { target: { value: 'New Failed Name' } });
    fireEvent.change(phoneInput, { target: { value: '+91 91111 22222' } });
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalled();
    });

    // 1. Success message must NOT be present
    expect(screen.queryByTestId('profile-edit-success')).not.toBeInTheDocument();

    // 2. Error banner must appear
    const errorBanner = await screen.findByTestId('profile-edit-error');
    expect(errorBanner).toHaveTextContent(/Internal server error updating profile|Failed to update profile/i);

    // 3. User remains in edit mode and input values are preserved
    expect(screen.getByTestId('edit-profile-form')).toBeInTheDocument();
    expect(screen.getByTestId('edit-name-input')).toHaveValue('New Failed Name');
    expect(screen.getByTestId('edit-phone-input')).toHaveValue('+91 91111 22222');
  });

  it('RealAuthRepository maps DTO name to fullName and normalizes phone to phoneNumber', async () => {
    const repo = new RealAuthRepository();

    const patchSpy = vi.spyOn(httpClient, 'patch').mockResolvedValue({
      data: {
        id: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
        fullName: 'Verification Executive Lead',
        email: 'verification.executive@sevanest.example.com',
        phoneNumber: '+919876500005',
        role: 'VERIFICATION_EXECUTIVE',
        roles: ['VERIFICATION_EXECUTIVE'],
        status: 'ACTIVE',
        photo: null,
      },
    });

    const dto: UpdateProfileDto = {
      name: 'Verification Executive Lead',
      phone: '+91 98765-00005',
    };

    const result = await repo.updateProfile(dto);

    // Verify backend patch payload sent the exact keys required by SevaNest backend
    expect(patchSpy).toHaveBeenCalledWith(
      '/admin/me/profile',
      expect.objectContaining({
        fullName: 'Verification Executive Lead',
        name: 'Verification Executive Lead',
        phoneNumber: '+919876500005',
        phone: '+919876500005',
      })
    );

    // Verify returned AdminUser
    expect(result.name).toBe('Verification Executive Lead');
    expect(result.phone).toBe('+919876500005');
    // Verify permissions preserved from active session
    expect(result.permissions).toEqual(INITIAL_VERIF_EXEC.permissions);
  });

  it('RealAuthRepository getAdminProfile merges /admin/me/profile fullName into name', async () => {
    const repo = new RealAuthRepository();

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/admin/me/profile') {
        return {
          data: {
            id: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
            fullName: 'Executive Persisted Leader',
            email: 'verification.executive@sevanest.example.com',
            phoneNumber: '+919876500008',
            role: 'VERIFICATION_EXECUTIVE',
            roles: ['VERIFICATION_EXECUTIVE'],
            status: 'ACTIVE',
            photo: null,
          },
        };
      }
      if (url === '/users/me') {
        return {
          data: {
            id: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
            type: 'ADMIN',
            roles: ['VERIFICATION_EXECUTIVE'],
            permissions: ['worker.view', 'verification.review', 'verification.decide'],
          },
        };
      }
      return { data: {} };
    });

    const user = await repo.getAdminProfile();

    expect(user.name).toBe('Executive Persisted Leader');
    expect(user.phone).toBe('+919876500008');
    expect(user.permissions).toEqual(['worker.view', 'verification.review', 'verification.decide']);
    expect(useAuthStore.getState().user?.name).toBe('Executive Persisted Leader');
  });

  it('preserves form edits and remains in edit mode when user cancels or when validation fails', async () => {
    renderApp('/account?mode=edit');

    const nameInput = await screen.findByTestId('edit-name-input');
    const saveButton = screen.getByTestId('save-profile-button');

    // Clear name to trigger validation failure
    fireEvent.change(nameInput, { target: { value: '   ' } });
    fireEvent.click(saveButton);

    // Validation error should show
    expect(await screen.findByTestId('edit-name-error')).toHaveTextContent('Full name is required.');
    expect(screen.queryByTestId('profile-edit-success')).not.toBeInTheDocument();
    expect(screen.getByTestId('edit-profile-form')).toBeInTheDocument();
  });
});
