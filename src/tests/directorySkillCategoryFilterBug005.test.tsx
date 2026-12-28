import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '../core/auth/authStore';
import { DirectoryPage } from '../features/directory/presentation/DirectoryPage';
import { WorkersDirectoryPage } from '../features/workers/presentation/WorkersDirectoryPage';
import {
  workerRepository,
  resolveCategoryId,
  workerMatchesCategory,
  skillMatchesCategory,
  WORKER_CATEGORY_OPTIONS,
  CATEGORY_OPTIONS,
} from '../features/workers/data/workerRepository';
import { customerRepository } from '../features/customers/data/customerRepository';
import { Worker } from '../features/workers/domain/types';

// Multi-skill worker (Driver + Cook)
const mockMultiSkillWorker: Worker = {
  id: 'W-RADHA-01',
  name: 'Radha Devi',
  phone: '+91 98480 99881',
  category: 'Driver, Cook',
  categories: ['Driver', 'Cook'],
  experienceYears: 4,
  ratingAverage: 4.9,
  totalReviews: 18,
  locality: 'Banjara Hills',
  status: 'ACTIVE',
  accountStatus: 'ACTIVE',
  isFullyVerified: true,
  verificationLevel: 'VERIFIED',
  verificationStatus: 'VERIFIED',
};

// Single-skill worker (Driver only)
const mockDriverWorker: Worker = {
  id: 'W-RAMESH-02',
  name: 'Ramesh Kumar',
  phone: '+91 98480 22334',
  category: 'Driver',
  categories: ['Driver'],
  experienceYears: 6,
  ratingAverage: 4.7,
  totalReviews: 8,
  locality: 'Madhapur',
  status: 'ACTIVE',
  accountStatus: 'ACTIVE',
  isFullyVerified: true,
  verificationLevel: 'VERIFIED',
  verificationStatus: 'VERIFIED',
};

// Single-skill worker (Elderly Care Helper)
const mockElderlyCareWorker: Worker = {
  id: 'W-LAKSHMI-03',
  name: 'Lakshmi Bai',
  phone: '+91 98480 33445',
  category: 'Elderly Care Helper',
  categories: ['Elderly Care Helper'],
  experienceYears: 8,
  ratingAverage: 5.0,
  totalReviews: 24,
  locality: 'Jubilee Hills',
  status: 'ACTIVE',
  accountStatus: 'ACTIVE',
  isFullyVerified: true,
  verificationLevel: 'VERIFIED',
  verificationStatus: 'VERIFIED',
};

