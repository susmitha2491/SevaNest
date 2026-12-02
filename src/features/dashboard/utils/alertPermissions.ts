import { hasPermission, PERMISSIONS } from '../../../core/rbac/permissions';
import { OperationalAlertItem } from '../domain/types';

/**
 * Identifies support/ticket-scoped operational alerts case-insensitively
 * across `type` and `entityType` fields.
 */
export function isSupportAlert(item: Pick<OperationalAlertItem, 'type' | 'entityType'>): boolean {
  const typeUpper = String(item.type || '').trim().toUpperCase();
  const entityLower = String(item.entityType || '').trim().toLowerCase();
  return (
    typeUpper === 'SUPPORT_SLA_BREACH' ||
    typeUpper.startsWith('SUPPORT_') ||
    typeUpper.includes('TICKET') ||
    entityLower.includes('ticket') ||
    entityLower === 'support'
  );
}

/**
 * Evaluates whether a user with server-issued permissions can resolve a given operational alert.
 * - Support/ticket alerts require `support.manage` (not generic `alert.manage`).
 * - Unknown or missing alert categories are denied by default.
 * - All other operational alerts require `alert.manage`.
 */
export function canResolveOperationalAlert(
  userPermissions: string[] | undefined,
  item: Pick<OperationalAlertItem, 'type' | 'entityType' | 'status'> | null | undefined
): boolean {
  if (!item || item.status === 'RESOLVED') return false;
  const typeUpper = String(item.type || '').trim().toUpperCase();
  if (!typeUpper || typeUpper === 'UNKNOWN') return false;

  if (isSupportAlert(item)) {
    return hasPermission(userPermissions, PERMISSIONS.SUPPORT_MANAGE);
  }
  return hasPermission(userPermissions, PERMISSIONS.ALERT_MANAGE);
}

/** Returns a clear authorization error message when alert resolution is denied. */
export function getResolveAlertDeniedMessage(
  item: Pick<OperationalAlertItem, 'type' | 'entityType'> | null | undefined
): string {
  if (item && isSupportAlert(item)) {
    return 'Support ticket alert resolution is restricted to authorized Support Admin / Executive roles (support.manage).';
  }
  return 'You do not have permission to resolve this operational alert.';
}
