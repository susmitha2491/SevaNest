import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SignInPage } from '../features/auth/presentation/SignInPage';
import { authRepository } from '../features/auth/data/authRepository';
import { useAuthStore } from '../core/auth/authStore';

describe('BUG 001 — Login Button Text Microcopy Audit', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().clearSession(false);
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: 0 },
        mutations: { retry: false },
      },
    });
  });

  it('displays the exact primary button text "Sign In" and does not contain "Sign In to Operations Console"', () => {
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/auth/login']}>
          <Routes>
            <Route path="/auth/login" element={<SignInPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    // 1. Verify button exists with accessible name "Sign In"
    const submitBtn = screen.getByRole('button', { name: /^Sign In$/i });
    expect(submitBtn).toBeInTheDocument();
    expect(submitBtn).toHaveAttribute('type', 'submit');

    // 2. Verify visible text inside button is "Sign In"
    expect(submitBtn).toHaveTextContent(/^Sign In$/i);

    // 3. Verify old text "Sign In to Operations Console" is completely removed
    expect(screen.queryByText(/Sign In to Operations Console/i)).not.toBeInTheDocument();
  });

  it('preserves existing button styling, 44px height, and layout', () => {
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/auth/login']}>
          <Routes>
            <Route path="/auth/login" element={<SignInPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const submitBtn = screen.getByRole('button', { name: /^Sign In$/i });
    expect(submitBtn.style.height).toBe('44px');
    expect(submitBtn.style.minHeight).toBe('44px');
    expect(submitBtn.style.display).toBe('flex');
    expect(submitBtn.style.alignItems).toBe('center');
    expect(submitBtn.style.justifyContent).toBe('center');
  });

  it('keeps rotating spinner and "Signing In..." loading state unchanged during authentication', async () => {
    let resolveLogin: (val: unknown) => void;
    const pendingPromise = new Promise((resolve) => {
      resolveLogin = resolve;
    });

    vi.spyOn(authRepository, 'login').mockImplementation(() => pendingPromise as never);

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/auth/login']}>
          <Routes>
            <Route path="/auth/login" element={<SignInPage />} />
            <Route path="/dashboard" element={<div>Dashboard</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    fireEvent.change(screen.getByLabelText(/Admin Email Address/i), {
      target: { value: 'sevanest@admin.in' },
    });
    fireEvent.change(screen.getByLabelText(/Password \*/i), {
      target: { value: 'password123' },
    });

    const submitBtn = screen.getByRole('button', { name: /^Sign In$/i });
    await act(async () => {
      fireEvent.click(submitBtn);
    });

    // Verify while authenticating, text changes to "Signing In..." and shows rotating spinner
    expect(await screen.findByText('Signing In...')).toBeInTheDocument();
    const spinner = submitBtn.querySelector('svg.animate-spin');
    expect(spinner).toBeInTheDocument();
    expect(submitBtn).toBeDisabled();

    // Clean up promise
    await act(async () => {
      resolveLogin!({
        user: { id: 'adm-001', email: 'sevanest@admin.in', role: 'SUPER_ADMIN', name: 'Super Admin', permissions: ['*'] },
        accessToken: 'mock-access',
        refreshToken: 'mock-refresh',
      });
    });
  });

  it('allows all 4 admin roles to authenticate successfully via the "Sign In" button', async () => {
    const roles = [
      { id: 'super-admin', email: 'sevanest@admin.in', role: 'SUPER_ADMIN' },
      { id: 'ops-admin', email: 'operations.manager@sevanest.example.com', role: 'OPERATIONS_ADMIN' },
      { id: 'verification-exec', email: 'verification.executive@sevanest.example.com', role: 'VERIFICATION_EXECUTIVE' },
      { id: 'support-exec', email: 'support.executive@sevanest.example.com', role: 'SUPPORT_EXECUTIVE' },
    ];

    for (const item of roles) {
      vi.spyOn(authRepository, 'login').mockResolvedValueOnce({
        user: { id: `id-${item.role}`, email: item.email, role: item.role as never, name: item.role, permissions: ['*'] },
        accessToken: `token-${item.role}`,
        refreshToken: `refresh-${item.role}`,
      });

      const { unmount } = render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/auth/login']}>
            <Routes>
              <Route path="/auth/login" element={<SignInPage />} />
              <Route path="*" element={<div>Post Login Landing</div>} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      );

      fireEvent.change(screen.getByLabelText(/Admin Email Address/i), {
        target: { value: item.email },
      });
      fireEvent.change(screen.getByLabelText(/Password \*/i), {
        target: { value: 'password123' },
      });

      const submitBtn = screen.getByRole('button', { name: /^Sign In$/i });
      expect(submitBtn).toBeInTheDocument();
      expect(submitBtn).not.toBeDisabled();

      await act(async () => {
        fireEvent.click(submitBtn);
      });

      expect(authRepository.login).toHaveBeenCalledWith(
        expect.objectContaining({ email: item.email, password: 'password123' })
      );

      unmount();
    }
  });
});
