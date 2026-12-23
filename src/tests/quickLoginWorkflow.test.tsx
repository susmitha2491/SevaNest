import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { routes } from '../app/router/routes';
import { useAuthStore } from '../core/auth/authStore';
import * as envConfig from '../core/config/env';
import { QUICK_LOGIN_ROLES } from '../features/auth/presentation/quickLoginRoles';

function renderAuthFlow(initialEntry = '/auth/login') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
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
  };
}

describe('Quick Login Security Hardening & Staff Sign-In Workflows (DEF-001)', () => {
  beforeEach(() => {
    useAuthStore.getState().clearSession();
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('1. disables Quick Login by default when VITE_ENABLE_QUICK_LOGIN is unset', () => {
    expect(envConfig.env.VITE_ENABLE_QUICK_LOGIN).toBe(false);
    expect(envConfig.isQuickLoginEnabled()).toBe(false);
  });

  it('2. hides Quick Login panel and staff emails by default on /auth/login', async () => {
    renderAuthFlow('/auth/login');

    expect(await screen.findByText('Staff Sign In', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.queryByText('Quick Login — Select Your Role')).not.toBeInTheDocument();
    expect(screen.queryByText('4 Roles')).not.toBeInTheDocument();
    expect(screen.queryByTestId(/quick-login-card-/i)).not.toBeInTheDocument();
    expect(screen.queryByText('sevanest@admin.in')).not.toBeInTheDocument();
    expect(screen.queryByText('operations.manager@sevanest.example.com')).not.toBeInTheDocument();
    expect(screen.queryByText('verification.executive@sevanest.example.com')).not.toBeInTheDocument();
    expect(screen.queryByText('support.executive@sevanest.example.com')).not.toBeInTheDocument();
  });

  it('3. contains zero hardcoded passwords or emails in QUICK_LOGIN_ROLES', () => {
    expect(QUICK_LOGIN_ROLES).toHaveLength(4);
    for (const role of QUICK_LOGIN_ROLES) {
      expect('password' in role).toBe(false);
      expect('email' in role).toBe(false);
      expect(JSON.stringify(role)).not.toMatch(/@/);
    }
  });

  it('4. when explicitly enabled in non-prod test mode, renders role badges without emails or credential auto-fill', async () => {
    vi.spyOn(envConfig, 'isQuickLoginEnabled').mockReturnValue(true);
    const user = userEvent.setup();
    renderAuthFlow('/auth/login');

    expect(await screen.findByText('Quick Login — Select Your Role', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.getByText('4 Roles')).toBeInTheDocument();
    expect(screen.getAllByTestId(/quick-login-card-/i)).toHaveLength(4);
    expect(screen.queryByText(/@/)).not.toBeInTheDocument();

    const emailInput = screen.getByPlaceholderText('name@sevanest.internal');
    const passwordInput = screen.getByPlaceholderText('Enter password');

    await user.click(screen.getByTestId('quick-login-card-super-admin'));
    expect(emailInput).toHaveValue('');
    expect(passwordInput).toHaveValue('');
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it('5. authenticates Super Admin via standard form submission using test mock password', async () => {
    const user = userEvent.setup();
    const { router } = renderAuthFlow('/auth/login');

    await user.type(await screen.findByPlaceholderText('name@sevanest.internal'), 'sevanest@admin.in');
    await user.type(screen.getByPlaceholderText('Enter password'), 'password123');
    await user.click(screen.getByRole('button', { name: /^Sign In$/i }));

    await waitFor(() => {
      expect(useAuthStore.getState().isAuthenticated).toBe(true);
      expect(useAuthStore.getState().user?.role).toBe('SUPER_ADMIN');
      expect(router.state.location.pathname).toBe('/dashboard');
    });
  });

  it('6. authenticates Operations Admin via standard form submission', async () => {
    const user = userEvent.setup();
    const { router } = renderAuthFlow('/auth/login');

    await user.type(await screen.findByPlaceholderText('name@sevanest.internal'), 'operations.manager@sevanest.example.com');
    await user.type(screen.getByPlaceholderText('Enter password'), 'password123');
    await user.click(screen.getByRole('button', { name: /^Sign In$/i }));

    await waitFor(() => {
      expect(useAuthStore.getState().isAuthenticated).toBe(true);
      expect(useAuthStore.getState().user?.role).toBe('OPERATIONS_ADMIN');
      expect(router.state.location.pathname).toBe('/dashboard');
    });
  });

  it('7. authenticates Verification Executive via standard form submission', async () => {
    const user = userEvent.setup();
    const { router } = renderAuthFlow('/auth/login');

    await user.type(await screen.findByPlaceholderText('name@sevanest.internal'), 'verification.executive@sevanest.example.com');
    await user.type(screen.getByPlaceholderText('Enter password'), 'password123');
    await user.click(screen.getByRole('button', { name: /^Sign In$/i }));

    await waitFor(() => {
      expect(useAuthStore.getState().isAuthenticated).toBe(true);
      expect(useAuthStore.getState().user?.role).toBe('VERIFICATION_EXECUTIVE');
      expect(router.state.location.pathname).toBe('/dashboard');
    });
  });

  it('8. authenticates Support Executive via standard form submission', async () => {
    const user = userEvent.setup();
    const { router } = renderAuthFlow('/auth/login');

    await user.type(await screen.findByPlaceholderText('name@sevanest.internal'), 'support.executive@sevanest.example.com');
    await user.type(screen.getByPlaceholderText('Enter password'), 'password123');
    await user.click(screen.getByRole('button', { name: /^Sign In$/i }));

    await waitFor(() => {
      expect(useAuthStore.getState().isAuthenticated).toBe(true);
      expect(useAuthStore.getState().user?.role).toBe('SUPPORT_EXECUTIVE');
      expect(router.state.location.pathname).toBe('/dashboard');
    });
  });

  it('9. rejects invalid credentials without bypassing authentication', async () => {
    const user = userEvent.setup();
    renderAuthFlow('/auth/login');

    await user.type(await screen.findByPlaceholderText('name@sevanest.internal'), 'operations.manager@sevanest.example.com');
    await user.type(screen.getByPlaceholderText('Enter password'), 'wrongpassword123');
    await user.click(screen.getByRole('button', { name: /^Sign In$/i }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it('10. preserves login layout hierarchy: logo, subtitle, heading, form, footer (no Quick Login by default)', async () => {
    renderAuthFlow('/auth/login');

    const logo = await screen.findByAltText('SevaNest logo');
    const subtitle = screen.getByText('Operations & Administration Portal');
    const heading = screen.getByText('Staff Sign In');
    const signInBtn = screen.getByRole('button', { name: /^Sign In$/i });
    const footer = screen.getByText(/Verified Help\. Trusted Homes\. • SevaNest Admin/i);

    expect(Boolean(logo.compareDocumentPosition(subtitle) & window.Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(subtitle.compareDocumentPosition(heading) & window.Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(heading.compareDocumentPosition(signInBtn) & window.Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(signInBtn.compareDocumentPosition(footer) & window.Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(screen.queryByText('Quick Login — Select Your Role')).not.toBeInTheDocument();
  });
});
