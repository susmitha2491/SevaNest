import ExcelJS from 'exceljs';
import type { Alignment, Border, Borders, Fill, Font, Row, Workbook as ExcelWorkbook, Worksheet } from 'exceljs';
import { formatExportDateTimeIST } from '../../../shared/formatters/dateTime';
import { parseCellValue } from '../../reports/utils/reportExportGenerator';
import { getTodayISTDateString } from '../../reports/data/reportRepository';
import {
  SupportReportFilters,
  SupportReportTableSection,
  SupportReportsBundle,
  resolveSupportReportDateRange,
} from '../domain/supportReports';

const THEME = {
  brandNavy: 'FF1E3A8A',
  brandNavyDark: 'FF172554',
  surfaceSubtitle: 'FFF8FAFC',
  surfaceMeta: 'FFF1F5F9',
  surfaceKpiHeader: 'FFE2E8F0',
  surfaceZebra: 'FFF8FAFC',
  surfaceWhite: 'FFFFFFFF',
  surfaceNotesHeader: 'FFF1F5F9',
  surfaceNotesBody: 'FFFAFAFA',
  borderLight: 'FFE2E8F0',
  borderMedium: 'FFCBD5E1',
  textPrimary: 'FF0F172A',
  textBody: 'FF1E293B',
  textSecondary: 'FF475569',
  textMuted: 'FF64748B',
  textDanger: 'FFB91C1C',
  textWarning: 'FFB45309',
} as const;

const THIN_LIGHT_BORDER: Partial<Borders> = {
  top: { style: 'thin', color: { argb: THEME.borderLight } },
  left: { style: 'thin', color: { argb: THEME.borderLight } },
  bottom: { style: 'thin', color: { argb: THEME.borderLight } },
  right: { style: 'thin', color: { argb: THEME.borderLight } },
};

const THIN_MEDIUM_BORDER: Partial<Borders> = {
  top: { style: 'thin', color: { argb: THEME.borderMedium } },
  left: { style: 'thin', color: { argb: THEME.borderMedium } },
  bottom: { style: 'thin', color: { argb: THEME.borderMedium } },
  right: { style: 'thin', color: { argb: THEME.borderMedium } },
};

const HEADER_BORDER: Partial<Borders> = {
  top: { style: 'thin', color: { argb: THEME.brandNavyDark } },
  left: { style: 'thin', color: { argb: THEME.brandNavyDark } },
  bottom: { style: 'medium', color: { argb: THEME.brandNavyDark } },
  right: { style: 'thin', color: { argb: THEME.brandNavyDark } },
};

function sanitizeSheetTitle(raw: string): string {
  return raw.replace(/[\\/?*[\]:]/g, '_').slice(0, 31) || 'Report';
}

function estimateWrappedLines(text: string, approxCharsPerLine: number): number {
  const safeChars = Math.max(8, Math.floor(approxCharsPerLine));
  if (!text) return 1;
  return text
    .split('\n')
    .reduce((sum, segment) => sum + Math.max(1, Math.ceil(segment.length / safeChars)), 0);
}

function getColumnWidthBounds(colHeader: string): { min: number; max: number } {
  const hLower = colHeader.toLowerCase();
  if (hLower === 'date (ist)') return { min: 16, max: 20 };
  if (hLower.includes('(ist)')) return { min: 29, max: 32 };
  if (hLower.includes('resolution summary')) return { min: 30, max: 52 };
  if (hLower === 'ticket id' || hLower.includes('user id')) return { min: 22, max: 38 };
  if (hLower.includes('booking reference')) return { min: 18, max: 24 };
  if (
    hLower.includes('service category') ||
    hLower.includes('complainant') ||
    hLower.includes('current owner') ||
    hLower.includes('backend status') ||
    hLower.includes('activity type') ||
    hLower.includes('sla outcome')
  ) {
    return { min: 18, max: 34 };
  }
  return { min: 14, max: 26 };
}

interface ParsedSupportCell {
  value: string | number | Date;
  numFmt?: string;
  alignment: 'left' | 'center' | 'right';
  isMonospace?: boolean;
  textColor?: string;
  bold?: boolean;
  italic?: boolean;
}

