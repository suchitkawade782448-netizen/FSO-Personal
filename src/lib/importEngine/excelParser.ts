import JSZip from 'jszip';
import { streamParseXlsxWorkbook, type ParsedWorksheet } from '@/lib/registerParser';
import { analyzeColumnMapping } from './columnMapper';
import { computeFileSha256 } from './fileHasher';
import { getRegisterImportConfig } from './registry';
import type {
  CellWarningNote,
  ParsedWorkbookAnalysis,
  RegisterType,
  SheetCandidate,
} from './types';

export const MAX_EXCEL_FILE_BYTES = 80 * 1024 * 1024; // 80 MB guard

export class ExcelValidationError extends Error {
  readonly code: 'INVALID_FORMAT' | 'UNSUPPORTED_XLS' | 'EMPTY_FILE' | 'FILE_TOO_LARGE' | 'CORRUPTED_ZIP';
  constructor(
    code: ExcelValidationError['code'],
    message: string
  ) {
    super(message);
    this.name = 'ExcelValidationError';
    this.code = code;
  }
}

export function getFileExtLower(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  return idx >= 0 ? fileName.slice(idx + 1).toLowerCase().trim() : '';
}

export function validateExcelFileMetaAndSignature(
  fileName: string,
  buffer: ArrayBuffer
): void {
  const ext = getFileExtLower(fileName);
  if (ext === 'xls') {
    throw new ExcelValidationError(
      'UNSUPPORTED_XLS',
      'Legacy binary .xls format is not supported by the smart import engine. Open the file in Excel / LibreOffice and Save As .xlsx first.'
    );
  }
  if (ext !== 'xlsx') {
    throw new ExcelValidationError(
      'INVALID_FORMAT',
      `Unsupported file format ".${ext || 'unknown'}". Only .xlsx Excel files are supported for structured register import.`
    );
  }
  if (buffer.byteLength === 0) {
    throw new ExcelValidationError('EMPTY_FILE', 'The uploaded Excel file is empty (0 bytes).');
  }
  if (buffer.byteLength > MAX_EXCEL_FILE_BYTES) {
    throw new ExcelValidationError(
      'FILE_TOO_LARGE',
      `Excel file exceeds ${(MAX_EXCEL_FILE_BYTES / (1024 * 1024)).toFixed(0)} MB limit.`
    );
  }
  const bytes = new Uint8Array(buffer.slice(0, 4));
  // OpenXML .xlsx must begin with PK ZIP signature (0x50, 0x4B)
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new ExcelValidationError(
      'CORRUPTED_ZIP',
      'File has .xlsx extension but is invalid or corrupted (not a valid Excel OpenXML archive).'
    );
  }
}

/**
 * Lightweight scan for formula cells missing cached <v> values (common in un-evaluated
 * openpyxl/scripted exports) so users get warned instead of silent blank reads.
 */
async function scanUncachedFormulaCells(buffer: ArrayBuffer, maxScanBytes = 12 * 1024 * 1024): Promise<CellWarningNote[]> {
  if (buffer.byteLength > maxScanBytes) return [];
  const warnings: CellWarningNote[] = [];
  try {
    const zip = await JSZip.loadAsync(buffer);
    const sheetPaths = Object.keys(zip.files)
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort()
      .slice(0, 4);

    for (const sp of sheetPaths) {
      const xml = await zip.file(sp)?.async('string');
      if (!xml || !xml.includes('<f')) continue;
      const cellWithFormulaRe = /<c\b[^>]*r="([A-Z]+)(\d+)"[^>]*>([\s\S]*?)<\/c>/g;
      let m: RegExpExecArray | null;
      while ((m = cellWithFormulaRe.exec(xml))) {
        const inner = m[3];
        if (inner.includes('<f') && !inner.includes('<v') && !inner.includes('<is')) {
          warnings.push({
            rowNumber: parseInt(m[2], 10),
            columnHeader: m[1],
            message: `Cell ${m[1]}${m[2]} contains a formula without a cached value; re-save workbook in Excel if needed.`,
          });
          if (warnings.length >= 25) return warnings;
        }
      }
    }
  } catch {
    // Non-fatal diagnostic scan
  }
  return warnings;
}

