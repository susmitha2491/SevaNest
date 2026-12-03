import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import {
  MockNotificationRepository,
  RealNotificationRepository,
  notificationRepository,
} from '../features/notifications/data/notificationRepository';
import { NotificationBell } from '../features/notifications/presentation/NotificationBell';
import { NotificationItem } from '../features/notifications/domain/types';

const RouteDisplay: React.FC = () => {
  const loc = useLocation();
  return <div data-testid="route-display">{loc.pathname + loc.search}</div>;
};

function setVerificationExecutiveSession() {
  useAuthStore.getState().setSession(
    {
      id: '01a12fa2-3c86-7560-aff4-2da59d4b0a9e',
      name: 'Verification Executive',
      email: 'verification.executive@sevanest.example.com',
      role: 'VERIFICATION_EXECUTIVE',
      permissions: [
        PERMISSIONS.VERIFICATION_REVIEW,
        PERMISSIONS.VERIFICATION_DOCUMENT_VIEW,
        PERMISSIONS.WORKER_VIEW,
      ],
    },
    'exec-jwt-token'
  );
}

function renderBell() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/verification']}>
        <NotificationBell />
        <RouteDisplay />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Verification Notification Classification, Accuracy & Deduplication', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearSession();
    setVerificationExecutiveSession();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('1 & 2. does not generate or synthesize document-submission notifications for newly registered workers or default mock checks', async () => {
    const repo = new RealNotificationRepository();
    vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: {
        data: [
          {
            id: '03ae7e1e-fd6a-4fc6-a5a6-3efd55306562',
            event: 'WORKER_REGISTERED',
            title: 'New worker registration',
            body: 'A new worker has registered.',
            route: { type: 'worker', id: '01a23a37-ed92-7339-b41e-a87fa05333d0' },
            readAt: null,
            createdAt: '2026-12-03T04:44:34.528Z',
          },
        ],
        meta: { total: 1 },
      },
    } as never);

    const res = await repo.getNotifications();
    expect(res.items).toHaveLength(1);
    expect(res.items[0].event).toBe('WORKER_REGISTERED');
    expect(res.items.some((i) => i.event === 'DOCUMENTS_SUBMITTED')).toBe(false);

    // Mock repository also isolates initial worker registration without synthesizing doc submissions for Ravi Kumar
    const mockRepo = new MockNotificationRepository();
    const mockRes = await mockRepo.getNotifications();
    const raviDocNotifs = mockRes.items.filter(
      (i) => i.event === 'DOCUMENTS_SUBMITTED' && i.route?.id === 'W-10482'
    );
    expect(raviDocNotifs).toHaveLength(0);
  });

  it('3, 4, 5, 6 & 7. accurately maps IDENTITY, ADDRESS, CHECK_SUBMITTED (EMERGENCY_CONTACT), LICENSE, SKILL_CERTIFICATE, and POLICE_VERIFICATION events', async () => {
    const repo = new RealNotificationRepository();
    const workerId = '01a23a37-f225-70eb-82fb-be65eb9d9b38';

    vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: {
        data: [
          {
            id: 'notif-identity',
            event: 'DOCUMENTS_SUBMITTED',
            title: 'Verification documents submitted',
            body: 'New documents were submitted for IDENTITY verification.',
            route: { type: 'verification', id: workerId },
            readAt: null,
            createdAt: '2026-12-03T04:47:56.856Z',
          },
          {
            id: 'notif-address',
            event: 'DOCUMENTS_SUBMITTED',
            title: 'Verification documents submitted',
            body: 'New documents were submitted for ADDRESS verification.',
            route: { type: 'verification', id: workerId },
            readAt: null,
            createdAt: '2026-12-03T04:47:59.556Z',
          },
          {
            id: 'notif-ec-check',
            event: 'CHECK_SUBMITTED',
            title: null,
            body: 'Emergency contact details were submitted for verification.',
            route: null,
            metadata: { workerId },
            readAt: null,
            createdAt: '2026-12-03T04:48:04.576Z',
          },
          {
            id: 'notif-license',
            event: 'DOCUMENTS_SUBMITTED',
            title: 'Verification documents submitted',
            body: 'New documents were submitted for LICENSE verification.',
            route: { type: 'verification', id: workerId },
            readAt: null,
            createdAt: '2026-12-03T04:48:04.556Z',
          },
          {
            id: 'notif-skill',
            event: 'DOCUMENTS_SUBMITTED',
            title: 'Verification documents submitted',
            body: 'New documents were submitted for SKILL_CERTIFICATE verification.',
            route: { type: 'verification', id: workerId },
            readAt: null,
            createdAt: '2026-12-03T04:48:01.859Z',
          },
          {
            id: 'notif-police',
            event: 'DOCUMENTS_SUBMITTED',
            title: 'Verification documents submitted',
            body: 'New documents were submitted for POLICE_VERIFICATION verification.',
            route: { type: 'verification', id: workerId },
            readAt: null,
            createdAt: '2026-12-03T04:47:59.599Z',
          },
        ],
        meta: { total: 6 },
      },
    } as never);

    const res = await repo.getNotifications();
    expect(res.items).toHaveLength(6);
    expect(res.items.every((item) => item.category === 'VERIFICATION')).toBe(true);

    const ecNotif = res.items.find((i) => i.id === 'notif-ec-check');
    expect(ecNotif?.title).toBe('Verification check submitted');
    expect(ecNotif?.route).toEqual({ type: 'verification', id: workerId });

    expect(res.items.find((i) => i.id === 'notif-identity')?.createdAt).toBe('2026-12-03T04:47:56.856Z');
    expect(res.items.find((i) => i.id === 'notif-police')?.body).toContain('POLICE_VERIFICATION');
    expect(res.items.find((i) => i.id === 'notif-license')?.body).toContain('LICENSE');
    expect(res.items.find((i) => i.id === 'notif-skill')?.body).toContain('SKILL_CERTIFICATE');
  });

  it('8 & 9. separates RECHECK_DUE requests from genuine post-recheck updated document submissions without suppressing re-uploads', async () => {
    const repo = new RealNotificationRepository();
    const workerId = '01a23524-a8c9-771d-86ef-3c080a711a8e';

    vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: {
        data: [
          {
            id: 'notif-recheck-req',
            event: 'RECHECK_DUE',
            title: 'Periodic re-check due',
            body: 'Identity proof requires updated upload.',
            route: { type: 'verification', id: workerId },
            readAt: null,
            createdAt: '2026-12-02T05:30:00.000Z',
          },
          {
            id: 'notif-reupload-1',
            event: 'DOCUMENTS_RESUBMITTED',
            title: null,
            body: 'Updated IDENTITY document uploaded after re-verification request.',
            route: null,
            metadata: { workerId },
            readAt: null,
            createdAt: '2026-12-02T06:02:00.624Z',
          },
          {
            id: 'notif-reupload-2',
            event: 'DOCUMENTS_SUBMITTED',
            title: 'Verification documents submitted',
            body: 'New documents were submitted for ADDRESS verification.',
            route: { type: 'verification', id: workerId },
            readAt: null,
            createdAt: '2026-12-02T06:02:05.627Z',
          },
        ],
        meta: { total: 3 },
      },
    } as never);

    const res = await repo.getNotifications();
    expect(res.items).toHaveLength(3);

    const recheckNotif = res.items.find((i) => i.id === 'notif-recheck-req');
    expect(recheckNotif?.event).toBe('RECHECK_DUE');
    expect(recheckNotif?.title).toBe('Periodic re-check due');

    const reuploadNotif = res.items.find((i) => i.id === 'notif-reupload-1');
    expect(reuploadNotif?.category).toBe('VERIFICATION');
    expect(reuploadNotif?.title).toBe('Updated documents submitted for verification');
    expect(reuploadNotif?.route).toEqual({ type: 'verification', id: workerId });

    // Genuine separate submission on ADDRESS is preserved alongside IDENTITY resubmission
    expect(res.items.find((i) => i.id === 'notif-reupload-2')).toBeDefined();
  });

  it('10. deduplicates duplicate notification deliveries with identical IDs in both Real and Mock repositories while preserving distinct events', async () => {
    const realRepo = new RealNotificationRepository();
    vi.spyOn(httpClient, 'get').mockResolvedValue({
      data: {
        data: [
          {
            id: 'dup-id-01',
            event: 'DOCUMENTS_SUBMITTED',
            title: 'Verification documents submitted',
            body: 'New documents were submitted for IDENTITY verification.',
            route: { type: 'verification', id: 'wrk-dup-1' },
            readAt: null,
            createdAt: '2026-12-03T04:47:56.856Z',
          },
          {
            id: 'dup-id-01',
            event: 'DOCUMENTS_SUBMITTED',
            title: 'Verification documents submitted',
            body: 'New documents were submitted for IDENTITY verification.',
            route: { type: 'verification', id: 'wrk-dup-1' },
            readAt: null,
            createdAt: '2026-12-03T04:47:56.856Z',
          },
          {
            id: 'distinct-id-02',
            event: 'DOCUMENTS_SUBMITTED',
            title: 'Verification documents submitted',
            body: 'New documents were submitted for IDENTITY verification.',
            route: { type: 'verification', id: 'wrk-dup-1' },
            readAt: null,
            createdAt: '2026-12-03T05:15:00.000Z',
          },
        ],
        meta: { total: 2 },
      },
    } as never);

    const realRes = await realRepo.getNotifications();
    expect(realRes.items.map((i) => i.id)).toEqual(['dup-id-01', 'distinct-id-02']);
    expect(realRes.unreadCount).toBe(2);

    const mockRepo = new MockNotificationRepository();
    const duplicatedMockItems: NotificationItem[] = [
      {
        id: 'mock-dup-1',
        event: 'DOCUMENTS_SUBMITTED',
        title: 'Documents submitted for verification',
        body: 'Identity proof uploaded.',
        category: 'VERIFICATION',
        route: { type: 'verification', id: 'W-101' },
        createdAt: '2026-12-03T05:00:00.000Z',
        readAt: null,
        targetRoles: ['VERIFICATION_EXECUTIVE'],
      },
      {
        id: 'mock-dup-1',
        event: 'DOCUMENTS_SUBMITTED',
        title: 'Documents submitted for verification',
        body: 'Identity proof uploaded.',
        category: 'VERIFICATION',
        route: { type: 'verification', id: 'W-101' },
        createdAt: '2026-12-03T05:00:00.000Z',
        readAt: null,
        targetRoles: ['VERIFICATION_EXECUTIVE'],
      },
    ];
    mockRepo.setMockNotifications(duplicatedMockItems);
    const mockPage = await mockRepo.getNotifications();
    expect(mockPage.items).toHaveLength(1);
    expect(mockPage.unreadCount).toBe(1);
    expect(await mockRepo.getUnreadCount()).toBe(1);
  });

  it('11. preserves read/unread toggles, unread badge updates, and navigation to the worker verification dossier', async () => {
    const workerId = '01a23a37-f225-70eb-82fb-be65eb9d9b38';
    let readAtValue: string | null = null;

    vi.spyOn(notificationRepository, 'getUnreadCount').mockImplementation(async () => (readAtValue ? 0 : 1));
    vi.spyOn(notificationRepository, 'getNotifications').mockImplementation(async (filter) => {
      const item: NotificationItem = {
        id: 'notif-nav-1',
        event: 'DOCUMENTS_SUBMITTED',
        title: 'Verification documents submitted',
        body: 'New documents were submitted for IDENTITY verification.',
        category: 'VERIFICATION',
        route: { type: 'verification', id: workerId },
        createdAt: '2026-12-03T04:47:56.856Z',
        readAt: readAtValue,
        targetRoles: ['VERIFICATION_EXECUTIVE'],
      };
      const items = filter?.unreadOnly && readAtValue ? [] : [item];
      return { items, total: items.length, unreadCount: readAtValue ? 0 : 1 };
    });
    const markReadSpy = vi.spyOn(notificationRepository, 'markAsRead').mockImplementation(async () => {
      readAtValue = '2026-12-03T04:50:00.000Z';
    });

    // Mock worker lookup used by resolveNotificationNavigation
    vi.spyOn(httpClient, 'get').mockResolvedValue({ data: { id: workerId } } as never);

    renderBell();

    const badge = await screen.findByTestId('notification-badge');
    expect(badge).toHaveTextContent('1');

    fireEvent.click(await screen.findByTestId('notification-bell-button'));
    const card = await screen.findByTestId('notification-item-notif-nav-1');
    expect(card).toHaveAttribute('data-unread', 'true');

    fireEvent.click(card);

    await waitFor(() => {
      expect(markReadSpy).toHaveBeenCalledWith('notif-nav-1');
      expect(screen.getByTestId('route-display')).toHaveTextContent(`/verification?workerId=${workerId}`);
    });
  });
});