function parseSupportCellValue(header: string, rawVal: unknown): ParsedSupportCell {
  const base = parseCellValue(header, rawVal);
  const str = typeof base.value === 'string' ? base.value.trim() : '';

  if (str === '—') {
    return { ...base, alignment: 'center', textColor: THEME.textMuted };
  }

  if (str === 'Unavailable' || str === 'Not recorded') {
    return {
      ...base,
      alignment: str === 'Unavailable' ? 'center' : 'left',
      textColor: THEME.textMuted,
      italic: true,
    };
  }

  if (/^\d+(?:\.\d+)?\s*(?:hrs?|mins?)$/i.test(str)) {
    return { ...base, alignment: 'right' };
  }

  const upper = str.toUpperCase();
  if (upper === 'BREACHED' || upper === 'BREACHED PRIOR TO CLOSURE') {
    return { ...base, textColor: THEME.textDanger, bold: true };
  }
  if (upper === 'AT_RISK' || upper === 'AT RISK') {
    return { ...base, textColor: THEME.textWarning, bold: true };
  }

  return base;
}

function buildMetaLine(filters: SupportReportFilters, generatedIst: string): string {
  const range = resolveSupportReportDateRange(filters);
  const periodLabel = range ? `${range.from} to ${range.to} (IST)` : 'All Recorded Tickets';

  const activeFilters: string[] = [];
  if (filters.category && filters.category !== 'ALL') activeFilters.push(`Category: ${filters.category}`);
  if (filters.complainantType && filters.complainantType !== 'ALL') {
    activeFilters.push(`Complainant: ${filters.complainantType}`);
  }
  if (filters.priority && filters.priority !== 'ALL') activeFilters.push(`Priority: ${filters.priority}`);

  const scopeLabel = activeFilters.length > 0 ? activeFilters.join('  |  ') : 'All Categories & Priorities';
  return `Reporting Period: ${periodLabel}  |  Scope: ${scopeLabel}  |  Generated (IST): ${generatedIst}`;
}

interface BannerBlockResult {
  descriptionRow: Row;
  metaRow: Row;
}

function styleMergedRowRange(
  worksheet: Worksheet,
  row: Row,
  startCol: number,
  endCol: number,
  options: {
    fill?: Fill;
    font?: Partial<Font>;
    alignment?: Partial<Alignment>;
    borderTop?: Partial<Border>;
    borderBottom?: Partial<Border>;
    height: number;
  }
): void {
  row.height = options.height;
  if (endCol > startCol) {
    worksheet.mergeCells(row.number, startCol, row.number, endCol);
  }
  for (let col = startCol; col <= endCol; col += 1) {
    const cell = row.getCell(col);
    if (options.fill) cell.fill = options.fill;
    if (options.font) cell.font = options.font;
    if (options.alignment) cell.alignment = options.alignment;
    const border: Partial<Borders> = {};
    if (options.borderTop) border.top = options.borderTop;
    if (options.borderBottom) border.bottom = options.borderBottom;
    if (col === startCol) border.left = { style: 'thin', color: { argb: THEME.borderMedium } };
    if (col === endCol) border.right = { style: 'thin', color: { argb: THEME.borderMedium } };
    if (Object.keys(border).length > 0) cell.border = border;
  }
}

function addTitleBlock(
  worksheet: Worksheet,
  title: string,
  description: string,
  filters: SupportReportFilters,
  generatedIst: string,
  spanCols: number
): BannerBlockResult {
  const titleRow = worksheet.addRow([title]);
  titleRow.height = 28;
  if (spanCols > 1) {
    worksheet.mergeCells(titleRow.number, 1, titleRow.number, spanCols);
  }
  for (let col = 1; col <= spanCols; col += 1) {
    const cell = titleRow.getCell(col);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.brandNavy } };
    cell.font = { name: 'Calibri', size: 13.5, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
  }

  const descriptionRow = worksheet.addRow([description]);
  styleMergedRowRange(worksheet, descriptionRow, 1, spanCols, {
    height: 22,
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.surfaceSubtitle } },
    font: { name: 'Calibri', size: 10, italic: true, color: { argb: THEME.textSecondary } },
    alignment: { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true },
    borderBottom: { style: 'thin', color: { argb: THEME.borderLight } },
  });

  const metaLine = buildMetaLine(filters, generatedIst);
  const metaRow = worksheet.addRow([metaLine]);
  styleMergedRowRange(worksheet, metaRow, 1, spanCols, {
    height: 20,
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.surfaceMeta } },
    font: { name: 'Calibri', size: 9.5, bold: true, color: { argb: THEME.textBody } },
    alignment: { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true },
    borderBottom: { style: 'thin', color: { argb: THEME.borderMedium } },
  });

  const spacer = worksheet.addRow([]);
  spacer.height = 10;

  return { descriptionRow, metaRow };
}

