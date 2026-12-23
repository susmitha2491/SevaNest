import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MaskedPhoneText } from '../shared/components/MaskedPhoneText';
import { useAuthStore } from '../core/auth/authStore';
import {
  maskPhoneNumber,
  extractSearchMobileDigits,
  extractCanonicalMobileDigits,
} from '../core/utils/phoneDirectory';
import * as phoneDirectory from '../core/utils/phoneDirectory';

describe('DEF-001: Mobile Number Masking & Accessible Eye Toggle (FR-SEC-006)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();

    useAuthStore.setState({
      user: {
        id: 'admin-1',
        name: 'Super Admin',
        email: 'admin@sevanest.internal',
        role: 'SUPER_ADMIN',
        status: 'ACTIVE',
        permissions: ['*'],
      },
      isAuthenticated: true,
      accessToken: 'token-xyz',
    });
  });

  describe('maskPhoneNumber helper', () => {
    it('masks standard 10-digit, +91, formatted, and 0-prefixed Indian numbers', () => {
      expect(maskPhoneNumber('9876543210')).toBe('+91 ******3210');
      expect(maskPhoneNumber('+919876543210')).toBe('+91 ******3210');
      expect(maskPhoneNumber('+91 98765 43210')).toBe('+91 ******3210');
      expect(maskPhoneNumber('09876543210')).toBe('+91 ******3210');
    });

    it('preserves already masked values and masks short/edge values safely', () => {
      expect(maskPhoneNumber('+91******6655')).toBe('+91******6655');
      expect(maskPhoneNumber('')).toBe('');
      expect(maskPhoneNumber('   ')).toBe('');
      expect(maskPhoneNumber('123')).toBe('****');
      expect(maskPhoneNumber('123456')).toBe('****3456');
    });
  });

  describe('MaskedPhoneText default masked display & eye toggle', () => {
    it('renders mobile number masked by default with accessible "Show mobile number" button', () => {
      const { container } = render(
        <MaskedPhoneText
          maskedPhone="+91******6655"
          unmaskedPhone="+91 98765 46655"
          allowReveal={true}
          testId="phone-test-1"
        />
      );

      expect(screen.getByText('+91 ******6655')).toBeInTheDocument();
      expect(screen.queryByText('+91 98765 46655')).not.toBeInTheDocument();
      expect(container.innerHTML).not.toContain('98765');

      const toggleBtn = screen.getByRole('button', { name: 'Show mobile number' });
      expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');
      expect(toggleBtn).toHaveAttribute('title', 'Show mobile number');
    });

    it('reveals full formatted number on click and hides it again on second click', async () => {
      const user = userEvent.setup();
      render(
        <MaskedPhoneText
          phone="+91 98765 46655"
          testId="phone-test-2"
        />
      );

      expect(screen.getByText('+91 ******6655')).toBeInTheDocument();
      expect(screen.queryByText('+91 98765 46655')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Show mobile number' }));

      expect(screen.getByText('+91 98765 46655')).toBeInTheDocument();
      const hideBtn = screen.getByRole('button', { name: 'Hide mobile number' });
      expect(hideBtn).toHaveAttribute('aria-pressed', 'true');

      await user.click(hideBtn);

      expect(screen.getByText('+91 ******6655')).toBeInTheDocument();
      expect(screen.queryByText('+91 98765 46655')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Show mobile number' })).toHaveAttribute('aria-pressed', 'false');
    });

    it('maintains independent reveal state across multiple rows', async () => {
      const user = userEvent.setup();
      render(
        <div>
          <MaskedPhoneText
            phone="+91 98765 01111"
            testId="phone-inst-1"
          />
          <MaskedPhoneText
            phone="+91 98765 02222"
            testId="phone-inst-2"
          />
        </div>
      );

      expect(screen.getByText('+91 ******1111')).toBeInTheDocument();
      expect(screen.getByText('+91 ******2222')).toBeInTheDocument();

      await user.click(screen.getByTestId('phone-inst-1-toggle'));

      expect(screen.getByText('+91 98765 01111')).toBeInTheDocument();
      expect(screen.getByText('+91 ******2222')).toBeInTheDocument();
      expect(screen.queryByText('+91 98765 02222')).not.toBeInTheDocument();
    });

    it('resets visibility back to masked when the record changes', async () => {
      const user = userEvent.setup();
      const { rerender } = render(
        <MaskedPhoneText
          entityId="cust-1"
          entityType="customer"
          phone="+91 98765 01111"
          testId="switch-phone"
        />
      );

      await user.click(screen.getByTestId('switch-phone-toggle'));
      expect(screen.getByText('+91 98765 01111')).toBeInTheDocument();

      rerender(
        <MaskedPhoneText
          entityId="cust-2"
          entityType="customer"
          phone="+91 98765 02222"
          testId="switch-phone"
        />
      );

      expect(screen.getByText('+91 ******2222')).toBeInTheDocument();
      expect(screen.queryByText('+91 98765 02222')).not.toBeInTheDocument();
      expect(screen.getByTestId('switch-phone-toggle')).toHaveAttribute('aria-label', 'Show mobile number');
    });

    it('stops click propagation so toggling inside a clickable row does not open detail view', async () => {
      const user = userEvent.setup();
      const onRowClick = vi.fn();

      render(
        <div role="button" tabIndex={0} onClick={onRowClick}>
          <MaskedPhoneText phone="+91 98765 43210" testId="row-phone" />
        </div>
      );

      await user.click(screen.getByTestId('row-phone-toggle'));
      expect(screen.getByText('+91 98765 43210')).toBeInTheDocument();
      expect(onRowClick).not.toHaveBeenCalled();
    });

    it('does not auto-fetch unmasked phone while masked and fetches lazily on reveal', async () => {
      const user = userEvent.setup();
      const fetchSpy = vi
        .spyOn(phoneDirectory, 'fetchCustomerUnmaskedPhone')
        .mockResolvedValueOnce('+91 99988 77766');

      render(
        <MaskedPhoneText
          maskedPhone="+91******7766"
          entityId="cust-lazy-999"
          entityType="customer"
          testId="phone-lazy-test"
        />
      );

      expect(screen.getByText('+91******7766')).toBeInTheDocument();
      expect(fetchSpy).not.toHaveBeenCalled();

      await user.click(screen.getByTestId('phone-lazy-test-toggle'));

      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledWith('cust-lazy-999');
        expect(screen.getByText('+91 99988 77766')).toBeInTheDocument();
      });
    });

    it('hides toggle button when allowReveal={false} or canReveal={false}', () => {
      render(
        <div>
          <MaskedPhoneText
            unmaskedPhone="+91 98765 48888"
            allowReveal={false}
            testId="no-allow-reveal"
          />
          <MaskedPhoneText
            unmaskedPhone="+91 98765 49999"
            canReveal={false}
            testId="no-can-reveal"
          />
        </div>
      );

      expect(screen.getByText('+91 ******8888')).toBeInTheDocument();
      expect(screen.getByText('+91 ******9999')).toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });
  });

  describe('Security, Storage & Fallbacks', () => {
    it('does NOT write anything to localStorage or sessionStorage', async () => {
      const user = userEvent.setup();
      render(
        <MaskedPhoneText
          unmaskedPhone="+91 98765 46655"
          testId="storage-leak-check"
        />
      );

      await user.click(screen.getByTestId('storage-leak-check-toggle'));
      expect(screen.getByText('+91 98765 46655')).toBeInTheDocument();
      expect(window.localStorage.length).toBe(0);
      expect(window.sessionStorage.length).toBe(0);
    });

    it('renders fallbackText when phone is missing', () => {
      render(
        <MaskedPhoneText
          fallbackText="Phone not provided"
          testId="empty-phone"
        />
      );

      expect(screen.getByText('Phone not provided')).toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });
  });

  describe('Search Mobile Digits Normalization', () => {
    it('normalizes 10-digit, +91, spaces, hyphens, and leading zero mobile formats', () => {
      expect(extractSearchMobileDigits('9876543210')).toBe('9876543210');
      expect(extractSearchMobileDigits('+919876543210')).toBe('9876543210');
      expect(extractSearchMobileDigits('+91 98765 43210')).toBe('9876543210');
      expect(extractSearchMobileDigits('+91-98765-43210')).toBe('9876543210');
      expect(extractSearchMobileDigits('98765-43210')).toBe('9876543210');
      expect(extractSearchMobileDigits('09876543210')).toBe('9876543210');
    });

    it('returns null for non-phone strings and distinguishes partial queries', () => {
      expect(extractSearchMobileDigits('Sunita Devi')).toBeNull();
      expect(extractSearchMobileDigits('C-1092')).toBeNull();
      expect(extractSearchMobileDigits('W-10482')).toBeNull();
      expect(extractSearchMobileDigits('')).toBeNull();
      expect(extractSearchMobileDigits(null)).toBeNull();

      expect(extractSearchMobileDigits('98765')).toBe('98765');
      expect(extractCanonicalMobileDigits('98765')).toBeNull();
    });
  });
});