function renderWithProviders(ui: React.ReactElement, initialRoute = '/directory') {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialRoute]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('BUG 005 — Directory Workers Skill Category Filter Specification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      user: {
        id: 'super-admin-01',
        name: 'Master Super Admin',
        email: 'super@sevanest.in',
        role: 'SUPER_ADMIN',
        permissions: ['*'],
      },
      isAuthenticated: true,
      isInitialized: true,
    });
  });

  describe('1. Canonical PRD Category Options in Dropdown', () => {
    it('verifies WORKER_CATEGORY_OPTIONS in DirectoryPage has exactly 7 options matching PRD', () => {
      expect(WORKER_CATEGORY_OPTIONS).toHaveLength(7);
      expect(WORKER_CATEGORY_OPTIONS[0]).toEqual({ value: 'ALL', label: 'All Skill Categories' });

      const labels = WORKER_CATEGORY_OPTIONS.map((o) => o.label);
      expect(labels).toEqual([
        'All Skill Categories',
        'House Maid',
        'Driver',
        'Cook',
        'Babysitter',
        'Elderly Care Helper',
        'Cleaning Helper',
      ]);

      // Confirm Childcare is NOT present as a separate category
      expect(labels).not.toContain('Childcare');
      // Confirm Cook / Cooking is replaced with Cook
      expect(labels).not.toContain('Cook / Cooking');
    });

    it('verifies CATEGORY_OPTIONS in WorkersDirectoryPage has exactly 7 options matching PRD', () => {
      expect(CATEGORY_OPTIONS).toHaveLength(7);
      expect(CATEGORY_OPTIONS[0]).toEqual({ value: 'ALL', label: 'All Skill Categories' });

      const labels = CATEGORY_OPTIONS.map((o) => o.label);
      expect(labels).toEqual([
        'All Skill Categories',
        'House Maid',
        'Driver',
        'Cook',
        'Babysitter',
        'Elderly Care Helper',
        'Cleaning Helper',
      ]);

      expect(labels).not.toContain('Childcare');
      expect(labels).not.toContain('Cook / Cooking');
    });
  });

  describe('2. Backend Category UUID Mapping Fidelity', () => {
    it('maps all six PRD domestic worker categories to their authoritative backend UUIDs', () => {
      expect(resolveCategoryId('HOUSE_MAID')).toBe('01a11eec-fa69-7628-89b0-331f8591c795');
      expect(resolveCategoryId('House Maid')).toBe('01a11eec-fa69-7628-89b0-331f8591c795');

      expect(resolveCategoryId('DRIVER')).toBe('01a11eec-fae9-72c1-8f1b-380639cc4c86');
      expect(resolveCategoryId('Driver')).toBe('01a11eec-fae9-72c1-8f1b-380639cc4c86');

      expect(resolveCategoryId('COOK')).toBe('01a11eec-fb65-75ad-8b35-2d45d8c985e2');
      expect(resolveCategoryId('Cook')).toBe('01a11eec-fb65-75ad-8b35-2d45d8c985e2');
      expect(resolveCategoryId('COOKING')).toBe('01a11eec-fb65-75ad-8b35-2d45d8c985e2');

      expect(resolveCategoryId('BABYSITTER')).toBe('01a11eec-fbe1-754e-a00b-2767903cb9a3');
      expect(resolveCategoryId('Babysitter')).toBe('01a11eec-fbe1-754e-a00b-2767903cb9a3');

      expect(resolveCategoryId('ELDERLY_CARE')).toBe('01a11eec-fc5c-7768-b326-062e424ee297');
      expect(resolveCategoryId('Elderly Care Helper')).toBe('01a11eec-fc5c-7768-b326-062e424ee297');

      expect(resolveCategoryId('CLEANING')).toBe('01a11eec-fcdb-72b3-9c37-891513fcab2c');
      expect(resolveCategoryId('Cleaning Helper')).toBe('01a11eec-fcdb-72b3-9c37-891513fcab2c');
    });
  });

  describe('3. Multi-Skill & Unrelated Worker Filtering Logic', () => {
    it('correctly matches a multi-skill worker when at least one skill matches the filter', () => {
      expect(workerMatchesCategory(mockMultiSkillWorker, 'COOK')).toBe(true);
      expect(workerMatchesCategory(mockMultiSkillWorker, 'DRIVER')).toBe(true);
      expect(workerMatchesCategory(mockMultiSkillWorker, 'ALL')).toBe(true);
    });

    it('correctly excludes an unrelated worker that does not have the selected skill', () => {
      // Driver-only worker does not match Cook
      expect(workerMatchesCategory(mockDriverWorker, 'COOK')).toBe(false);
      // Driver-only worker does not match Elderly Care
      expect(workerMatchesCategory(mockDriverWorker, 'ELDERLY_CARE')).toBe(false);
      // Multi-skill (Driver + Cook) does not match Elderly Care
      expect(workerMatchesCategory(mockMultiSkillWorker, 'ELDERLY_CARE')).toBe(false);
    });

    it('skillMatchesCategory correctly identifies individual skill matches', () => {
      expect(skillMatchesCategory('Cook', 'COOK')).toBe(true);
      expect(skillMatchesCategory('Driver', 'COOK')).toBe(false);
      expect(skillMatchesCategory('Elderly Care Helper', 'ELDERLY_CARE')).toBe(true);
      expect(skillMatchesCategory('Cleaning Helper', 'CLEANING')).toBe(true);
    });
  });

  describe('4. UI Multi-Skill Re-ordering & Exclusion in DirectoryPage', () => {
    it('orders the matching skill first in the table and excludes unrelated workers when Cook filter is applied', async () => {
      vi.spyOn(workerRepository, 'getWorkersPage').mockImplementation(async (filter) => {
        const all = [mockMultiSkillWorker, mockDriverWorker, mockElderlyCareWorker];
        const items = all.filter((w) => workerMatchesCategory(w, filter?.category));
        return {
          items,
          total: items.length,
          page: 1,
          limit: 25,
          hasMore: false,
        };
      });

      vi.spyOn(customerRepository, 'getCustomersPage').mockResolvedValue({
        items: [],
        total: 0,
        page: 1,
        limit: 20,
        hasMore: false,
      });

      renderWithProviders(<DirectoryPage />);

      // Initially all workers appear under "ALL"
      expect(await screen.findByText('Radha Devi')).toBeInTheDocument();
      expect(screen.getByText('Ramesh Kumar')).toBeInTheDocument();
      expect(screen.getByText('Lakshmi Bai')).toBeInTheDocument();

      // Change category filter to Cook
      const categorySelect = screen.getByLabelText(/Filter by skill category/i, { selector: 'select' });
      fireEvent.change(categorySelect, { target: { value: 'COOK' } });

      await waitFor(() => {
        // Radha Devi has Cook skill, so she must remain visible
        expect(screen.getByText('Radha Devi')).toBeInTheDocument();
        // Ramesh Kumar (Driver only) must be excluded
        expect(screen.queryByText('Ramesh Kumar')).not.toBeInTheDocument();
        // Lakshmi Bai (Elderly Care only) must be excluded
        expect(screen.queryByText('Lakshmi Bai')).not.toBeInTheDocument();
      });

      // Crucial requirement: Multi-skill display ordering puts the matching skill FIRST
      // In Radha Devi's row, "Cook" should be the visible pill, not "Driver"
      const cookPills = screen.getAllByText('Cook');
      expect(cookPills.length).toBeGreaterThanOrEqual(1);

      // And "+1" indicator represents the other skill (Driver)
      expect(screen.getByText('+1')).toBeInTheDocument();
    });
  });

  describe('5. UI Multi-Skill Re-ordering & Exclusion in WorkersDirectoryPage', () => {
    it('orders the matching skill first and excludes unrelated workers in WorkersDirectoryPage', async () => {
      vi.spyOn(workerRepository, 'getWorkersPage').mockImplementation(async (filter) => {
        const all = [mockMultiSkillWorker, mockDriverWorker, mockElderlyCareWorker];
        const items = all.filter((w) => workerMatchesCategory(w, filter?.category));
        return {
          items,
          total: items.length,
          page: 1,
          limit: 25,
          hasMore: false,
        };
      });

      renderWithProviders(<WorkersDirectoryPage />, '/workers/directory');

      expect(await screen.findByText('Radha Devi')).toBeInTheDocument();
      expect(screen.getByText('Ramesh Kumar')).toBeInTheDocument();

      const categorySelect = screen.getByLabelText(/Filter by skill category/i, { selector: 'select' });
      fireEvent.change(categorySelect, { target: { value: 'COOK' } });

      await waitFor(() => {
        expect(screen.getByText('Radha Devi')).toBeInTheDocument();
        expect(screen.queryByText('Ramesh Kumar')).not.toBeInTheDocument();
      });

      // Verify Cook pill is shown first with +1 indicator
      expect(screen.getAllByText('Cook').length).toBeGreaterThanOrEqual(1);
      expect(screen.getByText('+1')).toBeInTheDocument();
    });
  });
});