interface KpiSummaryTrack {
  seedWidths: number[];
  contextRows: Array<{ row: Row; text: string; startCol: number; endCol: number }>;
  labelRows: Array<{ row: Row; text: string }>;
}

function appendKpiSummary(
  worksheet: Worksheet,
  section: SupportReportTableSection,
  tableColCount: number
): KpiSummaryTrack {
  const seedWidths: number[] = [];
  const contextRows: Array<{ row: Row; text: string; startCol: number; endCol: number }> = [];
  const labelRows: Array<{ row: Row; text: string }> = [];

  if (section.metrics.length === 0) {
    return { seedWidths, contextRows, labelRows };
  }

  const hasContext = section.metrics.some((m) => Boolean(m.subtitle?.trim()));
  const contextEndCol = hasContext ? Math.max(3, Math.min(4, tableColCount)) : 2;

  const kpiHeader = worksheet.addRow(hasContext ? ['KPI Summary', 'Value', 'Context'] : ['KPI Summary', 'Value']);
  kpiHeader.height = 22;

  if (hasContext && contextEndCol > 3) {
    worksheet.mergeCells(kpiHeader.number, 3, kpiHeader.number, contextEndCol);
  }

  for (let col = 1; col <= contextEndCol; col += 1) {
    const cell = kpiHeader.getCell(col);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.surfaceKpiHeader } };
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: THEME.textBody } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: col === 2 ? 'right' : 'left',
      wrapText: true,
    };
    cell.border = THIN_MEDIUM_BORDER;
  }

  seedWidths[0] = 'KPI Summary'.length;
  seedWidths[1] = 'Value'.length;

  section.metrics.forEach((metric, idx) => {
    const subtitleText = metric.subtitle?.trim() || '';
    const rowValues = hasContext ? [metric.label, metric.value, subtitleText] : [metric.label, metric.value];
    const row = worksheet.addRow(rowValues);
    row.height = 20;

    if (hasContext && contextEndCol > 3) {
      worksheet.mergeCells(row.number, 3, row.number, contextEndCol);
    }

    const rowBg = idx % 2 === 1 ? THEME.surfaceZebra : THEME.surfaceWhite;
    const fill: Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowBg } };

    const labelCell = row.getCell(1);
    labelCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: THEME.textSecondary } };
    labelCell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    labelCell.fill = fill;
    labelCell.border = THIN_LIGHT_BORDER;

    const parsedVal = parseSupportCellValue(metric.label, metric.value);
    const valCell = row.getCell(2);
    valCell.value = parsedVal.value;
    if (parsedVal.numFmt) {
      valCell.numFmt = parsedVal.numFmt;
    }
    valCell.font = {
      name: 'Calibri',
      size: 10,
      bold: !parsedVal.italic,
      italic: Boolean(parsedVal.italic),
      color: { argb: parsedVal.textColor || THEME.textPrimary },
    };
    valCell.alignment = {
      vertical: 'middle',
      horizontal: parsedVal.alignment === 'left' ? 'right' : parsedVal.alignment,
      wrapText: true,
    };
    valCell.fill = fill;
    valCell.border = THIN_LIGHT_BORDER;

    if (hasContext) {
      for (let col = 3; col <= contextEndCol; col += 1) {
        const ctxCell = row.getCell(col);
        ctxCell.font = { name: 'Calibri', size: 9.5, color: { argb: THEME.textMuted } };
        ctxCell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
        ctxCell.fill = fill;
        ctxCell.border = {
          top: { style: 'thin', color: { argb: THEME.borderLight } },
          bottom: { style: 'thin', color: { argb: THEME.borderLight } },
          left: col === 3 ? { style: 'thin', color: { argb: THEME.borderLight } } : undefined,
          right: col === contextEndCol ? { style: 'thin', color: { argb: THEME.borderMedium } } : undefined,
        };
      }
      if (subtitleText) {
        contextRows.push({ row, text: subtitleText, startCol: 3, endCol: contextEndCol });
      }
    } else {
      valCell.border = {
        ...THIN_LIGHT_BORDER,
        right: { style: 'thin', color: { argb: THEME.borderMedium } },
      };
    }

    labelCell.border = {
      ...THIN_LIGHT_BORDER,
      left: { style: 'thin', color: { argb: THEME.borderMedium } },
    };

    labelRows.push({ row, text: metric.label });
    seedWidths[0] = Math.max(seedWidths[0] ?? 0, metric.label.length + 2);
    seedWidths[1] = Math.max(seedWidths[1] ?? 0, String(metric.value ?? '').length + 4);
  });

  const spacer = worksheet.addRow([]);
  spacer.height = 10;

  return { seedWidths, contextRows, labelRows };
}

