import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { SignInPage } from '../features/auth/presentation/SignInPage';
import { authRepository, RealAuthRepository } from '../features/auth/data/authRepository';
import { httpClient } from '../core/api/httpClient';
import { RateLimitExceededError } from '../core/errors/DomainError';
import { normalizeAuthError } from '../core/errors/authErrorNormalizer';
import { useAuthStore } from '../core/auth/authStore';
import { QUICK_LOGIN_ROLES } from '../features/auth/presentation/quickLoginRoles';
import * as envConfig from '../core/config/env';

const EMAIL = 'operations.manager@sevanest.example.com';
const PASSWORD = 'password123';
const ROLE_TEST_EMAILS: Record<string, string> = {
  'super-admin': 'sevanest@admin.in',
  'ops-admin': 'operations.manager@sevanest.example.com',
  'verification-exec': 'verification.executive@sevanest.example.com',
  'support-exec': 'support.executive@sevanest.example.com',
};

function renderSignIn() {
  return render(
    <MemoryRouter initialEntries={['/auth/login']}>
      <Routes>
        <Route path="/auth/login" element={<SignInPage />} />
        <Route path="*" element={<div data-testid="landed">Landed</div>} />
      </Routes>
    </MemoryRouter>
  );
}

function fillCredentials(email = EMAIL, password = PASSWORD) {
  fireEvent.change(screen.getByLabelText(/Admin Email Address/i), { target: { value: email } });
  fireEvent.change(screen.getByLabelText(/Password \*/i), { target: { value: password } });
}

function submitButton() {
  return screen.getByRole('button', { name: 'Sign In' });
}

function successResult(tag = 'ops') {
  return {
    user: {
      id: `adm-${tag}`,
      name: 'Operations Admin',
      email: EMAIL,
      role: 'OPERATIONS_ADMIN' as const,
      permissions: ['customer.view'],
    },
    accessToken: `token-${tag}`,
    refreshToken: `refresh-${tag}`,
  };
}

function makeAxios429() {
  return Object.assign(new Error('Request failed with status code 429'), {
    isAxiosError: true,
    config: {},
    response: {
      status: 429,
      headers: { 'retry-after': '900' },
      data: {
        code: 'ADMIN_LOGIN_LOCKED',
        message: 'Too many failed login attempts. Please try again later.',
        details: [{ field: 'retryAfterSeconds', messages: ['900'] }],
      },
    },
  });
}

