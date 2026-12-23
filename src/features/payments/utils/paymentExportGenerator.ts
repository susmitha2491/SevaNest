import { PaymentTransaction } from '../domain/types';
import { formatExportDateTimeIST } from '../../../shared/formatters/dateTime';

export interface PaymentExportContext {
  search?: string;
  status?: string;
  feeType?: string;
  paymentMethod?: string;
  dateFrom?: string;
  dateTo?: string;
  filterDescription?: string;
  exportedBy?: string;
}

export function getPaymentsExportFilename(format: 'xlsx' | 'csv'): string {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10);
  return `SevaNest_Payments_Report_${dateStr}.${format}`;
}

const formatFeeLabel = (feeType: string): string => {
  switch (feeType) {
    case 'BOOKING_FEE':
      return 'Booking / Matching Fee';
    case 'PLACEMENT_FEE':
      return 'Placement Commission';
    case 'VERIFICATION_FEE':
      return 'Background Verification Fee';
    case 'REPLACEMENT_PLAN':
    case 'REPLACEMENT_PLAN_FEE':
      return 'Replacement Guarantee Plan';
    case 'SUBSCRIPTION':
    case 'SUBSCRIPTION_FEE':
      return 'Subscription / Membership';
    case 'CANCELLATION_FEE':
      return 'Cancellation Fee';
    default:
      return feeType.replace(/_/g, ' ');
  }
};

const formatStatusLabel = (status: string): string => {
  switch (status) {
    case 'SUCCEEDED':
    case 'PAID':
      return 'Paid';
    case 'FAILED':
    case 'PAYMENT_FAILED':
      return 'Payment Failed';
    case 'REFUND_PENDING':
      return 'Refund Pending';
    case 'REFUNDED':
      return 'Refunded';
    case 'REFUND_FAILED':
      return 'Refund Failed';
    case 'PENDING':
      return 'Pending';
    case 'CREATED':
      return 'Created';
    default:
      return status.replace(/_/g, ' ');
  }
};

/**
 * Builds an enterprise-grade Excel workbook (.xlsx) with styled title block,
 * financial totals, and typed columns for payment transactions.
 */