interface AppendTableResult {
  headerStartRow: number;
  colWidths: number[];
}

function appendDataTable(
  worksheet: Worksheet,
  columns: string[],
  rows: Array<Record<string, string | number>>,
  seedWidths: number[] = []
): AppendTableResult {
  const maxContentLen = columns.map((c, idx) => Math.max(c.length + 3, seedWidths[idx] ?? 12));
  const headerStartRow = worksheet.rowCount + 1;

  const headerRow = worksheet.addRow(columns);
  headerRow.height = 28;
  headerRow.eachCell((cell, colNumber) => {
    cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.brandNavy } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = HEADER_BORDER;
    const hLen = (columns[colNumber - 1]?.length || 10) + 4;
    if (hLen > maxContentLen[colNumber - 1]) {
      maxContentLen[colNumber - 1] = hLen;
    }
  });

  const rowRecords: Array<{ row: Row; texts: string[] }> = [];

  if (rows.length === 0) {
    const emptyRow = worksheet.addRow(['No records match the selected filters for this report section.']);
    emptyRow.height = 24;
    if (columns.length > 1) {
      worksheet.mergeCells(emptyRow.number, 1, emptyRow.number, columns.length);
    }
    for (let c = 1; c <= columns.length; c += 1) {
      const cell = emptyRow.getCell(c);
      cell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: THEME.textMuted } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.surfaceZebra } };
      cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      cell.border = THIN_LIGHT_BORDER;
    }
  } else {
    rows.forEach((rowObj, rowIdx) => {
      const dataRow = worksheet.addRow(columns.map((c) => rowObj[c] ?? ''));
      const bg = rowIdx % 2 === 1 ? THEME.surfaceZebra : THEME.surfaceWhite;
      const cellTexts: string[] = [];

      columns.forEach((col, colIdx) => {
        const cell = dataRow.getCell(colIdx + 1);
        const parsed = parseSupportCellValue(col, rowObj[col]);
        cell.value = parsed.value;
        if (parsed.numFmt) {
          cell.numFmt = parsed.numFmt;
        }
        cell.font = {
          name: parsed.isMonospace ? 'Consolas' : 'Calibri',
          size: parsed.isMonospace ? 9.5 : 10,
          bold: Boolean(parsed.bold),
          italic: Boolean(parsed.italic),
          color: { argb: parsed.textColor || THEME.textBody },
        };
        cell.alignment = { vertical: 'middle', horizontal: parsed.alignment, wrapText: true };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
        cell.border = THIN_LIGHT_BORDER;

        const rawStr = String(rowObj[col] ?? '');
        cellTexts.push(rawStr);
        const measuredLen = Math.max(
          rawStr.length + 3,
          parsed.numFmt === 'yyyy-mm-dd' ? 14 : 0
        );
        if (measuredLen > maxContentLen[colIdx]) {
          maxContentLen[colIdx] = measuredLen;
        }
      });

      rowRecords.push({ row: dataRow, texts: cellTexts });
    });

    worksheet.autoFilter = {
      from: { row: headerStartRow, column: 1 },
      to: { row: headerStartRow + rows.length, column: columns.length },
    };
  }

  const finalWidths = columns.map((col, idx) => {
    const bounds = getColumnWidthBounds(col);
    const computed = Math.min(bounds.max, Math.max(bounds.min, maxContentLen[idx]));
    worksheet.getColumn(idx + 1).width = computed;
    return computed;
  });

  // Compute wrapped row heights cleanly once final column widths are assigned
  for (const record of rowRecords) {
    let maxLines = 1;
    record.texts.forEach((txt, colIdx) => {
      const colW = finalWidths[colIdx] ?? 16;
      const lines = estimateWrappedLines(txt, colW - 3);
      if (lines > maxLines) maxLines = lines;
    });
    record.row.height = Math.max(21, maxLines * 14.5 + 7);
  }

  return { headerStartRow, colWidths: finalWidths };
}

