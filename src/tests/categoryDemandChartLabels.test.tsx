import { describe, it, expect } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { AnalyticsChartsSection } from '../features/dashboard/presentation/analytics/AnalyticsChartsSection';
import { BarChart } from '../features/dashboard/presentation/analytics/charts/BarChart';
import { SuperAdminAnalyticsData } from '../features/dashboard/domain/types';

const ELEVEN_CATEGORIES = [
  { categoryId: 'cat-1', code: 'HOUSE_MAID', name: 'House Maid', requests: 42 },
  { categoryId: 'cat-2', code: 'BABYSITTER', name: 'Babysitter', requests: 31 },
  { categoryId: 'cat-3', code: 'DRIVER', name: 'Driver', requests: 27 },
  { categoryId: 'cat-4', code: 'ELDERLY_CARE', name: 'Elderly Care', requests: 24 },
  { categoryId: 'cat-5', code: 'CLEANING_HELP', name: 'Cleaning Help', requests: 19 },
  { categoryId: 'cat-6', code: 'CHEF', name: 'Chef', requests: 18 },
  { categoryId: 'cat-7', code: 'COOK', name: 'Cook', requests: 16 },
  { categoryId: 'cat-8', code: 'NANNY_NEWBORN_CARE', name: 'Nanny & Newborn Care', requests: 14 },
  { categoryId: 'cat-9', code: 'PATIENT_CARE', name: 'Patient Care', requests: 11 },
  { categoryId: 'cat-10', code: 'JAPA_MAID', name: 'Japa Maid', requests: 9 },
  { categoryId: 'cat-11', code: 'GARDEN_HELPER', name: 'Garden Helper', requests: 6 },
];

const BASE_ANALYTICS: SuperAdminAnalyticsData = {
  bookingFunnel: { interval: 'daily', requests: 217, confirmed: 142, confirmationRate: 0.654, series: [] },
  categoryDemand: {
    total: 217,
    categories: ELEVEN_CATEGORIES,
  },
  areaDemand: [{ areaId: 'area-1', name: 'Kondapur', city: 'Hyderabad', requests: 55 }],
  workerRegistrations: { interval: 'daily', registered: 120, verified: 92, verificationConversion: 0.766, series: [] },
  workerUtilization: { verifiedWorkers: 92, workersWithActiveBooking: 64, utilization: 0.695 },
  interviewConversion: { interviewsHeld: 100, confirmed: 71, conversion: 0.71 },
  cancellationRate: { totalBookings: 217, cancelled: 12, cancellationRate: 0.055 },
  replacementRate: { activeBookings: 130, replacementRequests: 8, replacementRate: 0.061 },
  paymentCollections: { interval: 'daily', totalsByFeeType: [], series: [] },
  supportTickets: {
    interval: 'daily',
    created: 40,
    averageResolutionSeconds: 1800,
    closed: 18,
    series: [],
    byStatus: [
      { status: 'OPEN', count: 5 },
      { status: 'IN_PROGRESS', count: 3 },
      { status: 'RESOLVED', count: 14 },
      { status: 'CLOSED', count: 18 },
    ],
  },
  topRatedWorkers: [],
  repeatCustomers: [],
};

describe('Category-Wise Demand Distribution BarChart X-Axis Layout', () => {
  it('renders all 11 category labels cleanly separated, aligned with their bars, and preserves full names in accessibility/tooltips', () => {
    render(
      <AnalyticsChartsSection
        analytics={BASE_ANALYTICS}
        isLoading={false}
        isError={false}
      />
    );

    const chartSvg = screen.getByRole('img', { name: 'Category-Wise Demand Chart' });
    expect(chartSvg).toBeInTheDocument();

    // Non-cramped horizontal spacing via scrollable container on narrow/normal desktop viewports
    const scrollContainer = screen.getByTestId('bar-chart-scroll-container');
    expect(scrollContainer).toHaveStyle({ overflowX: 'auto' });
    expect(chartSvg.style.minWidth).toBe('848px');

    const labelXPositions: number[] = [];

    ELEVEN_CATEGORIES.forEach((cat, idx) => {
      const group = within(chartSvg).getByTestId(`bar-chart-item-${idx}`);
      // Each group pairs its exact bar value and full category label metadata
      expect(within(group).getByText(cat.requests.toLocaleString())).toBeInTheDocument();
      expect(within(group).getByText(new RegExp(`^${cat.name}: ${cat.requests}`))).toBeInTheDocument();

      const axisText = group.querySelector('text[data-full-label]');
      expect(axisText).not.toBeNull();
      expect(axisText?.getAttribute('data-full-label')).toBe(cat.name);
      expect(axisText?.getAttribute('aria-label')).toBe(cat.name);
      expect(axisText?.getAttribute('transform')).toContain('rotate(-35');

      const xPos = Number(axisText?.getAttribute('x'));
      expect(xPos).toBeGreaterThanOrEqual(70); // Left padding prevents first rotated label clipping
      labelXPositions.push(xPos);
    });

    // Adjacent label anchors maintain >= 72 SVG units of horizontal separation across all 11 bars
    for (let i = 1; i < labelXPositions.length; i++) {
      expect(labelXPositions[i] - labelXPositions[i - 1]).toBeGreaterThanOrEqual(72);
    }

    // Hovering a shortened category label displays its complete untruncated name in both <title> and floating tooltip
    const shortenedGroup = within(chartSvg).getByTestId('bar-chart-item-7');
    fireEvent.mouseEnter(shortenedGroup);
    expect(screen.getAllByText(/Nanny & Newborn Care: 14/i)).toHaveLength(2);
  });

  it('keeps other dashboard charts (Support Tickets by Status <= 5 items) non-rotated and uncrowded', () => {
    render(
      <BarChart
        data={[
          { label: 'OPEN', value: 5 },
          { label: 'IN PROGRESS', value: 3 },
          { label: 'RESOLVED', value: 14 },
          { label: 'CLOSED', value: 18 },
        ]}
        height={140}
        ariaLabel="Support Tickets by Status Chart"
      />
    );

    expect(screen.queryByTestId('bar-chart-scroll-container')).not.toBeInTheDocument();
    const chartSvg = screen.getByRole('img', { name: 'Support Tickets by Status Chart' });
    const axisLabel = within(chartSvg).getByText('OPEN').closest('text');
    expect(axisLabel?.getAttribute('transform')).toBeNull();
    expect(axisLabel?.getAttribute('text-anchor')).toBe('middle');
  });
});
