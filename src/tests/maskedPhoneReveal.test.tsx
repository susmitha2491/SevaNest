import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MaskedPhoneText } from '../shared/components/MaskedPhoneText';
import { useAuthStore } from '../core/auth/authStore';
import { setCustomerPhone, extractSearchMobileDigits, extractCanonicalMobileDigits } from '../core/utils/phoneDirectory';

describe('MaskedPhoneText Global Unmasked Mobile Number Display & Policy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();

    // Default authenticated admin with view permissions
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

  describe('Global Policy: Complete Unmasked Mobile Numbers Without Eye Toggles', () => {
    it('renders unmasked phone directly without any eye icon or toggle button', () => {
      render(
        <MaskedPhoneText
          maskedPhone="+91******6655"
          unmaskedPhone="+91 98765 46655"
          allowReveal={true}
          testId="phone-test-1"
        />
      );

      // Directly displays unmasked phone
      expect(screen.getByText('+91 98765 46655')).toBeInTheDocument();
      // Zero eye or toggle buttons
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(screen.queryByTestId('phone-test-1-toggle')).not.toBeInTheDocument();
    });

    it('renders unmasked phone when passed via phone prop', () => {
      render(
        <MaskedPhoneText
          phone="+91 98765 46655"
          testId="phone-test-2"
        />
      );

      expect(screen.getByText('+91 98765 46655')).toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('renders multiple phone numbers unmasked simultaneously across the DOM', () => {
      render(
        <div>
          <MaskedPhoneText
            maskedPhone="+91******1111"
            unmaskedPhone="+91 98765 01111"
            testId="phone-inst-1"
          />
          <MaskedPhoneText
            maskedPhone="+91******2222"
            unmaskedPhone="+91 98765 02222"
            testId="phone-inst-2"
          />
        </div>
      );

      expect(screen.getByText('+91 98765 01111')).toBeInTheDocument();
      expect(screen.getByText('+91 98765 02222')).toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('resolves unmasked number from phone directory using entityId automatically', () => {
      setCustomerPhone('cust-999', '+91 99988 77766');

      render(
        <MaskedPhoneText
          maskedPhone="+91******7766"
          entityId="cust-999"
          entityType="customer"
          testId="phone-dir-test"
        />
      );

      // Unmasked number from directory is displayed immediately without clicking any toggle
      expect(screen.getByText('+91 99988 77766')).toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });
  });

  describe('Zero Eye-Mask / Show-Hide Controls Across All Modes', () => {
    it('NEVER renders reveal button regardless of allowReveal setting', () => {
      render(
        <div>
          <MaskedPhoneText
            unmaskedPhone="+91 98765 48888"
            entityId="cust-123"
            entityType="customer"
            allowReveal={false}
            testId="booking-phone"
          />
          <MaskedPhoneText
            unmaskedPhone="+91 98765 49999"
            allowReveal={true}
            testId="customer-phone"
          />
        </div>
      );

      expect(screen.getByText('+91 98765 48888')).toBeInTheDocument();
      expect(screen.getByText('+91 98765 49999')).toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('displays unmasked phone directly even if initialRevealed was omitted', () => {
      render(
        <MaskedPhoneText
          phone="+91 98765 43210"
          unmaskedPhone="+91 98765 43210"
          testId="disallowed-initial-reveal"
        />
      );

      expect(screen.getByText('+91 98765 43210')).toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });
  });

  describe('Security, Storage & Fallbacks', () => {
    it('does NOT write anything to localStorage or sessionStorage', () => {
      render(
        <MaskedPhoneText
          unmaskedPhone="+91 98765 46655"
          testId="storage-leak-check"
        />
      );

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

      // Partial queries return digits from extractSearchMobileDigits
      expect(extractSearchMobileDigits('98765')).toBe('98765');
      // but canonical 10-digit helper returns null for partial inputs
      expect(extractCanonicalMobileDigits('98765')).toBeNull();
    });
  });
});