function appendNotesSection(
  worksheet: Worksheet,
  note: string,
  spanCols: number,
  colWidths: number[]
): void {
  const spacer = worksheet.addRow([]);
  spacer.height = 10;

  const totalCharWidth = colWidths.slice(0, spanCols).reduce((sum, w) => sum + w, 0);

  const notesHeader = worksheet.addRow(['Notes & Data Coverage Disclosures']);
  styleMergedRowRange(worksheet, notesHeader, 1, spanCols, {
    height: 20,
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.surfaceNotesHeader } },
    font: { name: 'Calibri', size: 9.5, bold: true, color: { argb: THEME.textBody } },
    alignment: { vertical: 'middle', horizontal: 'left', indent: 1 },
    borderTop: { style: 'thin', color: { argb: THEME.borderMedium } },
    borderBottom: { style: 'thin', color: { argb: THEME.borderLight } },
  });

  const noteLines = estimateWrappedLines(note, Math.max(40, totalCharWidth - 4));
  const notesBody = worksheet.addRow([note]);
  styleMergedRowRange(worksheet, notesBody, 1, spanCols, {
    height: Math.max(22, noteLines * 13.5 + 8),
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: THEME.surfaceNotesBody } },
    font: { name: 'Calibri', size: 9.5, color: { argb: THEME.textSecondary } },
    alignment: { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true },
    borderBottom: { style: 'thin', color: { argb: THEME.borderMedium } },
  });
}

function applyWorksheetPrintAndViewSettings(
  worksheet: Worksheet,
  colCount: number,
  headerStartRow: number
): void {
  worksheet.views = [
    {
      state: 'frozen',
      xSplit: 0,
      ySplit: headerStartRow,
      showGridLines: true,
    },
  ];

  worksheet.pageSetup = {
    paperSize: 9, // A4
    orientation: colCount >= 5 ? 'landscape' : 'portrait',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    horizontalCentered: true,
    printTitlesRow: `${headerStartRow}:${headerStartRow}`,
    margins: {
      left: 0.4,
      right: 0.4,
      top: 0.5,
      bottom: 0.5,
      header: 0.25,
      footer: 0.25,
    },
  };
}

function buildStyledTableSheet(
  workbook: ExcelWorkbook,
  options: {
    sheetTitle: string;
    bannerTitle: string;
    description: string;
    filters: SupportReportFilters;
    generatedIst: string;
    columns: string[];
    rows: Array<Record<string, string | number>>;
    sectionForKpi?: SupportReportTableSection;
    unavailableNote?: string;
  }
): void {
  const worksheet = workbook.addWorksheet(sanitizeSheetTitle(options.sheetTitle), {
    views: [{ showGridLines: true }],
  });

  const tableColCount = Math.max(1, options.columns.length);
  const bannerSpan = Math.max(tableColCount, 4);

  const bannerRows = addTitleBlock(
    worksheet,
    options.bannerTitle,
    options.description,
    options.filters,
    options.generatedIst,
    bannerSpan
  );

  const kpiTrack = options.sectionForKpi
    ? appendKpiSummary(worksheet, options.sectionForKpi, tableColCount)
    : { seedWidths: [], contextRows: [], labelRows: [] };

  const { headerStartRow, colWidths } = appendDataTable(
    worksheet,
    options.columns,
    options.rows,
    kpiTrack.seedWidths
  );

  // Ensure any banner/KPI text exceeding combined span widths adjusts row height neatly
  const bannerTotalChars = Array.from({ length: bannerSpan }, (_, idx) => colWidths[idx] ?? 16).reduce(
    (s, w) => s + w,
    0
  );
  const descLines = estimateWrappedLines(options.description, bannerTotalChars - 4);
  bannerRows.descriptionRow.height = Math.max(22, descLines * 14 + 8);
  const metaText = String(bannerRows.metaRow.getCell(1).value || '');
  bannerRows.metaRow.height = Math.max(20, estimateWrappedLines(metaText, bannerTotalChars - 4) * 13.5 + 7);

  for (const labelEntry of kpiTrack.labelRows) {
    const lLines = estimateWrappedLines(labelEntry.text, (colWidths[0] ?? 16) - 2);
    if (lLines > 1) {
      labelEntry.row.height = Math.max(labelEntry.row.height || 20, lLines * 14 + 6);
    }
  }

  for (const ctxEntry of kpiTrack.contextRows) {
    const spanChars = Array.from(
      { length: ctxEntry.endCol - ctxEntry.startCol + 1 },
      (_, offset) => colWidths[ctxEntry.startCol - 1 + offset] ?? 16
    ).reduce((s, w) => s + w, 0);
    const ctxLines = estimateWrappedLines(ctxEntry.text, spanChars - 2);
    if (ctxLines > 1) {
      ctxEntry.row.height = Math.max(ctxEntry.row.height || 20, ctxLines * 13.5 + 6);
    }
  }

  if (options.unavailableNote) {
    appendNotesSection(worksheet, options.unavailableNote, bannerSpan, colWidths);
  }

  applyWorksheetPrintAndViewSettings(worksheet, tableColCount, headerStartRow);
}