export async function generatePaymentsExcelBlob(
  transactions: PaymentTransaction[],
  context?: PaymentExportContext
): Promise<Blob> {
  const exceljsModule = await import('exceljs');
  const ExcelJS = exceljsModule.default || exceljsModule;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SevaNest Operations Portal';
  workbook.lastModifiedBy = 'SevaNest Operations Portal';
  workbook.created = new Date();
  workbook.modified = new Date();

  const worksheet = workbook.addWorksheet('Payments Ledger', {
    views: [{ showGridLines: true }],
  });

  // Title & Metadata block
  worksheet.addRow(['SevaNest Platform Financial Ledger & Collections Report']);
  worksheet.addRow(['Module: Operations Admin Financial Management & Payment Collections']);

  const nowIST = formatExportDateTimeIST(new Date().toISOString());
  worksheet.addRow([`Generated At: ${nowIST}`]);

  const activeStatus = context?.status && context.status !== 'ALL' ? formatStatusLabel(context.status) : 'All Statuses';
  const activeFee = context?.feeType && context.feeType !== 'ALL' ? formatFeeLabel(context.feeType) : 'All Fee Classifications';
  const activeMethod = context?.paymentMethod && context.paymentMethod !== 'ALL' ? context.paymentMethod.toUpperCase() : 'All Methods';
  const activeDate =
    context?.dateFrom || context?.dateTo
      ? `${context.dateFrom || 'Start'} to ${context.dateTo || 'Latest'}`
      : 'All Dates';
  const activeSearch = context?.search?.trim() ? `"${context.search.trim()}"` : 'None';
  worksheet.addRow([
    `Filter Scope: Status: ${activeStatus} | Fee: ${activeFee} | Method: ${activeMethod} | Dates (IST): ${activeDate} | Search: ${activeSearch}`,
  ]);

  const totalGrossSettled = transactions
    .filter(
      (t) =>
        t.status === 'PAID' ||
        t.status === 'SUCCEEDED' ||
        t.status === 'REFUNDED' ||
        t.status === 'REFUND_PENDING'
    )
    .reduce((acc, t) => acc + (t.amountINR || 0), 0);

  const totalRefundedAmount = transactions
    .filter((t) => t.status === 'REFUNDED')
    .reduce((acc, t) => acc + (t.refund?.refundAmountINR ?? t.amountINR ?? 0), 0);

  const totalPendingRefundsAmount = transactions
    .filter((t) => t.status === 'REFUND_PENDING')
    .reduce((acc, t) => acc + (t.refund?.refundAmountINR ?? t.amountINR ?? 0), 0);

  const totalNetCollections = Number((totalGrossSettled - totalRefundedAmount).toFixed(2));

  worksheet.addRow([
    `Total Records: ${transactions.length} | Gross Paid Value: ₹${totalGrossSettled.toFixed(2)} | Settled Refunds: ₹${totalRefundedAmount.toFixed(2)} | Net Collections: ₹${totalNetCollections.toFixed(2)} | Pending Refunds (Unsettled): ₹${totalPendingRefundsAmount.toFixed(2)}`,
  ]);

  // Blank row separator
  worksheet.addRow([]);

  // Title styling
  worksheet.getCell('A1').font = { size: 14, bold: true, color: { argb: 'FF1E3A8A' } };
  worksheet.getCell('A2').font = { size: 9, italic: true, color: { argb: 'FF475569' } };
  worksheet.getCell('A3').font = { size: 9, color: { argb: 'FF475569' } };
  worksheet.getCell('A4').font = { size: 9, color: { argb: 'FF475569' } };
  worksheet.getCell('A5').font = { size: 9, bold: true, color: { argb: 'FF0F172A' } };

  // Define Columns
  worksheet.columns = [
    { key: 'id', width: 38 },
    { key: 'bookingRef', width: 18 },
    { key: 'customerName', width: 26 },
    { key: 'customerPhone', width: 18 },
    { key: 'serviceCategory', width: 18 },
    { key: 'feeType', width: 28 },
    { key: 'amountINR', width: 16 },
    { key: 'currency', width: 12 },
    { key: 'paymentMethod', width: 18 },
    { key: 'status', width: 18 },
    { key: 'createdAt', width: 22 },
    { key: 'paidAt', width: 22 },
    { key: 'gatewayRef', width: 24 },
    { key: 'receiptNumber', width: 24 },
    { key: 'refundStatus', width: 18 },
    { key: 'refundAmountINR', width: 18 },
    { key: 'refundedAt', width: 22 },
  ];

  // Header Row (Row 7)
  const headers = [
    'Transaction ID',
    'Booking Reference',
    'Customer Name',
    'Customer Phone',
    'Service Category',
    'Fee Classification',
    'Amount (INR)',
    'Currency',
    'Payment Method',
    'Payment Status',
    'Created At (IST)',
    'Settled At (IST)',
    'Gateway Reference',
    'Receipt Number',
    'Refund Status',
    'Refund Amount (INR)',
    'Refund Settled At (IST)',
  ];

  const headerRow = worksheet.addRow(headers);
  headerRow.height = 24;

  headerRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1E3A8A' }, // Deep Navy
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
    };
  });

  // Data Rows
  for (const txn of transactions) {
    const resolvedRefundStatus = txn.refundStatus
      ? formatStatusLabel(txn.refundStatus)
      : txn.status === 'REFUNDED' || txn.status === 'REFUND_PENDING' || txn.status === 'REFUND_FAILED'
      ? formatStatusLabel(txn.status)
      : '—';
    const resolvedRefundAmount =
      txn.status === 'REFUNDED' || txn.status === 'REFUND_PENDING' || txn.status === 'REFUND_FAILED' || txn.refund
        ? txn.refund?.refundAmountINR ?? txn.amountINR
        : 0;
    const resolvedRefundedAt = txn.refundedAt || txn.refund?.refundedAt;

    const row = worksheet.addRow([
      txn.id,
      txn.bookingRef,
      txn.customerName,
      txn.customerPhoneMasked || '—',
      txn.serviceCategory,
      formatFeeLabel(txn.feeCode || txn.feeType),
      txn.amountINR,
      'INR',
      txn.paymentMethod || '—',
      formatStatusLabel(txn.status),
      formatExportDateTimeIST(txn.createdAt || txn.timestamp),
      txn.paidAt ? formatExportDateTimeIST(txn.paidAt) : '—',
      txn.gatewayRef && txn.gatewayRef !== 'N/A' ? txn.gatewayRef : '—',
      txn.receiptNumber || '—',
      resolvedRefundStatus,
      resolvedRefundAmount,
      resolvedRefundedAt ? formatExportDateTimeIST(resolvedRefundedAt) : '—',
    ]);

    row.height = 20;

    row.eachCell((cell, colNumber) => {
      cell.font = { size: 9 };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFF1F5F9' } },
        bottom: { style: 'thin', color: { argb: 'FFF1F5F9' } },
        left: { style: 'thin', color: { argb: 'FFF1F5F9' } },
        right: { style: 'thin', color: { argb: 'FFF1F5F9' } },
      };

      // Col 7 = Amount (INR), Col 16 = Refund Amount (INR)
      if (colNumber === 7 || colNumber === 16) {
        cell.numFmt = '₹#,##0.00';
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
      } else if (colNumber === 2 || colNumber === 8 || colNumber === 10 || colNumber === 15) {
        cell.alignment = { horizontal: 'center', vertical: 'middle' };
      } else {
        cell.alignment = { horizontal: 'left', vertical: 'middle' };
      }

      // Explicit string format for identifiers and phones to prevent scientific notation in Excel
      if (colNumber === 1 || colNumber === 2 || colNumber === 4 || colNumber === 13 || colNumber === 14) {
        cell.numFmt = '@';
      }
    });
  }

  // Reconciled Formula Summary Rows at bottom
  if (transactions.length > 0) {
    const firstDataRow = 8;
    const lastDataRow = firstDataRow + transactions.length - 1;
    const totalFailedAmount = transactions
      .filter((t) => t.status === 'PAYMENT_FAILED' || t.status === 'FAILED')
      .reduce((acc, t) => acc + (t.amountINR || 0), 0);

    const summaryRow = worksheet.addRow([
      'Total (Paid / Refunded Only)',
      '',
      '',
      '',
      '',
      '',
      {
        formula: `SUMIF(J${firstDataRow}:J${lastDataRow},"Paid",G${firstDataRow}:G${lastDataRow})+SUMIF(J${firstDataRow}:J${lastDataRow},"Refunded",G${firstDataRow}:G${lastDataRow})+SUMIF(J${firstDataRow}:J${lastDataRow},"Refund Pending",G${firstDataRow}:G${lastDataRow})`,
        result: Number(totalGrossSettled.toFixed(2)),
      },
      'INR',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      {
        formula: `SUMIF(J${firstDataRow}:J${lastDataRow},"Refunded",P${firstDataRow}:P${lastDataRow})`,
        result: Number(totalRefundedAmount.toFixed(2)),
      },
      '',
    ]);
    summaryRow.height = 22;
    summaryRow.eachCell((cell, colNumber) => {
      cell.font = { bold: true, size: 9 };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFF8FAFC' },
      };
      cell.border = {
        top: { style: 'double', color: { argb: 'FF94A3B8' } },
        bottom: { style: 'thin', color: { argb: 'FF94A3B8' } },
      };
      if (colNumber === 7 || colNumber === 16) {
        cell.numFmt = '₹#,##0.00';
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
      }
    });

    const netRow = worksheet.addRow([
      'Net Collections (Gross Paid - Settled Refunds)',
      '',
      '',
      '',
      '',
      '',
      {
        formula: `G${summaryRow.number}-P${summaryRow.number}`,
        result: totalNetCollections,
      },
      'INR',
      '',
      'Pending Refunds (Unsettled):',
      '',
      '',
      '',
      '',
      '',
      {
        formula: `SUMIF(J${firstDataRow}:J${lastDataRow},"Refund Pending",P${firstDataRow}:P${lastDataRow})`,
        result: Number(totalPendingRefundsAmount.toFixed(2)),
      },
      '',
    ]);
    netRow.height = 20;
    netRow.eachCell((cell, colNumber) => {
      cell.font = { bold: true, size: 9, color: { argb: 'FF0F172A' } };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFECFDF5' },
      };
      if (colNumber === 7 || colNumber === 16) {
        cell.numFmt = '₹#,##0.00';
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
      }
    });

    const failedRow = worksheet.addRow([
      'Failed Attempts (Not Collected — Excluded from Gross)',
      '',
      '',
      '',
      '',
      '',
      {
        formula: `SUMIF(J${firstDataRow}:J${lastDataRow},"Payment Failed",G${firstDataRow}:G${lastDataRow})`,
        result: Number(totalFailedAmount.toFixed(2)),
      },
      'INR',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
    ]);
    failedRow.height = 18;
    failedRow.eachCell((cell, colNumber) => {
      cell.font = { italic: true, size: 9, color: { argb: 'FF64748B' } };
      if (colNumber === 7) {
        cell.numFmt = '₹#,##0.00';
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
      }
    });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

