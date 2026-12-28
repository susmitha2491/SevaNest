import React from 'react';
import { createBrowserRouter, Navigate, RouteObject } from 'react-router-dom';
import { PublicLayout } from '../layouts/PublicLayout';
import { ProtectedRoute } from './ProtectedRoute';
import { LazyRoute } from './LazyRoute';
import { IndexRedirect } from './IndexRedirect';
import { PERMISSIONS } from '../../core/rbac/permissions';
import { NotFoundView } from '../../shared/components/NotFoundView/NotFoundView';

// Route-based code-splitting via React.lazy for optimized bundle performance
const AppShell = React.lazy(() =>
  import('../layouts/AppShell').then((m) => ({ default: m.AppShell }))
);
const SignInPage = React.lazy(() =>
  import('../../features/auth/presentation/SignInPage').then((m) => ({ default: m.SignInPage }))
);
const DashboardPage = React.lazy(() =>
  import('../../features/dashboard/presentation/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const NotificationsPage = React.lazy(() =>
  import('../../features/notifications/presentation/NotificationsPage').then((m) => ({
    default: m.NotificationsPage || m.default,
  }))
);
const CustomersListPage = React.lazy(() =>
  import('../../features/customers/presentation/CustomersListPage').then((m) => ({ default: m.CustomersListPage }))
);
const WorkersListPage = React.lazy(() =>
  import('../../features/workers/presentation/WorkersListPage').then((m) => ({ default: m.WorkersListPage }))
);
const VerificationQueuePage = React.lazy(() =>
  import('../../features/verification/presentation/VerificationQueuePage').then((m) => ({ default: m.VerificationQueuePage }))
);
const VerificationInsightsPage = React.lazy(() =>
  import('../../features/verification/presentation/VerificationInsightsPage').then((m) => ({ default: m.VerificationInsightsPage }))
);
const MyAccountPage = React.lazy(() =>
  import('../../features/auth/presentation/MyAccountPage').then((m) => ({ default: m.MyAccountPage || m.default }))
);
const BookingsListPage = React.lazy(() =>
  import('../../features/bookings/presentation/BookingsListPage').then((m) => ({ default: m.BookingsListPage }))
);
const AttendanceLogsPage = React.lazy(() =>
  import('../../features/attendance/presentation/AttendanceLogsPage').then((m) => ({ default: m.AttendanceLogsPage }))
);
const RatingsReviewsPage = React.lazy(() =>
  import('../../features/ratings/presentation/RatingsReviewsPage').then((m) => ({ default: m.RatingsReviewsPage }))
);
const PaymentsListPage = React.lazy(() =>
  import('../../features/payments/presentation/PaymentsListPage').then((m) => ({ default: m.PaymentsListPage }))
);
const SupportTicketsPage = React.lazy(() =>
  import('../../features/support/presentation/SupportTicketsPage').then((m) => ({ default: m.SupportTicketsPage }))
);
const SupportReportsPage = React.lazy(() =>
  import('../../features/support/presentation/SupportReportsPage').then((m) => ({ default: m.SupportReportsPage }))
);
const EmergencyContactRequestsPage = React.lazy(() =>
  import('../../features/support/presentation/EmergencyContactRequestsPage').then((m) => ({ default: m.EmergencyContactRequestsPage }))
);
const ReportsDashboardPage = React.lazy(() =>
  import('../../features/reports/presentation/ReportsDashboardPage').then((m) => ({ default: m.ReportsDashboardPage }))
);
const ConfigurationMastersPage = React.lazy(() =>
  import('../../features/configuration/presentation/ConfigurationMastersPage').then((m) => ({ default: m.ConfigurationMastersPage }))
);
const AuditTrailPage = React.lazy(() =>
  import('../../features/audit/presentation/AuditTrailPage').then((m) => ({ default: m.AuditTrailPage || m.default }))
);
const OperationalAlertsPage = React.lazy(() =>
  import('../../features/dashboard/presentation/OperationalAlertsPage').then((m) => ({
    default: m.OperationalAlertsPage || m.default,
  }))
);

export const routes: RouteObject[] = [
  // Public / Authentication Routes
  {
    path: '/auth',
    element: <PublicLayout />,
    children: [
      {
        path: 'login',
        element: (
          <LazyRoute label="Loading sign in console...">
            <SignInPage />
          </LazyRoute>
        ),
      },
      { index: true, element: <Navigate to="/auth/login" replace /> },
    ],
  },

  // Authenticated Portal Routes (Protected by AppShell & Granular Route Guards)
  {
    path: '/',
    element: (
      <ProtectedRoute>
        <LazyRoute label="Loading workspace...">
          <AppShell />
        </LazyRoute>
      </ProtectedRoute>
    ),
    children: [
      { index: true, element: <IndexRedirect /> },
      {
        path: 'dashboard',
        element: (
          <ProtectedRoute permission={PERMISSIONS.DASHBOARD_VIEW}>
            <LazyRoute label="Loading command center...">
              <DashboardPage />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'notifications',
        element: (
          <ProtectedRoute>
            <LazyRoute label="Loading notifications...">
              <NotificationsPage />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'alerts',
        element: (
          <ProtectedRoute permission={PERMISSIONS.ALERT_VIEW}>
            <LazyRoute label="Loading operational alerts triage queue...">
              <OperationalAlertsPage />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'verification',
        element: (
          <ProtectedRoute permission={PERMISSIONS.VERIFICATION_REVIEW}>
            <LazyRoute label="Loading verification workstation...">
              <VerificationQueuePage viewMode="all" />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'verification/document-review',
        element: (
          <ProtectedRoute permission={PERMISSIONS.VERIFICATION_REVIEW}>
            <LazyRoute label="Loading document review workstation...">
              <VerificationQueuePage />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'verification/check-status',
        element: (
          <ProtectedRoute permission={PERMISSIONS.VERIFICATION_REVIEW}>
            <LazyRoute label="Loading check status workstation...">
              <VerificationQueuePage />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'verification/my-reviews',
        element: (
          <ProtectedRoute permission={PERMISSIONS.VERIFICATION_REVIEW}>
            <LazyRoute label="Loading my reviews workstation...">
              <VerificationQueuePage viewMode="my-reviews" defaultStatus="IN_REVIEW" />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'verification/rechecks',
        element: (
          <ProtectedRoute permission={PERMISSIONS.VERIFICATION_REVIEW}>
            <LazyRoute label="Loading rechecks & expiry workstation...">
              <VerificationQueuePage viewMode="rechecks" defaultStatus="RECHECK_DUE" />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'verification/corrections',
        element: (
          <ProtectedRoute permission={PERMISSIONS.VERIFICATION_REVIEW}>
            <LazyRoute label="Loading corrections required workstation...">
              <VerificationQueuePage viewMode="corrections" defaultStatus="CORRECTIONS" />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'verification/history',
        element: (
          <ProtectedRoute permission={PERMISSIONS.VERIFICATION_REVIEW}>
            <LazyRoute label="Loading verification decision history...">
              <VerificationQueuePage viewMode="history" />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'reviews-history',
        element: (
          <ProtectedRoute permission={PERMISSIONS.VERIFICATION_REVIEW}>
            <LazyRoute label="Loading verification decision history...">
              <VerificationQueuePage viewMode="history" />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'verification/insights',
        element: (
          <ProtectedRoute permission={PERMISSIONS.VERIFICATION_REVIEW}>
            <LazyRoute label="Loading verification insights...">
              <VerificationInsightsPage />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'account',
        element: (
          <ProtectedRoute>
            <LazyRoute label="Loading staff profile...">
              <MyAccountPage />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'bookings',
        element: (
          <ProtectedRoute permission={PERMISSIONS.BOOKINGS_VIEW}>
            <LazyRoute label="Loading booking management...">
              <BookingsListPage />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'attendance',
        element: (
          <ProtectedRoute permission={PERMISSIONS.ATTENDANCE_VIEW}>
            <LazyRoute label="Loading attendance and daily logs...">
              <AttendanceLogsPage />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'ratings',
        element: (
          <ProtectedRoute permission={PERMISSIONS.RATING_VIEW}>
            <LazyRoute label="Loading ratings and reviews...">
              <RatingsReviewsPage />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'replacements',
        element: (
          <ProtectedRoute permission={PERMISSIONS.REPLACEMENT_VIEW}>
            <LazyRoute label="Loading replacement management...">
              <BookingsListPage defaultStatus="REPLACEMENT_REQUESTED" />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'customers',
        element: (
          <ProtectedRoute permission={PERMISSIONS.CUSTOMER_VIEW}>
            <LazyRoute label="Loading customer directory...">
              <CustomersListPage />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'workers',
        element: (
          <ProtectedRoute permission={PERMISSIONS.WORKER_VIEW}>
            <LazyRoute label="Loading workforce roster...">
              <WorkersListPage />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'directory',
        element: (
          <ProtectedRoute>
            <IndexRedirect />
          </ProtectedRoute>
        ),
      },
      {
        path: 'directory/*',
        element: (
          <ProtectedRoute>
            <IndexRedirect />
          </ProtectedRoute>
        ),
      },
      {
        path: 'workers/directory',
        element: (
          <ProtectedRoute>
            <IndexRedirect />
          </ProtectedRoute>
        ),
      },
      {
        path: 'workers/directory/*',
        element: (
          <ProtectedRoute>
            <IndexRedirect />
          </ProtectedRoute>
        ),
      },
      {
        path: 'payments',
        element: (
          <ProtectedRoute permission={PERMISSIONS.PAYMENTS_VIEW}>
            <LazyRoute label="Loading financial ledgers...">
              <PaymentsListPage />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'support',
        element: (
          <ProtectedRoute permission={PERMISSIONS.SUPPORT_VIEW}>
            <LazyRoute label="Loading support console...">
              <SupportTicketsPage viewMode="all" />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'support/tickets',
        element: (
          <ProtectedRoute permission={PERMISSIONS.SUPPORT_VIEW}>
            <LazyRoute label="Loading all support tickets...">
              <SupportTicketsPage viewMode="all" />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'support/my-tickets',
        element: (
          <ProtectedRoute permission={PERMISSIONS.SUPPORT_VIEW}>
            <LazyRoute label="Loading my assigned tickets...">
              <SupportTicketsPage viewMode="my-assigned" />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'support/escalated',
        element: (
          <ProtectedRoute permission={PERMISSIONS.SUPPORT_VIEW}>
            <LazyRoute label="Loading escalated tickets...">
              <SupportTicketsPage viewMode="escalated" />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'support/history',
        element: (
          <ProtectedRoute permission={PERMISSIONS.SUPPORT_VIEW}>
            <LazyRoute label="Loading resolution history...">
              <SupportTicketsPage viewMode="resolved" />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'support/dashboard',
        element: (
          <ProtectedRoute permission={PERMISSIONS.SUPPORT_VIEW}>
            <LazyRoute label="Loading support dashboard...">
              <DashboardPage />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'support/reports',
        element: (
          <ProtectedRoute permission={PERMISSIONS.SUPPORT_VIEW}>
            <LazyRoute label="Loading support reports...">
              <SupportReportsPage />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'support/emergency-contact-requests',
        element: (
          <ProtectedRoute>
            <LazyRoute label="Loading emergency contact requests...">
              <EmergencyContactRequestsPage scope="support" />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'emergency-contact-requests',
        element: (
          <ProtectedRoute>
            <LazyRoute label="Loading emergency contact governance...">
              <EmergencyContactRequestsPage scope="super-admin" />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'reports',
        element: (
          <ProtectedRoute permission={PERMISSIONS.REPORTS_VIEW}>
            <LazyRoute label="Loading reporting intelligence...">
              <ReportsDashboardPage />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'configuration',
        element: (
          <ProtectedRoute>
            <LazyRoute label="Loading configuration masters...">
              <ConfigurationMastersPage />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      {
        path: 'audit',
        element: (
          <ProtectedRoute permission={PERMISSIONS.AUDIT_VIEW}>
            <LazyRoute label="Loading authoritative audit trail...">
              <AuditTrailPage />
            </LazyRoute>
          </ProtectedRoute>
        ),
      },
      { path: '*', element: <NotFoundView /> },
    ],
  },

  // Global 404 Fallback
  { path: '*', element: <NotFoundView /> },
];

export const router = createBrowserRouter(routes);