function populateSectionSheet(
  workbook: ExcelWorkbook,
  section: SupportReportTableSection,
  filters: SupportReportFilters,
  includeDetailSheet: boolean,
  generatedIst: string
): void {
  buildStyledTableSheet(workbook, {
    sheetTitle: section.sheetName,
    bannerTitle: `SevaNest Support Reports — ${section.title}`,
    description: section.description,
    filters,
    generatedIst,
    columns: section.columns,
    rows: section.rows,
    sectionForKpi: section,
    unavailableNote: section.unavailableNote,
  });

  if (
    includeDetailSheet &&
    section.detailColumns &&
    section.detailColumns.length > 0 &&
    section.detailRows
  ) {
    buildStyledTableSheet(workbook, {
      sheetTitle: section.detailTitle || `${section.title} Register`,
      bannerTitle: `SevaNest Support Reports — ${section.title}: ${section.detailTitle || 'Detailed Records'}`,
      description: `Detailed ticket-level records supporting ${section.title}.`,
      filters,
      generatedIst,
      columns: section.detailColumns,
      rows: section.detailRows,
    });
  }
}

export function getSupportReportExcelFilename(sectionId?: string): string {
  const dateStr = getTodayISTDateString();
  if (!sectionId || sectionId === 'all') {
    return `SevaNest_Support_Reports_${dateStr}.xlsx`;
  }
  const slug = sectionId.replace(/[^a-zA-Z0-9_-]+/g, '_');
  return `SevaNest_Support_${slug}_Report_${dateStr}.xlsx`;
}

export async function generateSupportSectionExcelBuffer(
  section: SupportReportTableSection,
  filters: SupportReportFilters
): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SevaNest Support Portal';
  workbook.lastModifiedBy = 'SevaNest Support Portal';
  workbook.created = new Date();
  workbook.modified = new Date();

  const generatedIst = formatExportDateTimeIST(new Date());
  populateSectionSheet(workbook, section, filters, true, generatedIst);

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

export async function generateAllSupportReportsExcelBuffer(
  bundle: SupportReportsBundle,
  filters: SupportReportFilters
): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SevaNest Support Portal';
  workbook.lastModifiedBy = 'SevaNest Support Portal';
  workbook.created = new Date();
  workbook.modified = new Date();

  const generatedIst = formatExportDateTimeIST(new Date());

  for (const section of bundle.sections) {
    populateSectionSheet(workbook, section, filters, false, generatedIst);
  }

  // Append full Ticket Register as a consolidated detail sheet
  const registerCols = bundle.statusReport.detailColumns || [];
  const registerRows = bundle.statusReport.detailRows || [];
  if (registerCols.length > 0) {
    buildStyledTableSheet(workbook, {
      sheetTitle: 'Tickets Register',
      bannerTitle: 'SevaNest Support Reports — Consolidated Tickets Register',
      description: 'Complete list of support tickets matching the selected reporting period and scope.',
      filters,
      generatedIst,
      columns: registerCols,
      rows: registerRows,
    });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}