/**
 * Builds a clean, professional CSV string with human-readable column headers
 * and uncorrupted numeric/text values.
 */
export function generatePaymentsCsvString(
  transactions: PaymentTransaction[],
  context?: PaymentExportContext
): string {
  const headers = [
    'Transaction ID',
    'Booking Reference',
    'Customer Name',
    'Customer Phone',
    'Service Category',
    'Fee Classification',
    'Amount (INR)',
    'Currency',
    'Payment Method',
    'Payment Status',
    'Transaction Date (IST)',
    'Settlement Date (IST)',
    'Gateway Reference',
    'Receipt Number',
    'Refund Status',
    'Refund Amount (INR)',
    'Refund Settled At (IST)',
  ];

  const escapeCsv = (val: unknown): string => {
    if (val === null || val === undefined) return '""';
    const s = String(val).replace(/"/g, '""');
    return `"${s}"`;
  };

  const rows: string[] = [];

  // Metadata comments in CSV
  const nowIST = formatExportDateTimeIST(new Date().toISOString());
  const totalGrossSettled = transactions
    .filter(
      (t) =>
        t.status === 'PAID' ||
        t.status === 'SUCCEEDED' ||
        t.status === 'REFUNDED' ||
        t.status === 'REFUND_PENDING'
    )
    .reduce((acc, t) => acc + (t.amountINR || 0), 0);
  const totalRefundedAmount = transactions
    .filter((t) => t.status === 'REFUNDED')
    .reduce((acc, t) => acc + (t.refund?.refundAmountINR ?? t.amountINR ?? 0), 0);
  const totalPendingRefundsAmount = transactions
    .filter((t) => t.status === 'REFUND_PENDING')
    .reduce((acc, t) => acc + (t.refund?.refundAmountINR ?? t.amountINR ?? 0), 0);
  const totalNetCollections = Number((totalGrossSettled - totalRefundedAmount).toFixed(2));

  rows.push(`# SevaNest Platform Financial Ledger & Collections Report`);
  rows.push(`# Generated At: ${nowIST}`);
  if (context?.status && context.status !== 'ALL') {
    rows.push(`# Status Filter: ${formatStatusLabel(context.status)}`);
  }
  if (context?.feeType && context.feeType !== 'ALL') {
    rows.push(`# Fee Classification: ${formatFeeLabel(context.feeType)}`);
  }
  if (context?.paymentMethod && context.paymentMethod !== 'ALL') {
    rows.push(`# Payment Method: ${context.paymentMethod.toUpperCase()}`);
  }
  if (context?.dateFrom || context?.dateTo) {
    rows.push(`# Date Range (IST): ${context.dateFrom || 'Start'} to ${context.dateTo || 'Latest'}`);
  }
  if (context?.search?.trim()) {
    rows.push(`# Search Filter: "${context.search.trim()}"`);
  }
  rows.push(
    `# Total Records Exported: ${transactions.length} | Gross Paid Value: ₹${totalGrossSettled.toFixed(2)} | Settled Refunds: ₹${totalRefundedAmount.toFixed(2)} | Net Collections: ₹${totalNetCollections.toFixed(2)} | Pending Refunds (Unsettled): ₹${totalPendingRefundsAmount.toFixed(2)}`
  );

  // Header row
  rows.push(headers.map(escapeCsv).join(','));

  // Data rows
  for (const txn of transactions) {
    const resolvedRefundStatus = txn.refundStatus
      ? formatStatusLabel(txn.refundStatus)
      : txn.status === 'REFUNDED' || txn.status === 'REFUND_PENDING' || txn.status === 'REFUND_FAILED'
      ? formatStatusLabel(txn.status)
      : '—';
    const resolvedRefundAmount =
      txn.status === 'REFUNDED' || txn.status === 'REFUND_PENDING' || txn.status === 'REFUND_FAILED' || txn.refund
        ? (txn.refund?.refundAmountINR ?? txn.amountINR).toFixed(2)
        : '0.00';
    const resolvedRefundedAt = txn.refundedAt || txn.refund?.refundedAt;

    const row = [
      txn.id,
      txn.bookingRef,
      txn.customerName,
      txn.customerPhoneMasked || '—',
      txn.serviceCategory,
      formatFeeLabel(txn.feeCode || txn.feeType),
      txn.amountINR.toFixed(2),
      'INR',
      txn.paymentMethod || '—',
      formatStatusLabel(txn.status),
      formatExportDateTimeIST(txn.createdAt || txn.timestamp),
      txn.paidAt ? formatExportDateTimeIST(txn.paidAt) : '—',
      txn.gatewayRef && txn.gatewayRef !== 'N/A' ? txn.gatewayRef : '—',
      txn.receiptNumber || '—',
      resolvedRefundStatus,
      resolvedRefundAmount,
      resolvedRefundedAt ? formatExportDateTimeIST(resolvedRefundedAt) : '—',
    ];

    rows.push(row.map(escapeCsv).join(','));
  }

  // Prepend UTF-8 BOM so Excel opens CSV without encoding errors
  return '\uFEFF' + rows.join('\r\n');
}

function parseCsvRows(rawCsv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let current = '';
  let inQuotes = false;

  const normalized = rawCsv.replace(/^\uFEFF/, '');
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    const next = normalized[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        current += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(current);
      current = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(current);
      rows.push(row);
      row = [];
      current = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(current);
      rows.push(row);
      row = [];
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.length > 0 || row.length > 0) {
    row.push(current);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

/**
 * Converts the raw backend CSV from GET /admin/payments-export
 * (which emits snake_case headers, minor units, and raw UTC 'Z' timestamps)
 * into a human-readable, IST-formatted, INR-converted administrator CSV export.
 */
export function formatBackendPaymentsCsvToAdminCsv(
  rawCsv: string,
  context?: PaymentExportContext
): string {
  const parsedRows = parseCsvRows(rawCsv);
  if (parsedRows.length === 0) return rawCsv;

  const rawHeaders = parsedRows[0].map((h) => h.trim().toLowerCase());
  const idxOf = (name: string) => rawHeaders.indexOf(name);

  const iPaymentId = idxOf('payment_id');
  if (iPaymentId < 0) {
    return rawCsv;
  }

  const iBookingId = idxOf('booking_id');
  const iStatus = idxOf('status');
  const iAmountMinor = idxOf('amount_minor');
  const iCurrency = idxOf('currency');
  const iReceipt = idxOf('receipt_number');
  const iOrderId = idxOf('provider_order_id');
  const iProviderPaymentId = idxOf('provider_payment_id');
  const iPaidAt = idxOf('paid_at');
  const iRefundStatus = idxOf('refund_status');
  const iRefundedAt = idxOf('refunded_at');
  const iCreatedAt = idxOf('created_at');

  const adminHeaders = [
    'Payment ID',
    'Booking ID',
    'Payment Status',
    'Amount (INR)',
    'Currency',
    'Receipt Number',
    'Provider Order ID',
    'Provider Payment ID',
    'Paid At (IST)',
    'Refund Status',
    'Refund Settled At (IST)',
    'Created At (IST)',
  ];

  const escapeCsv = (val: unknown): string => {
    if (val === null || val === undefined) return '""';
    const s = String(val).replace(/"/g, '""');
    return `"${s}"`;
  };

  const seenPaymentIds = new Set<string>();
  const dataLines: string[] = [];
  let totalRecords = 0;
  let totalGrossINR = 0;
  let totalSettledRefundINR = 0;
  let totalPendingRefundINR = 0;

  for (let r = 1; r < parsedRows.length; r += 1) {
    const cols = parsedRows[r];
    const paymentId = (cols[iPaymentId] || '').trim();
    if (!paymentId || seenPaymentIds.has(paymentId)) continue;
    seenPaymentIds.add(paymentId);

    const rawStatus = iStatus >= 0 ? (cols[iStatus] || '').trim().toUpperCase() : '';
    const amountMinor = iAmountMinor >= 0 ? Number(cols[iAmountMinor] || 0) : 0;
    const amountINR = Number.isFinite(amountMinor) ? amountMinor / 100 : 0;

    if (rawStatus === 'SUCCEEDED' || rawStatus === 'PAID' || rawStatus === 'REFUNDED' || rawStatus === 'REFUND_PENDING') {
      totalGrossINR += amountINR;
    }
    if (rawStatus === 'REFUNDED') {
      totalSettledRefundINR += amountINR;
    } else if (rawStatus === 'REFUND_PENDING') {
      totalPendingRefundINR += amountINR;
    }

    const rawPaidAt = iPaidAt >= 0 ? (cols[iPaidAt] || '').trim() : '';
    const rawRefundStatus = iRefundStatus >= 0 ? (cols[iRefundStatus] || '').trim() : '';
    const rawRefundedAt = iRefundedAt >= 0 ? (cols[iRefundedAt] || '').trim() : '';
    const rawCreatedAt = iCreatedAt >= 0 ? (cols[iCreatedAt] || '').trim() : '';

    totalRecords += 1;
    dataLines.push(
      [
        paymentId,
        iBookingId >= 0 ? (cols[iBookingId] || '').trim() || '—' : '—',
        rawStatus ? formatStatusLabel(rawStatus) : '—',
        amountINR.toFixed(2),
        iCurrency >= 0 ? (cols[iCurrency] || '').trim() || 'INR' : 'INR',
        iReceipt >= 0 ? (cols[iReceipt] || '').trim() || '—' : '—',
        iOrderId >= 0 ? (cols[iOrderId] || '').trim() || '—' : '—',
        iProviderPaymentId >= 0 ? (cols[iProviderPaymentId] || '').trim() || '—' : '—',
        rawPaidAt ? formatExportDateTimeIST(rawPaidAt) : '—',
        rawRefundStatus ? formatStatusLabel(rawRefundStatus.toUpperCase()) : '—',
        rawRefundedAt ? formatExportDateTimeIST(rawRefundedAt) : '—',
        rawCreatedAt ? formatExportDateTimeIST(rawCreatedAt) : '—',
      ]
        .map(escapeCsv)
        .join(',')
    );
  }

  const netCollectionsINR = Number((totalGrossINR - totalSettledRefundINR).toFixed(2));
  const nowIST = formatExportDateTimeIST(new Date().toISOString());
  const outRows: string[] = [
    '# SevaNest Authoritative Payments Reference CSV Export (Asia/Kolkata IST)',
    `# Generated At: ${nowIST}`,
  ];
  if (context?.dateFrom || context?.dateTo) {
    outRows.push(`# Date Range (IST): ${context.dateFrom || 'Start'} to ${context.dateTo || 'Latest'}`);
  }
  outRows.push(
    `# Total Records Exported: ${totalRecords} | Gross Paid Value: ₹${totalGrossINR.toFixed(2)} | Settled Refunds: ₹${totalSettledRefundINR.toFixed(2)} | Net Collections: ₹${netCollectionsINR.toFixed(2)} | Pending Refunds (Unsettled): ₹${totalPendingRefundINR.toFixed(2)}`
  );
  outRows.push(adminHeaders.map(escapeCsv).join(','));
  outRows.push(...dataLines);

  return '\uFEFF' + outRows.join('\r\n');
}