export function rankWorksheetsForRegister(
  worksheets: ParsedWorksheet[],
  registerType: RegisterType
): SheetCandidate[] {
  const cfg = getRegisterImportConfig(registerType);
  const scored: SheetCandidate[] = [];

  for (const ws of worksheets) {
    let bestRowIdx = 0;
    let bestScore = -1;
    let bestMatchedCount = 0;
    const scanLimit = Math.min(ws.rows.length, 8);

    for (let r = 0; r < scanLimit; r++) {
      const mapping = analyzeColumnMapping({
        registerType,
        sheetName: ws.name,
        headerRowIndex: r,
        rawHeaders: ws.rows[r],
      });
      const matchedCount = mapping.choices.filter(
        (c) => c.targetField && c.status !== 'custom_column' && c.status !== 'unmapped'
      ).length;
      const missingMandatoryPenalty = mapping.missingMandatoryFields.length * 4;
      const rowDataBonus = Math.min(ws.rows.length - r - 1, 50) * 0.02;
      const score = matchedCount * 2 - missingMandatoryPenalty + rowDataBonus;
      if (score > bestScore) {
        bestScore = score;
        bestRowIdx = r;
        bestMatchedCount = matchedCount;
      }
    }

    const nonEmptyRows = Math.max(0, ws.rows.length - bestRowIdx - 1);
    scored.push({
      sheetName: ws.name,
      rowCount: ws.rows.length,
      nonEmptyRows,
      headerRowIndex: bestRowIdx,
      score: Math.round(bestScore * 100) / 100,
      matchedColumnsCount: bestMatchedCount,
      isRecommended: false,
    });
  }

  scored.sort((a, b) => b.score - a.score || b.nonEmptyRows - a.nonEmptyRows);
  if (scored.length > 0 && scored[0].matchedColumnsCount >= cfg.minHeaderMatchCount) {
    scored[0].isRecommended = true;
  } else if (scored.length > 0) {
    scored[0].isRecommended = true;
  }
  return scored;
}

export async function parseExcelWorkbookForImport(params: {
  fileName: string;
  buffer: ArrayBuffer;
  registerType: RegisterType;
  preferredSheetName?: string;
  preferredHeaderRowIndex?: number;
  precomputedFileHash?: string;
}): Promise<{
  analysis: ParsedWorkbookAnalysis;
  worksheets: ParsedWorksheet[];
}> {
  validateExcelFileMetaAndSignature(params.fileName, params.buffer);

  const fileHash = params.precomputedFileHash || (await computeFileSha256(params.buffer));
  let worksheets: ParsedWorksheet[];
  try {
    worksheets = await streamParseXlsxWorkbook(params.buffer);
  } catch (err) {
    throw new ExcelValidationError(
      'CORRUPTED_ZIP',
      `Failed to read Excel worksheets: ${err instanceof Error ? err.message : 'Corrupted workbook.'}`
    );
  }

  const nonEmptySheets = worksheets.filter((w) => w.rows.length > 0);
  if (nonEmptySheets.length === 0) {
    throw new ExcelValidationError(
      'EMPTY_FILE',
      'Workbook contains no readable rows across any worksheet.'
    );
  }

  const ranked = rankWorksheetsForRegister(nonEmptySheets, params.registerType);
  const selected =
    (params.preferredSheetName
      ? ranked.find((s) => s.sheetName === params.preferredSheetName)
      : undefined) || ranked[0];

  const wsObj = nonEmptySheets.find((w) => w.name === selected.sheetName) || nonEmptySheets[0];
  const headerIdx =
    params.preferredHeaderRowIndex !== undefined &&
    params.preferredHeaderRowIndex >= 0 &&
    params.preferredHeaderRowIndex < wsObj.rows.length
      ? params.preferredHeaderRowIndex
      : selected.headerRowIndex;

  const rawHeaders = wsObj.rows[headerIdx] || [];
  const rawRows = wsObj.rows.slice(headerIdx + 1);
  const formulaWarnings = await scanUncachedFormulaCells(params.buffer);

  return {
    analysis: {
      fileName: params.fileName,
      fileSizeBytes: params.buffer.byteLength,
      fileHash,
      sheets: ranked,
      selectedSheetName: wsObj.name,
      headerRowIndex: headerIdx,
      rawHeaders,
      rawRows,
      formulaWarnings,
    },
    worksheets: nonEmptySheets,
  };
}

/**
 * Lightweight pre-check used by FileDropzone / Inbox to decide if a dropped .xlsx
 * matches a configured Excel register (supporting renamed headers via dynamic aliases).
 */
export async function detectWorkbookRegisterType(
  fileName: string,
  buffer: ArrayBuffer
): Promise<{
  isRegisterMatch: boolean;
  registerType: RegisterType;
  bestMatchedColumns: number;
  bestSheetName: string;
} | null> {
  if (getFileExtLower(fileName) !== 'xlsx') return null;
  const bytes = new Uint8Array(buffer.slice(0, 4));
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return null;

  try {
    const worksheets = await streamParseXlsxWorkbook(buffer);
    const nonEmpty = worksheets.filter((w) => w.rows.length >= 2);
    if (nonEmpty.length === 0) return null;
    const ranked = rankWorksheetsForRegister(nonEmpty, 'improvement_register');
    const top = ranked[0];
    if (!top) return null;
    const mapping = analyzeColumnMapping({
      registerType: 'improvement_register',
      sheetName: top.sheetName,
      headerRowIndex: top.headerRowIndex,
      rawHeaders: (nonEmpty.find((w) => w.name === top.sheetName)?.rows[top.headerRowIndex]) || [],
    });
    const matched = top.matchedColumnsCount;
    const hasMandatory = mapping.missingMandatoryFields.length === 0;
    const cfg = getRegisterImportConfig('improvement_register');
    return {
      isRegisterMatch: hasMandatory && matched >= cfg.minHeaderMatchCount,
      registerType: 'improvement_register',
      bestMatchedColumns: matched,
      bestSheetName: top.sheetName,
    };
  } catch {
    return null;
  }
}
