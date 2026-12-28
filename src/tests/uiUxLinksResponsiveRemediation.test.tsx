/* global HTMLDivElement */
import React, { useRef, useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError, AxiosHeaders } from 'axios';
import { CustomSelect } from '../components/common/CustomSelect';
import { ConfirmDialog } from '../components/modals/ConfirmDialog';
import { DialogA11yTrap } from '../components/modals/DialogA11yTrap';
import { useDialogA11y } from '../shared/hooks/useDialogA11y';
import { MaskedPhoneText } from '../shared/components/MaskedPhoneText';
import { BarChart } from '../features/dashboard/presentation/analytics/charts/BarChart';
import { mapHttpErrorToDomainError } from '../core/errors/errorMapper';
import { AppShell } from '../app/layouts/AppShell';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { MyAccountPage } from '../features/auth/presentation/MyAccountPage';
import { authRepository } from '../features/auth/data/authRepository';

function renderWithProviders(ui: React.ReactElement, initialRoute = '/dashboard') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>
        {ui}
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('UI/UX, Links & Navigation, and Responsive Design Remediation', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.setState({
      isAuthenticated: true,
      accessToken: 'test-token',
      refreshToken: 'test-refresh',
      user: {
        id: 'admin-1',
        name: 'Test Super Admin',
        email: 'admin@example.com',
        role: 'SUPER_ADMIN',
        permissions: Object.values(PERMISSIONS),
      },
    });
  });

  describe('DEF-016 / RSP DEF-001: CustomSelect accessible name', () => {
    it('exposes ariaLabel on the visible combobox button and hides the duplicate native select from the accessibility tree', () => {
      const onChange = vi.fn();
      render(
        <CustomSelect
          ariaLabel="Filter by booking status"
          data-testid="booking-status-select"
          value="ALL"
          onChange={onChange}
          options={[
            { value: 'ALL', label: 'All Bookings' },
            { value: 'ACTIVE', label: 'Active' },
          ]}
        />
      );

      const combobox = screen.getByRole('combobox', { name: 'Filter by booking status' });
      expect(combobox.tagName).toBe('BUTTON');
      expect(combobox).toHaveAttribute('aria-label', 'Filter by booking status');

      const hiddenSelect = screen.getByTestId('booking-status-select');
      expect(hiddenSelect.tagName).toBe('SELECT');
      expect(hiddenSelect).toHaveAttribute('aria-hidden', 'true');
    });

    it('falls back to associated label[for] text when ariaLabel is omitted', async () => {
      render(
        <div>
          <label htmlFor="role-filter">Staff Role *</label>
          <CustomSelect
            id="role-filter"
            value="ALL"
            onChange={() => {}}
            options={[{ value: 'ALL', label: 'All Roles' }]}
          />
        </div>
      );

      await waitFor(() => {
        expect(screen.getByRole('combobox', { name: 'Staff Role' })).toBeInTheDocument();
      });
    });

    it('falls back to visible placeholder/option text when neither ariaLabel nor label[for] is provided', () => {
      render(
        <CustomSelect
          value="ALL"
          onChange={() => {}}
          options={[{ value: 'ALL', label: 'All Items' }]}
        />
      );

      expect(screen.getByRole('combobox', { name: 'All Items' })).toBeInTheDocument();
    });
  });

  describe('DEF-014 / DEF-015 / RSP DEF-013: Shared dialog Escape, focus trap, nested stack, and restore', () => {
    it('closes ConfirmDialog on Escape when idle, blocks Escape when busy, and restores focus to trigger', async () => {
      const TestHost = () => {
        const [open, setOpen] = useState(false);
        const [busy, setBusy] = useState(false);
        return (
          <div>
            <button type="button" onClick={() => setOpen(true)}>
              Open Confirm
            </button>
            <button type="button" onClick={() => setBusy((b) => !b)}>
              Toggle Busy
            </button>
            <ConfirmDialog
              isOpen={open}
              title="Delete Record"
              description="Confirm action"
              isLoading={busy}
              onConfirm={() => setOpen(false)}
              onCancel={() => setOpen(false)}
            />
          </div>
        );
      };

      render(<TestHost />);
      const trigger = screen.getByRole('button', { name: 'Open Confirm' });
      trigger.focus();
      fireEvent.click(trigger);

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      fireEvent.keyDown(document, { key: 'Escape' });
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      });
      expect(document.activeElement).toBe(trigger);

      // Reopen and mark busy: Escape must not dismiss
      fireEvent.click(screen.getByRole('button', { name: 'Toggle Busy' }));
      fireEvent.click(trigger);
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('closes only the topmost nested dialog on Escape and traps Tab inside it', async () => {
      const onCloseOuter = vi.fn();
      const onCloseInner = vi.fn();

      const NestedDemo = () => {
        const outerRef = useRef<HTMLDivElement>(null);
        const [showInner, setShowInner] = useState(true);
        useDialogA11y(outerRef, { isOpen: true, onClose: onCloseOuter });
        return (
          <div ref={outerRef} role="dialog" aria-label="Outer dialog">
            <button type="button">Outer Action</button>
            {showInner && (
              <DialogA11yTrap
                role="dialog"
                aria-label="Inner dialog"
                onClose={() => {
                  onCloseInner();
                  setShowInner(false);
                }}
              >
                <button type="button">Inner First</button>
                <button type="button">Inner Last</button>
              </DialogA11yTrap>
            )}
          </div>
        );
      };

      render(<NestedDemo />);
      const innerFirst = screen.getByRole('button', { name: 'Inner First' });
      const innerLast = screen.getByRole('button', { name: 'Inner Last' });

      // Shift+Tab from first wraps to last
      innerFirst.focus();
      fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
      expect(document.activeElement).toBe(innerLast);

      // Tab from last wraps to first
      fireEvent.keyDown(document, { key: 'Tab' });
      expect(document.activeElement).toBe(innerFirst);

      // First Escape closes only inner
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onCloseInner).toHaveBeenCalledTimes(1);
      expect(onCloseOuter).not.toHaveBeenCalled();

      // Second Escape closes outer
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(onCloseOuter).toHaveBeenCalledTimes(1);
    });
  });

  describe('DEF-006: AppShell skip to main content link', () => {
    it('renders a skip link targeting #main-content and focuses main on activation', () => {
      renderWithProviders(
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/dashboard" element={<h1>Dashboard Page</h1>} />
          </Route>
        </Routes>,
        '/dashboard'
      );

      const skipLink = screen.getByTestId('skip-to-main-link');
      const main = screen.getByTestId('app-main-viewport');
      expect(skipLink).toHaveAttribute('href', '#main-content');
      expect(main).toHaveAttribute('id', 'main-content');
      expect(main).toHaveAttribute('tabindex', '-1');

      fireEvent.click(skipLink);
      expect(document.activeElement).toBe(main);
    });
  });

  describe('DEF-022: BarChart scrollable container keyboard accessibility', () => {
    it('makes the horizontal scroll wrapper focusable with region role and label when scrollable', () => {
      const data = Array.from({ length: 12 }, (_, idx) => ({
        label: `Category ${idx + 1}`,
        value: idx + 1,
      }));
      render(<BarChart data={data} ariaLabel="Bookings by category" />);

      const container = screen.getByTestId('bar-chart-scroll-container');
      expect(container).toHaveAttribute('tabindex', '0');
      expect(container).toHaveAttribute('role', 'region');
      expect(container).toHaveAttribute('aria-label', 'Bookings by category (scrollable)');
    });
  });

  describe('DEF-023 / RSP DEF-004: MaskedPhoneText minimum 24x24 target size', () => {
    it('sets minWidth and minHeight of 24px on the mobile reveal toggle button', () => {
      render(
        <MaskedPhoneText
          phone="******3210"
          unmaskedPhone="9876543210"
          testId="test-phone"
        />
      );

      const toggle = screen.getByTestId('test-phone-toggle');
      expect(toggle.style.minWidth).toBe('24px');
      expect(toggle.style.minHeight).toBe('24px');
    });
  });

  describe('RSP DEF-010 & ACC-M12: MyAccountPage password toggles and error alerts', () => {
    it('uses >= 24x24 password toggle buttons and announces password validation errors with role="alert"', async () => {
      vi.spyOn(authRepository as Required<typeof authRepository>, 'getAdminProfile').mockResolvedValue({
        id: 'admin-1',
        name: 'Test Super Admin',
        email: 'admin@example.com',
        role: 'SUPER_ADMIN',
        permissions: Object.values(PERMISSIONS),
      });

      renderWithProviders(<MyAccountPage />, '/account');

      const toggleCurrent = await screen.findByTestId('toggle-current-password-visibility');
      const toggleNew = screen.getByTestId('toggle-new-password-visibility');
      const toggleConfirm = screen.getByTestId('toggle-confirm-password-visibility');

      for (const btn of [toggleCurrent, toggleNew, toggleConfirm]) {
        expect(btn.style.minWidth).toBe('24px');
        expect(btn.style.minHeight).toBe('24px');
      }

      fireEvent.click(screen.getByTestId('change-password-button'));
      const alerts = await screen.findAllByRole('alert');
      expect(alerts.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('DEF-002: Vendor-neutral error messages', () => {
    it('does not leak Cloudflare or Render vendor names in mapped error messages', () => {
      const cfErr = new AxiosError('Too Many Requests', 'ERR_BAD_REQUEST', undefined, undefined, {
        status: 429,
        statusText: 'Too Many Requests',
        headers: new AxiosHeaders({ 'cf-ray': '123456-BOM' }),
        config: { headers: new AxiosHeaders(), url: '/admin/customers' },
        data: '<!DOCTYPE html><html><title>Just a moment...</title>challenges.cloudflare.com</html>',
      });
      const mappedCf = mapHttpErrorToDomainError(cfErr);
      expect(mappedCf.message).not.toMatch(/cloudflare/i);
      expect(mappedCf.errorCode).toBe('CLOUDFLARE_CHALLENGE');

      const wakeErr = new AxiosError('Service Unavailable', 'ERR_BAD_RESPONSE', undefined, undefined, {
        status: 503,
        statusText: 'Service Unavailable',
        headers: new AxiosHeaders({ 'x-render-routing': 'hibernate-wake-error', 'rndr-id': 'abc-123' }),
        config: { headers: new AxiosHeaders(), url: '/auth/login' },
        data: '',
      });
      const mappedWake = mapHttpErrorToDomainError(wakeErr);
      expect(mappedWake.message).not.toMatch(/render/i);
      expect(mappedWake.errorCode).toBe('BACKEND_WAKING_UP');
    });
  });
});