describe('Login single-submission guarantee and 429 handling', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearSession(false);
    window.sessionStorage.clear();
    window.localStorage.clear();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 200, ok: true }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('Client single-submission', () => {
    it('issues exactly one login request for a single click', async () => {
      const loginSpy = vi.spyOn(authRepository, 'login').mockResolvedValueOnce(successResult());
      renderSignIn();
      fillCredentials();

      await act(async () => {
        fireEvent.click(submitButton());
      });

      expect(loginSpy).toHaveBeenCalledTimes(1);
      expect(loginSpy).toHaveBeenCalledWith(expect.objectContaining({ email: EMAIL, password: PASSWORD }));
    });

    it('does not duplicate requests on rapid repeated clicks', async () => {
      let resolveLogin!: (value: unknown) => void;
      const inFlight = new Promise((resolve) => {
        resolveLogin = resolve;
      });
      const loginSpy = vi.spyOn(authRepository, 'login').mockImplementation(() => inFlight as never);

      renderSignIn();
      fillCredentials();

      await act(async () => {
        const btn = submitButton();
        fireEvent.click(btn);
        fireEvent.click(btn);
        fireEvent.click(btn);
        fireEvent.click(btn);
      });

      expect(loginSpy).toHaveBeenCalledTimes(1);

      await act(async () => {
        resolveLogin(successResult());
      });
    });

    it('does not duplicate on Enter submission, including Enter plus click', async () => {
      let resolveLogin!: (value: unknown) => void;
      const inFlight = new Promise((resolve) => {
        resolveLogin = resolve;
      });
      const loginSpy = vi.spyOn(authRepository, 'login').mockImplementation(() => inFlight as never);

      renderSignIn();
      fillCredentials();

      const form = submitButton().closest('form');
      expect(form).not.toBeNull();

      await act(async () => {
        fireEvent.submit(form!);
        fireEvent.click(submitButton());
      });

      expect(loginSpy).toHaveBeenCalledTimes(1);

      await act(async () => {
        resolveLogin(successResult());
      });
    });

    it('Quick Login selection never auto-submits or populates credentials even when enabled in test mode', async () => {
      vi.spyOn(envConfig, 'isQuickLoginEnabled').mockReturnValue(true);
      const loginSpy = vi.spyOn(authRepository, 'login').mockResolvedValueOnce(successResult());
      renderSignIn();

      const card = screen.getByTestId('quick-login-card-ops-admin');
      await act(async () => {
        fireEvent.click(card);
        fireEvent.click(card);
      });

      expect(loginSpy).not.toHaveBeenCalled();

      fillCredentials();
      await act(async () => {
        fireEvent.click(submitButton());
      });

      expect(loginSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('429 handling (no automatic retries)', () => {
    it('shows a clear rate-limit message, respects Retry-After, preserves credentials, and never auto-retries', async () => {
      const rateLimit = new RateLimitExceededError(
        'Too many failed login attempts.',
        'req-429',
        'ADMIN_LOGIN_LOCKED',
        900
      );
      const loginSpy = vi.spyOn(authRepository, 'login').mockRejectedValueOnce(rateLimit);

      renderSignIn();
      fillCredentials();

      await act(async () => {
        fireEvent.click(submitButton());
      });

      expect(loginSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Too many login attempts.*Try again in 900s/i)).toBeInTheDocument();
      expect(screen.getByText('Wait 900s to Sign In')).toBeInTheDocument();
      expect(submitButton()).toBeDisabled();
      expect(screen.getByRole('button', { name: /Retry available in 900s/i })).toBeDisabled();

      // Correctly-entered password must not be cleared for a rate-limit (non-credential) error.
      expect((screen.getByLabelText(/Password \*/i) as HTMLInputElement).value).toBe(PASSWORD);

      // Give any stray timer/interceptor a chance to run; there must be no automatic second POST.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 80));
      });
      expect(loginSpy).toHaveBeenCalledTimes(1);
    });

    it('normalizes the backend ADMIN_LOGIN_LOCKED 429 using the server Retry-After', () => {
      const normalized = normalizeAuthError(new RateLimitExceededError(
        'Too many failed login attempts. Please try again later.',
        'req-429',
        'ADMIN_LOGIN_LOCKED',
        900
      ));

      expect(normalized.cooldownSeconds).toBe(900);
      expect(normalized.isRetryable).toBe(true);
      expect(normalized.isCredentialError).toBe(false);
      expect(normalized.userMessage).toMatch(/Try again in 900s/i);
    });

    it('RealAuthRepository does not auto-retry a 429 login POST and surfaces Retry-After', async () => {
      const repo = new RealAuthRepository();
      const postSpy = vi.spyOn(httpClient, 'post').mockRejectedValue(makeAxios429() as never);

      const error = await repo.login({ email: EMAIL, password: PASSWORD }).catch((err) => err);

      expect(error).toBeInstanceOf(RateLimitExceededError);
      expect((error as RateLimitExceededError).retryAfterSeconds).toBe(900);
      expect((error as RateLimitExceededError).errorCode).toBe('ADMIN_LOGIN_LOCKED');
      expect(postSpy).toHaveBeenCalledTimes(1);

      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(postSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('Repository single-flight', () => {
    it('coalesces concurrent identical login submissions into a single POST but does not cache settled results', async () => {
      const repo = new RealAuthRepository();
      let postCount = 0;

      vi.spyOn(httpClient, 'post').mockImplementation(async (url: string) => {
        if (url !== '/auth/admin/login') {
          throw new Error(`Unexpected POST ${url}`);
        }
        postCount += 1;
        await new Promise((resolve) => setTimeout(resolve, 30));
        return {
          data: {
            accessToken: 'jwt-login-1',
            refreshToken: 'rt-login-1',
            user: {
              id: 'adm-login-1',
              name: 'Operations Admin',
              email: EMAIL,
              role: 'OPERATIONS_ADMIN',
              permissions: ['customer.view'],
            },
          },
        } as never;
      });

      const [first, second] = await Promise.all([
        repo.login({ email: EMAIL, password: PASSWORD }),
        repo.login({ email: EMAIL, password: PASSWORD }),
      ]);

      expect(postCount).toBe(1);
      expect(first.accessToken).toBe('jwt-login-1');
      expect(second.accessToken).toBe('jwt-login-1');

      // A subsequent, non-overlapping login must issue a fresh request (no sticky cache).
      await repo.login({ email: EMAIL, password: PASSWORD });
      expect(postCount).toBe(2);
    });
  });

  describe('Successful login for every supported role', () => {
    it.each(QUICK_LOGIN_ROLES)('authenticates role: $name ($role)', async (roleConfig) => {
      const testEmail = ROLE_TEST_EMAILS[roleConfig.id];
      const loginSpy = vi.spyOn(authRepository, 'login').mockResolvedValueOnce({
        user: {
          id: `adm-${roleConfig.id}`,
          name: roleConfig.name,
          email: testEmail,
          role: roleConfig.role,
          permissions: roleConfig.role === 'SUPER_ADMIN' ? ['*'] : ['dashboard.view'],
        },
        accessToken: `token-${roleConfig.id}`,
        refreshToken: `refresh-${roleConfig.id}`,
      });

      renderSignIn();
      fillCredentials(testEmail, PASSWORD);

      await act(async () => {
        fireEvent.click(submitButton());
      });

      expect(loginSpy).toHaveBeenCalledTimes(1);
      expect(loginSpy).toHaveBeenCalledWith(
        expect.objectContaining({ email: testEmail, password: PASSWORD })
      );
      expect(screen.getByTestId('landed')).toBeInTheDocument();
    });
  });
});
