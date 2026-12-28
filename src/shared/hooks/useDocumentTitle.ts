import { useEffect } from 'react';

const APP_TITLE_SUFFIX = 'SevaNest Admin';

const EXACT_ROUTE_TITLES: Record<string, string> = {
  '/': 'Sign In',
  '/auth': 'Sign In',
  '/auth/login': 'Sign In',
  '/dashboard': 'Dashboard',
  '/notifications': 'Notifications',
  '/alerts': 'Operational Alerts',
  '/customers': 'Customers',
  '/workers': 'Workers',
  '/verification': 'Verification',
  '/verification/document-review': 'Document Review',
  '/verification/check-status': 'Check Status',
  '/verification/my-reviews': 'My Reviews',
  '/verification/rechecks': 'Rechecks & Expiry',
  '/verification/corrections': 'Corrections Required',
  '/verification/history': 'Verification History',
  '/reviews-history': 'Verification History',
  '/verification/insights': 'Verification Insights',
  '/bookings': 'Bookings',
  '/attendance': 'Attendance & Daily Logs',
  '/ratings': 'Ratings & Reviews',
  '/replacements': 'Replacements',
  '/payments': 'Payments',
  '/support': 'Support',
  '/support/tickets': 'Support Tickets',
  '/support/my-tickets': 'My Assigned Tickets',
  '/support/escalated': 'Escalated Tickets',
  '/support/history': 'Support Resolution History',
  '/support/dashboard': 'Support Dashboard',
  '/support/reports': 'Support Reports',
  '/support/emergency-contact-requests': 'Emergency Contact Requests',
  '/emergency-contact-requests': 'Emergency Contact Requests',
  '/reports': 'Reports',
  '/configuration': 'Configuration',
  '/audit': 'Audit Trail',
  '/account': 'My Account',
};

export function resolveDocumentTitle(pathname: string): string {
  const normalized = pathname !== '/' ? pathname.replace(/\/+$/, '') : '/';
  const exact = EXACT_ROUTE_TITLES[normalized];
  if (exact) {
    return `${exact} | ${APP_TITLE_SUFFIX}`;
  }
  return `Page Not Found | ${APP_TITLE_SUFFIX}`;
}

/**
 * Sets `document.title` for the current route or screen view and keeps it synced
 * across client-side navigation, Back/Forward, and refresh.
 */
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = title;
    }
  }, [title]);
}
