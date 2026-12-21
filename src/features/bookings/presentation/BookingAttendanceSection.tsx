import React, { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, CheckCircle2, ClipboardCheck, Plus, X } from 'lucide-react';
import { bookingRepository } from '../data/bookingRepository';
import { BackendAttendanceStatus } from '../domain/types';
import { StatusBadge } from '../../../shared/components/StatusBadge/StatusBadge';
import { LoadingSpinner } from '../../../shared/components/LoadingSpinner/LoadingSpinner';
import { formatDateIST, formatDateTimeIST } from '../../../shared/formatters/dateTime';
import {
  ATTENDANCE_STATUS_OPTIONS,
  formatAttendanceTimestamp,
  formatBookingReference,
  formatRecordedBy,
  generateIdempotencyKey,
  getCurrentISTMonth,
  getTodayISTDate,
} from '../../attendance/utils/attendanceHelpers';

interface BookingAttendanceSectionProps {
  bookingId: string;
  canViewAttendance: boolean;
  canManageAttendance: boolean;
  customerName?: string | null;
  workerName?: string | null;
  serviceCategory?: string | null;
  bookingStatus?: string | null;
}

export const BookingAttendanceSection: React.FC<BookingAttendanceSectionProps> = ({
  bookingId,
  canViewAttendance,
  canManageAttendance,
  customerName,
  workerName,
  serviceCategory,
  bookingStatus,
}) => {
  const queryClient = useQueryClient();
  const [selectedMonth, setSelectedMonth] = useState(() => getCurrentISTMonth());
  const [isRecording, setIsRecording] = useState(false);

  const [date, setDate] = useState(() => getTodayISTDate());
  const [status, setStatus] = useState<BackendAttendanceStatus>('PRESENT');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const submitLockRef = useRef(false);
  const idempotencyRef = useRef<{ signature: string; key: string } | null>(null);

  const {
    data: entries = [],
    isLoading: isEntriesLoading,
    isError: isEntriesError,
    refetch: refetchEntries,
  } = useQuery({
    queryKey: ['bookings', 'attendance', bookingId],
    queryFn: () => bookingRepository.getBookingAttendance?.(bookingId) ?? Promise.resolve([]),
    enabled: Boolean(bookingId) && canViewAttendance,
  });

  const { data: summary } = useQuery({
    queryKey: ['bookings', 'attendance', bookingId, 'summary', selectedMonth],
    queryFn: () =>
      bookingRepository.getBookingAttendanceSummary?.(bookingId, selectedMonth) ?? Promise.resolve(null),
    enabled: Boolean(bookingId) && Boolean(selectedMonth) && canViewAttendance,
  });

  const recordMutation = useMutation({
    mutationFn: async () => {
      if (!bookingRepository.recordBookingAttendance) return;
      setFormError(null);
      const todayIST = getTodayISTDate();
      if (!date) throw new Error('Service date is required.');
      if (date > todayIST) throw new Error(`Future attendance cannot be recorded (latest: ${todayIST}).`);
      if (status === 'EXCEPTION' && note.trim().length < 2) {
        throw new Error('A note is required when recording an EXCEPTION attendance status.');
      }
      if (note.trim().length > 500) {
        throw new Error('Operational note must be 500 characters or fewer.');
      }
      const sig = `${bookingId}|${date}|${status}|${note.trim()}`;
      if (!idempotencyRef.current || idempotencyRef.current.signature !== sig) {
        idempotencyRef.current = { signature: sig, key: generateIdempotencyKey() };
      }
      await bookingRepository.recordBookingAttendance(bookingId, {
        date,
        status,
        note: note.trim() || undefined,
        idempotencyKey: idempotencyRef.current.key,
      });
      idempotencyRef.current = null;
    },
    onSuccess: async () => {
      setIsRecording(false);
      setNote('');
      await Promise.all([
        refetchEntries(),
        queryClient.invalidateQueries({ queryKey: ['bookings', 'attendance', bookingId] }),
        queryClient.invalidateQueries({ queryKey: ['attendance'] }),
      ]);
    },
    onError: (err: unknown) => {
      setFormError(err instanceof Error ? err.message : 'Failed to record attendance.');
    },
    onSettled: () => {
      submitLockRef.current = false;
    },
  });

  if (!canViewAttendance) return null;

  const openRecordForm = (e?: { stopPropagation?: () => void }) => {
    e?.stopPropagation?.();
    if (isRecording || recordMutation.isPending) return;
    setFormError(null);
    setDate(getTodayISTDate());
    setStatus('PRESENT');
    setNote('');
    idempotencyRef.current = null;
    setIsRecording(true);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <h3 style={{ fontSize: '16px', fontWeight: 700, color: '#0f172a', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ClipboardCheck size={17} color="#0284c7" />
            <span>Service Attendance &amp; Daily Logs</span>
          </h3>
          <p style={{ fontSize: '13px', color: '#64748b', margin: '2px 0 0 0' }}>
            Monthly attendance summary, check-in/out timestamps, and audit history
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <label style={{ fontSize: '11px', fontWeight: 600, color: '#475569' }}>
            Month:
            <input
              type="month"
              aria-label="Attendance Month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              style={{
                marginLeft: '6px',
                padding: '4px 8px',
                borderRadius: '6px',
                border: '1px solid #cbd5e1',
                fontSize: '12px',
              }}
            />
          </label>

          {canManageAttendance && !isRecording && (
            <button
              type="button"
              onClick={(e) => openRecordForm(e)}
              data-testid="booking-record-attendance-btn"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 12px',
                borderRadius: '6px',
                border: 'none',
                backgroundColor: '#0284c7',
                color: '#ffffff',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              <Plus size={14} />
              <span>Record Attendance</span>
            </button>
          )}
        </div>
      </div>

      {/* Monthly Summary Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: '10px' }}>
        {[
          { label: 'Recorded', value: summary?.recorded ?? entries.length, color: '#0f172a', bg: '#f8fafc' },
          { label: 'Present', value: summary?.presentDays ?? entries.filter((e) => e.status === 'PRESENT').length, color: '#15803d', bg: '#f0fdf4' },
          { label: 'Absent', value: summary?.absentDays ?? entries.filter((e) => e.status === 'ABSENT').length, color: '#b91c1c', bg: '#fef2f2' },
          { label: 'Late', value: summary?.lateDays ?? entries.filter((e) => e.status === 'LATE').length, color: '#b45309', bg: '#fffbeb' },
          { label: 'Leave', value: summary?.leaveDays ?? entries.filter((e) => e.status === 'LEAVE').length, color: '#475569', bg: '#f8fafc' },
          { label: 'Exceptions', value: summary?.exceptionDays ?? entries.filter((e) => e.status === 'EXCEPTION').length, color: '#0369a1', bg: '#f0f9ff' },
        ].map((stat) => (
          <div
            key={stat.label}
            style={{
              padding: '10px 12px',
              borderRadius: '8px',
              backgroundColor: stat.bg,
              border: '1px solid #e2e8f0',
            }}
          >
            <div style={{ fontSize: '11px', fontWeight: 600, color: '#64748b' }}>{stat.label}</div>
            <div style={{ fontSize: '18px', fontWeight: 800, color: stat.color, marginTop: '2px' }}>{stat.value}</div>
          </div>
        ))}
      </div>

      {/* Inline Record Form */}
      {isRecording && canManageAttendance && (
        <div
          data-testid="booking-attendance-form"
          onClick={(e) => e.stopPropagation()}
          style={{
            padding: '16px',
            borderRadius: '10px',
            backgroundColor: '#ffffff',
            border: '1px solid #cbd5e1',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <strong style={{ fontSize: '13px', color: '#0f172a' }}>
              Record Daily Attendance
            </strong>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsRecording(false);
                  setFormError(null);
                }}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}
                aria-label="Close attendance form"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          <div
            data-testid="booking-attendance-context"
            style={{
              padding: '8px 10px',
              borderRadius: '6px',
              backgroundColor: '#f8fafc',
              border: '1px solid #e2e8f0',
              fontSize: '11px',
              color: '#475569',
              display: 'flex',
              flexWrap: 'wrap',
              gap: '6px 14px',
            }}
          >
            <span>
              Booking: <strong style={{ fontFamily: 'monospace', color: '#0f172a' }}>{formatBookingReference(bookingId)}</strong>
            </span>
            {customerName && (
              <span>
                Customer: <strong style={{ color: '#0f172a' }}>{customerName}</strong>
              </span>
            )}
            {workerName && (
              <span>
                Worker: <strong style={{ color: '#0f172a' }}>{workerName}</strong>
              </span>
            )}
            {serviceCategory && (
              <span>
                Service: <strong style={{ color: '#0f172a' }}>{serviceCategory}</strong>
              </span>
            )}
            {bookingStatus && (
              <span>
                Status: <strong style={{ color: '#0f172a' }}>{bookingStatus.replace(/_/g, ' ')}</strong>
              </span>
            )}
          </div>

          {formError && (
            <div style={{ padding: '8px 12px', borderRadius: '6px', backgroundColor: '#fef2f2', color: '#b91c1c', fontSize: '12px', fontWeight: 600 }}>
              {formError}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: '#475569', marginBottom: '3px' }}>
                Service Date
              </label>
              <input
                type="date"
                aria-label="Attendance Date"
                value={date}
                max={getTodayISTDate()}
                onChange={(e) => setDate(e.target.value)}
                style={{ width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: '#475569', marginBottom: '3px' }}>
                Status
              </label>
              <select
                aria-label="Attendance Status"
                value={status}
                onChange={(e) => setStatus(e.target.value as BackendAttendanceStatus)}
                style={{ width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px' }}
              >
                {ATTENDANCE_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '11px', fontWeight: 600, color: '#475569', marginBottom: '3px' }}>
              Note {status === 'EXCEPTION' ? '(Required for Exception)' : '(Optional)'}
            </label>
            <input
              type="text"
              aria-label="Attendance Note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Shift or arrival note..."
              style={{ width: '100%', padding: '6px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', fontSize: '12px' }}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsRecording(false);
                setFormError(null);
              }}
              disabled={recordMutation.isPending}
              style={{
                padding: '6px 12px',
                borderRadius: '6px',
                border: '1px solid #cbd5e1',
                backgroundColor: '#ffffff',
                color: '#334155',
                fontSize: '12px',
                fontWeight: 600,
                cursor: recordMutation.isPending ? 'not-allowed' : 'pointer',
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                if (submitLockRef.current || recordMutation.isPending) return;
                submitLockRef.current = true;
                recordMutation.mutate();
              }}
              disabled={recordMutation.isPending}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '6px 14px',
                borderRadius: '6px',
                border: 'none',
                backgroundColor: '#16a34a',
                color: '#ffffff',
                fontSize: '12px',
                fontWeight: 700,
                cursor: recordMutation.isPending ? 'not-allowed' : 'pointer',
              }}
            >
              <CheckCircle2 size={14} />
              <span>{recordMutation.isPending ? 'Saving...' : 'Save Attendance'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Entries List */}
      <div style={{ backgroundColor: '#ffffff', borderRadius: '10px', border: '1px solid #e2e8f0', padding: '16px' }}>
        {isEntriesLoading ? (
          <LoadingSpinner message="Loading attendance logs..." />
        ) : isEntriesError ? (
          <div style={{ fontSize: '12px', color: '#b91c1c' }}>Unable to load attendance logs.</div>
        ) : entries.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '28px 16px', color: '#64748b', fontSize: '13px' }}>
            <Calendar size={28} color="#94a3b8" style={{ margin: '0 auto 8px', display: 'block' }} />
            <div style={{ fontWeight: 600, color: '#334155', marginBottom: '3px' }}>
              No attendance logs recorded for this booking yet ({selectedMonth}).
            </div>
            <div style={{ fontSize: '11px', color: '#64748b' }}>
              Daily attendance logs marked by workers or verified by administrators will appear here.
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {entries.map((entry) => (
              <div
                key={entry.id}
                style={{
                  padding: '12px 14px',
                  borderRadius: '8px',
                  backgroundColor: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: '12px',
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '13px', color: '#0f172a' }}>{formatDateIST(entry.date)}</strong>
                    <StatusBadge status={entry.status} />
                    {(entry.checkInTime || entry.checkOutTime) && (
                      <span style={{ fontSize: '11px', color: '#475569' }}>
                        {formatAttendanceTimestamp(entry.checkInTime)} –{' '}
                        {formatAttendanceTimestamp(entry.checkOutTime)}
                      </span>
                    )}
                    {(entry.markedByRole || entry.recordedByAdminRole || (entry.history && entry.history.length > 0)) && (
                      <span style={{ fontSize: '11px', color: '#64748b' }}>By: {formatRecordedBy(entry)}</span>
                    )}
                  </div>
                  {entry.note && (
                    <div style={{ fontSize: '12px', color: '#475569', marginTop: '4px' }}>{entry.note}</div>
                  )}
                  {entry.history && entry.history.length > 0 && (
                    <div style={{ marginTop: '6px', paddingLeft: '8px', borderLeft: '2px solid #cbd5e1', fontSize: '11px', color: '#64748b' }}>
                      {entry.history.map((h) => (
                        <div key={h.id}>
                          {h.previousStatus ? `${h.previousStatus} → ` : ''}
                          <strong>{h.newStatus}</strong>
                          {h.reason ? ` (${h.reason})` : ''}
                          {h.actorKind ? ` · ${h.actorKind}` : ''}
                          {h.changedAt ? ` · ${formatDateTimeIST(h.changedAt)}` : ''}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
