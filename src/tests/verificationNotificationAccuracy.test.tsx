import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useAuthStore } from '../core/auth/authStore';
import { PERMISSIONS } from '../core/rbac/permissions';
import { httpClient } from '../core/api/httpClient';
import {
  clearNotificationWorkerLookupCache,
  MockNotificationRepository,
  RealNotificationRepository,
  notificationRepository,
  resolveNotificationNavigation,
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
    clearNotificationWorkerLookupCache();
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

  it('12. renders Doll WORKER_REGISTERED and distinct lifecycle events with dynamic worker name, action CTA, and exact routes', async () => {
    const repo = new RealNotificationRepository();
    const dollUserId = '01a23c66-3b09-739c-bdba-d2a1e39a78ca';
    const dollWorkerId = '01a23c66-3fcd-7254-8890-17ae45c8b416';

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/notifications') {
        return {
          data: {
            data: [
              {
                id: '4e749911-17c2-4492-84ce-2ccf3662dbd5',
                event: 'WORKER_REGISTERED',
                title: 'New worker registration',
                body: 'A new worker has registered.',
                route: { type: 'worker', id: dollUserId },
                readAt: null,
                createdAt: '2026-12-03T14:54:22.721Z',
              },
              {
                id: '37566b44-3e85-44df-8b9b-bb8069ca4a8e',
                event: 'WORKER_APPLICATION_SUBMITTED',
                title: 'Worker application submitted',
                body: 'A worker profile was submitted for verification.',
                route: { type: 'worker', id: dollWorkerId },
                readAt: null,
                createdAt: '2026-12-03T14:58:11.423Z',
              },
              {
                id: 'b2ea8313-0adc-4fe0-9997-6bdef86fd798',
                event: 'DOCUMENTS_SUBMITTED',
                title: 'Verification documents submitted',
                body: 'New documents were submitted for IDENTITY verification.',
                route: { type: 'verification', id: dollWorkerId },
                readAt: null,
                createdAt: '2026-12-03T14:58:11.476Z',
              },
              {
                id: 'da644e95-9e85-47e5-92e5-d4ab6d24c1ec',
                event: 'CHECK_SUBMITTED',
                title: 'Verification check submitted',
                body: 'A EMERGENCY_CONTACT verification check was submitted for review.',
                route: { type: 'verification', id: dollWorkerId },
                readAt: null,
                createdAt: '2026-12-03T15:00:31.449Z',
              },
              {
                id: 'corr-doll-01',
                event: 'DOCUMENTS_SUBMITTED',
                title: 'Updated verification documents submitted',
                body: 'Updated documents were submitted for IDENTITY verification.',
                route: { type: 'verification', id: dollWorkerId },
                readAt: null,
                createdAt: '2026-12-03T15:05:00.000Z',
              },
              {
                id: 'rej-doll-01',
                event: 'APPLICATION_REJECTED',
                title: 'Application rejected',
                body: 'Worker application rejected.',
                route: { type: 'worker', id: dollWorkerId },
                readAt: null,
                createdAt: '2026-12-03T15:10:00.000Z',
              },
            ],
            meta: { total: 6 },
          },
        } as never;
      }
      if (url === '/admin/workers') {
        return {
          data: {
            data: [{ id: dollWorkerId, userId: dollUserId, name: 'Doll', onboardingStatus: 'SUBMITTED' }],
            meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
          },
        } as never;
      }
      if (url === `/admin/workers/${dollWorkerId}`) {
        return { data: { id: dollWorkerId, userId: dollUserId, name: 'Doll' } } as never;
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const result = await repo.getNotifications();
    expect(result.items).toHaveLength(6);

    const reg = result.items.find((i) => i.id === '4e749911-17c2-4492-84ce-2ccf3662dbd5')!;
    expect(reg.title).toBe('New worker registered');
    expect(reg.body).toBe('A new worker "Doll" has registered!');
    expect(reg.route).toEqual({ type: 'worker', id: dollWorkerId });

    const appSub = result.items.find((i) => i.id === '37566b44-3e85-44df-8b9b-bb8069ca4a8e')!;
    expect(appSub.title).toBe('Worker application submitted');
    expect(appSub.body).toBe('Worker "Doll" submitted an application for verification.');

    const docs = result.items.find((i) => i.id === 'b2ea8313-0adc-4fe0-9997-6bdef86fd798')!;
    expect(docs.body).toBe('New documents submitted by "Doll" (Identity Proof).');

    const checkSub = result.items.find((i) => i.id === 'da644e95-9e85-47e5-92e5-d4ab6d24c1ec')!;
    expect(checkSub.title).toBe('Verification check submitted');
    expect(checkSub.body).toBe('"Doll"\'s Emergency Contact verification check was submitted.');

    const corr = result.items.find((i) => i.id === 'corr-doll-01')!;
    expect(corr.body).toBe('Worker "Doll" has resubmitted the requested corrections (Identity Proof).');

    const rej = result.items.find((i) => i.id === 'rej-doll-01')!;
    expect(rej.body).toBe('Worker "Doll"\'s application has been rejected.');

    const user = useAuthStore.getState().user;
    expect((await resolveNotificationNavigation(reg, user)).url).toBe(`/workers?workerId=${dollWorkerId}`);
    expect((await resolveNotificationNavigation(appSub, user)).url).toBe(`/verification?workerId=${dollWorkerId}`);
    expect((await resolveNotificationNavigation(docs, user)).url).toBe(`/verification?workerId=${dollWorkerId}`);
    expect((await resolveNotificationNavigation(checkSub, user)).url).toBe(
      `/verification?workerId=${dollWorkerId}&checkType=EMERGENCY_CONTACT`
    );
    expect((await resolveNotificationNavigation(corr, user)).url).toBe(
      `/verification/corrections?workerId=${dollWorkerId}`
    );
    expect((await resolveNotificationNavigation(rej, user)).url).toBe(`/workers?workerId=${dollWorkerId}`);

    // Verify NotificationBell renders "View worker profile" and opens /workers?workerId=<Doll>
    vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValue(1);
    vi.spyOn(notificationRepository, 'getNotifications').mockResolvedValue({
      items: [reg],
      total: 1,
      unreadCount: 1,
    });
    const markSpy = vi.spyOn(notificationRepository, 'markAsRead').mockResolvedValue(undefined);

    renderBell();
    fireEvent.click(await screen.findByTestId('notification-bell-button'));
    expect(await screen.findByText('New worker registered')).toBeInTheDocument();
    expect(screen.getByText('A new worker "Doll" has registered!')).toBeInTheDocument();
    expect(screen.getByText('View worker profile')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('notification-item-4e749911-17c2-4492-84ce-2ccf3662dbd5'));
    await waitFor(() => {
      expect(markSpy).toHaveBeenCalledWith('4e749911-17c2-4492-84ce-2ccf3662dbd5');
      expect(screen.getByTestId('route-display')).toHaveTextContent(`/workers?workerId=${dollWorkerId}`);
    });
  });

  it('7. classifies WORKER_APPLICATION_RECONSIDERED / APPLICATION_REOPENED accurately with dynamic worker name, deduplicates, invalidates verification cache, and navigates to dossier', async () => {
    const repo = new RealNotificationRepository();
    const reopenedWorkerId = '01a23f76-ace0-72d2-a0b1-080e90885dde';
    const reopenedUserId = '01a23f76-a9cc-74df-8d65-7c8c50a4de1d';

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/notifications') {
        return {
          data: {
            data: [
              {
                id: 'reopen-notif-1',
                event: 'WORKER_APPLICATION_RECONSIDERED',
                title: 'Application reopened',
                body: 'Application reopened for verification.',
                route: { type: 'worker', id: reopenedWorkerId },
                readAt: null,
                createdAt: '2026-12-04T06:30:17.594Z',
              },
              {
                // Duplicate payload within same event/worker/second should be deduplicated
                id: 'reopen-notif-1-dup',
                event: 'WORKER_APPLICATION_RECONSIDERED',
                title: 'Application reopened',
                body: 'Application reopened for verification.',
                route: { type: 'worker', id: reopenedWorkerId },
                readAt: null,
                createdAt: '2026-12-04T06:30:17.900Z',
              },
            ],
            meta: { total: 2 },
          },
        } as never;
      }
      if (url === '/admin/workers') {
        return {
          data: {
            data: [{ id: reopenedWorkerId, userId: reopenedUserId, name: 'Bhanusree', onboardingStatus: 'UNDER_REVIEW' }],
            meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
          },
        } as never;
      }
      if (url === `/admin/workers/${reopenedWorkerId}`) {
        return { data: { id: reopenedWorkerId, userId: reopenedUserId, name: 'Bhanusree' } } as never;
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const result = await repo.getNotifications();
    expect(result.items).toHaveLength(1);
    const reopenItem: NotificationItem = result.items[0];
    expect(reopenItem.category).toBe('VERIFICATION');
    expect(reopenItem.title).toBe('Application Reopened for Verification');
    expect(reopenItem.body).toBe("Bhanusree's application has been reopened by Super Admin and is ready for verification.");
    expect(reopenItem.route).toEqual({ type: 'verification', id: reopenedWorkerId });

    const veUser = useAuthStore.getState().user;
    const nav = await resolveNotificationNavigation(reopenItem, veUser);
    expect(nav.url).toBe(`/verification?workerId=${reopenedWorkerId}`);

    // Clicking NotificationBell item marks read, invalidates verification/workers cache, and opens dossier route
    vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValue(1);
    vi.spyOn(notificationRepository, 'getNotifications').mockResolvedValue({
      items: [reopenItem],
      total: 1,
      unreadCount: 1,
    });
    const markSpy = vi.spyOn(notificationRepository, 'markAsRead').mockResolvedValue(undefined);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/dashboard']}>
          <NotificationBell />
          <RouteDisplay />
        </MemoryRouter>
      </QueryClientProvider>
    );

    fireEvent.click(await screen.findByTestId('notification-bell-button'));
    expect(await screen.findByText('Application Reopened for Verification')).toBeInTheDocument();
    expect(screen.getByText('Open verification dossier')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('notification-item-reopen-notif-1'));
    await waitFor(() => {
      expect(markSpy).toHaveBeenCalledWith('reopen-notif-1');
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['verification'] });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['workers'] });
      expect(screen.getByTestId('route-display')).toHaveTextContent(`/verification?workerId=${reopenedWorkerId}`);
    });
  });

  it('13. enriches generic RECHECK_DUE / VERIFICATION notifications with worker name, type label, action required, and renders View Verification', async () => {
    const repo = new RealNotificationRepository();
    const workerId = 'wrk-recheck-99';

    vi.spyOn(httpClient, 'get').mockImplementation(async (url: string) => {
      if (url === '/notifications') {
        return {
          data: {
            data: [
              {
                id: 'notif-recheck-generic',
                event: 'RECHECK_DUE',
                title: 'Periodic re-check due',
                body: "A worker's POLICE_VERIFICATION verification is due for a re-check.",
                route: { type: 'verification', id: workerId },
                readAt: null,
                createdAt: new Date(Date.now() - 8 * 60_000).toISOString(),
              },
              {
                id: 'notif-aadhaar-pending',
                event: 'DOCUMENTS_SUBMITTED',
                title: 'Verification documents submitted',
                body: 'New documents submitted for AADHAAR verification.',
                route: { type: 'verification', id: 'wrk-aadhaar-1' },
                metadata: { checkType: 'AADHAAR', workerName: 'Kavitha Rao' },
                readAt: null,
                createdAt: new Date(Date.now() - 12 * 60_000).toISOString(),
              },
              {
                id: 'notif-approved-1',
                event: 'VERIFICATION_APPROVED',
                title: 'Verification check approved',
                body: 'Verification check was approved.',
                route: { type: 'verification', id: 'wrk-unknown-name' },
                metadata: { checkType: 'ADDRESS_VERIFICATION', workerName: 'Worker' },
                readAt: new Date().toISOString(),
                createdAt: new Date(Date.now() - 30 * 60_000).toISOString(),
              },
            ],
            meta: { total: 3 },
          },
        } as never;
      }
      if (url === '/admin/workers') {
        return {
          data: {
            data: [{ id: workerId, userId: 'usr-recheck-99', name: 'Rekha Sharma', onboardingStatus: 'VERIFIED' }],
            meta: { page: 1, limit: 100, total: 1, totalPages: 1 },
          },
        } as never;
      }
      return { data: { data: [] } } as never;
    });

    const res = await repo.getNotifications();
    expect(res.items).toHaveLength(3);

    const recheckItem = res.items.find((i) => i.id === 'notif-recheck-generic')!;
    expect(recheckItem.workerName).toBe('Rekha Sharma');
    expect(recheckItem.checkType).toBe('POLICE_VERIFICATION');
    expect(recheckItem.body).toBe("Rekha Sharma's Police Verification verification is due for a re-check.");

    const approvedItem = res.items.find((i) => i.id === 'notif-approved-1')!;
    // Generic placeholder "Worker" must never be accepted as real workerName
    expect(approvedItem.workerName).toBeUndefined();

    vi.spyOn(notificationRepository, 'getUnreadCount').mockResolvedValue(2);
    vi.spyOn(notificationRepository, 'getNotifications').mockResolvedValue(res);

    renderBell();
    fireEvent.click(await screen.findByTestId('notification-bell-button'));

    const recheckCard = await screen.findByTestId('notification-item-notif-recheck-generic');
    expect(recheckCard).toHaveTextContent('Re-check Due');
    expect(recheckCard).toHaveTextContent('Periodic re-check due');
    expect(recheckCard).toHaveTextContent('Rekha Sharma');
    expect(recheckCard).toHaveTextContent('Police Verification');
    expect(recheckCard).toHaveTextContent('Action: Re-check required');
    expect(recheckCard).toHaveTextContent('View Verification');
    expect(recheckCard.textContent).not.toContain("A worker's POLICE_VERIFICATION");

    const pendingCard = screen.getByTestId('notification-item-notif-aadhaar-pending');
    expect(pendingCard).toHaveTextContent('Verification Pending');
    expect(pendingCard).toHaveTextContent('Kavitha Rao');
    expect(pendingCard).toHaveTextContent('Aadhaar');
    expect(pendingCard).toHaveTextContent('Action: Document review pending');
    expect(pendingCard).toHaveTextContent('View Verification');

    const approvedCard = screen.getByTestId('notification-item-notif-approved-1');
    expect(approvedCard).toHaveTextContent('Verification Approved');
    expect(approvedCard).toHaveTextContent('Address Verification');
    expect(approvedCard).toHaveTextContent('View Verification');
    expect(approvedCard).not.toHaveTextContent(/Worker:\s*Worker\b/i);
  });
});
