import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ConfigurationMastersPage } from '../features/configuration/presentation/ConfigurationMastersPage';
import { RealAdminUserRepository, MockAdminUserRepository } from '../features/adminUsers/data/adminUserRepository';
import { RealConfigurationRepository } from '../features/configuration/data/configurationRepository';
import { httpClient } from '../core/api/httpClient';
import { useAuthStore } from '../core/auth/authStore';
import { ValidationError } from '../core/errors/DomainError';

function renderConfig(initialRoute = '/configuration?tab=fees') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>
        <ConfigurationMastersPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Data Validation Report Remediation — Frontend Controls', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().setSession(
      {
        id: 'super-dv-1',
        name: 'Super Admin',
        email: 'super.dv@sevanest.example.com',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
      'token-dv-super'
    );
  });

  describe('DEF-021: Provision Administrator password policy aligned to backend (min 12, max 256)', () => {
    it('rejects blank, 7/8/11-char, and 257-char passwords and >254-char emails in RealAdminUserRepository', async () => {
      const repo = new RealAdminUserRepository();
      const postSpy = vi.spyOn(httpClient, 'post').mockResolvedValue({
        data: {
          id: 'adm-new-1',
          email: 'valid.staff@sevanest.example.com',
          type: 'ADMIN',
          status: 'ACTIVE',
          roles: ['SUPPORT_EXECUTIVE'],
          createdAt: '2026-12-24T00:00:00.000Z',
        },
      });

      const tooLongEmail = `${'a'.repeat(240)}@sevanest.example.com`;
      await expect(
        repo.createAdminUser({ email: tooLongEmail, password: 'ValidPassword1!', roleCode: 'SUPPORT_EXECUTIVE' })
      ).rejects.toThrow(ValidationError);

      for (const badPassword of ['', '            ', 'Ab1@xyz', 'Qa1@abcd', '12345678901', 'A'.repeat(257)]) {
        await expect(
          repo.createAdminUser({
            email: 'valid.staff@sevanest.example.com',
            password: badPassword,
            roleCode: 'SUPPORT_EXECUTIVE',
          })
        ).rejects.toThrow(ValidationError);
      }

      expect(postSpy).not.toHaveBeenCalled();

      // Exactly 12 chars is accepted
      await repo.createAdminUser({
        email: 'valid.staff@sevanest.example.com',
        password: 'ValidPass12!',
        roleCode: 'SUPPORT_EXECUTIVE',
      });
      expect(postSpy).toHaveBeenCalledTimes(1);
    });

    it('enforces min 12 password length in MockAdminUserRepository as well', async () => {
      const mockRepo = new MockAdminUserRepository();
      await expect(
        mockRepo.createAdminUser({
          email: 'new.mock@sevanest.example.com',
          password: 'Qa1@abcd',
          roleCode: 'SUPPORT_EXECUTIVE',
        })
      ).rejects.toThrow(/at least 12 characters/i);
    });

    it('displays min 12 characters requirement and bounds in Provision Administrator modal', async () => {
      const user = userEvent.setup();
      renderConfig('/configuration?tab=adminUsers');

      const provisionBtn = await screen.findByRole('button', { name: /Provision Administrator/i });
      await user.click(provisionBtn);

      expect(await screen.findByText(/Temporary Password \(min 12 characters\)/i)).toBeInTheDocument();
      expect(screen.queryByText(/min 8 characters/i)).not.toBeInTheDocument();
    });
  });

  describe('DEF-023: Pricing Plans rejects negative fee amounts explicitly instead of silently clamping to 0', () => {
    it('shows inline alert for -5, preserves input value, disables publish & diff preview, and resets cleanly', async () => {
      const user = userEvent.setup();
      renderConfig('/configuration?tab=fees');

      const feeInput = (await screen.findAllByRole('spinbutton'))[0];
      fireEvent.change(feeInput, { target: { value: '-5' } });

      expect(feeInput).toHaveValue(-5);
      expect(feeInput).toHaveAttribute('aria-invalid', 'true');
      expect(await screen.findByRole('alert')).toHaveTextContent('Fee amount cannot be negative.');

      expect(screen.getByRole('button', { name: /Publish Fee Schedule/i })).toBeDisabled();
      expect(screen.getByRole('button', { name: /View Diff Preview/i })).toBeDisabled();

      const resetBtn = screen.getByRole('button', { name: /Reset .* to live value/i });
      await user.click(resetBtn);

      await waitFor(() => {
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      });
      expect(feeInput).toHaveAttribute('aria-invalid', 'false');
    });
  });

  describe('DEF-013 / DEF-014 / DEF-015 / TC-AREA-073/074: Service Area input validation', () => {
    it('rejects HTML tags and max-length > 100 in area name, and rejects invalid pending PIN on save', async () => {
      const user = userEvent.setup();
      renderConfig('/configuration?tab=areas');

      const addBtn = await screen.findByRole('button', { name: /Add Operational Area|Add Area/i });
      await user.click(addBtn);

      const clusterInput = await screen.findByLabelText(/Cluster \/ Locality Name/i);
      expect(clusterInput).toHaveAttribute('maxLength', '100');
      const cityInput = screen.getByLabelText(/City Name/i);
      expect(cityInput).toHaveAttribute('maxLength', '100');

      // HTML markup rejected
      await user.type(clusterInput, '<script>alert(1)</script>');
      await user.type(cityInput, 'Hyderabad');
      await user.click(screen.getByRole('button', { name: /^Save Area$/i }));
      expect(await screen.findByText(/cannot contain HTML or script tags/i)).toBeInTheDocument();

      // Valid punctuation name + invalid 5-digit pending PIN surfaces inline error instead of ignoring
      await user.clear(clusterInput);
      await user.type(clusterInput, "O'Neil & Co. (Zone-1)");
      const pinInput = screen.getByLabelText(/Covered Pin Codes/i);
      await user.type(pinInput, '12345');
      await user.click(screen.getByRole('button', { name: /^Save Area$/i }));
      expect((await screen.findAllByText(/exactly 6 digits/i)).length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('Notification Templates & Service Categories bounds + X-Audit-Reason header', () => {
    it('enforces backend maxLength bounds on Notification Template create modal', async () => {
      const user = userEvent.setup();
      renderConfig('/configuration?tab=templates');

      const addBtn = await screen.findByRole('button', { name: /Add Notification Template/i });
      await user.click(addBtn);

      expect(await screen.findByLabelText(/Notification Title/i)).toHaveAttribute('maxLength', '120');
      expect(screen.getByLabelText(/Message Body/i)).toHaveAttribute('maxLength', '1000');

      // Switch to SMS to verify DLT ID bound
      const channelSelect = screen.getByLabelText(/Channel/i);
      await user.selectOptions(channelSelect, 'SMS');
      expect(await screen.findByLabelText(/DLT Template ID/i)).toHaveAttribute('maxLength', '64');
    });

    it('sends X-Audit-Reason header on area PATCH and notification template PATCH (DEF-016 / DEF-019)', async () => {
      const repo = new RealConfigurationRepository();
      const patchSpy = vi.spyOn(httpClient, 'patch').mockResolvedValue({
        data: { id: 'area-1', name: 'Kondapur', city: 'Hyderabad', isEnabled: true },
        headers: {},
      });

      await repo.saveOperationalArea(
        {
          id: 'area-1',
          clusterName: 'Kondapur',
          cityName: 'Hyderabad',
          pincodes: ['500084'],
          status: 'ACTIVE',
          activeWorkersCount: 0,
          etag: '"v1"',
        },
        'Quarterly boundary review'
      );
      expect(patchSpy).toHaveBeenCalledWith(
        '/admin/service-areas/area-1',
        expect.anything(),
        expect.objectContaining({
          headers: expect.objectContaining({
            'X-Audit-Reason': 'Quarterly boundary review',
          }),
        })
      );

      patchSpy.mockClear();
      patchSpy.mockResolvedValue({
        data: { id: 'tpl-1', eventCode: 'BOOKING_CREATED', channel: 'IN_APP', title: 'Hi', body: 'Body', isActive: true },
        headers: {},
      });

      await repo.saveNotificationTemplate(
        {
          id: 'tpl-1',
          eventTrigger: 'BOOKING_CREATED',
          channel: 'IN_APP',
          titleTemplate: 'Hi',
          bodyTemplate: 'Updated body',
          allowedPlaceholders: [],
          status: 'ACTIVE',
          etag: '"v1"',
        },
        'Copy update approved'
      );
      expect(patchSpy).toHaveBeenCalledWith(
        '/admin/notification-templates/tpl-1',
        expect.anything(),
        expect.objectContaining({
          headers: expect.objectContaining({
            'X-Audit-Reason': 'Copy update approved',
          }),
        })
      );
    });
  });
});
