import ExcelJS from 'exceljs';
import mammoth from 'mammoth';
import { looksLikeLegacyMarathiAscii } from './marathiTools';
import type { DocCategory, ExtractedMeta, FboShop } from './types';

function getFileExtension(fileName: string): string {
  const parts = fileName.toLowerCase().split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || (ch === '\r' && next === '\n')) {
      if (ch === '\r') i++;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else if (ch !== '\r') {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

export function cleanDevanagariSpacing(text: string): string {
  return String(text || '')
    .normalize('NFC')
    // Remove accidental spaces inserted by PDF runs right before Devanagari combining marks / matras / virama
    .replace(/[ \t]+([\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962-\u0963])/g, '$1')
    // Remove accidental spaces after virama (halant) in conjuncts like प् र -> प्र
    .replace(/\u094D[ \t]+(?=[\u0915-\u0939\u0958-\u095F])/g, '\u094D')
    .replace(/[ \t]{2,}/g, ' ');
}

/**
 * Detects PDFs whose embedded font ToUnicode CMap outputs replacement boxes (\uFFFD)
 * or ASCII junk characters inside Devanagari words (common in older govt/Word PDFs).
 */
export function isExtractedPdfTextGarbled(text: string): boolean {
  const sample = (text || '').trim();
  if (!sample) return false;
  const replacementCount = (sample.match(/\uFFFD/g) || []).length;
  if (replacementCount >= 3) return true;

  // Detect stray punctuation (*, =, $, ", #) wedged directly next to Devanagari characters
  const asciiNoiseInsideDevanagari = (
    sample.match(/[\u0900-\u097F][*"=$#<>@][\u0900-\u097F]?/g) || []
  ).length;
  if (asciiNoiseInsideDevanagari >= 4) return true;

  // Detect legacy non-Unicode KrutiDev / Shree-Lipi ASCII gibberish inside PDFs
  return looksLikeLegacyMarathiAscii(sample);
}

interface PdfTextItemLike {
  str?: string;
  hasEOL?: boolean;
  width?: number;
  transform?: number[];
}

export function assemblePdfTextItems(items: unknown[]): string {
  const lines: string[] = [];
  let currentLine = '';
  let prevX: number | null = null;
  let prevWidth = 0;
  let prevY: number | null = null;

  for (const raw of items) {
    const item = raw as PdfTextItemLike;
    const str = typeof item?.str === 'string' ? item.str : '';
    const hasTransform = Array.isArray(item?.transform) && item.transform.length >= 6;
    const x = hasTransform ? Number(item.transform![4]) || 0 : 0;
    const y = hasTransform ? Number(item.transform![5]) || 0 : 0;
    const fontH = hasTransform
      ? Math.max(6, Math.hypot(Number(item.transform![0]) || 0, Number(item.transform![1]) || 0) || 10)
      : 10;
    const width = typeof item?.width === 'number' ? item.width : str.length * fontH * 0.45;

    if (!str && item?.hasEOL) {
      if (currentLine.trim()) lines.push(currentLine.trim());
      currentLine = '';
      prevX = null;
      prevY = null;
      continue;
    }
    if (!str) continue;

    if (prevY !== null && Math.abs(y - prevY) > fontH * 0.55) {
      if (currentLine.trim()) lines.push(currentLine.trim());
      currentLine = str;
    } else if (currentLine) {
      const startsCombining = /^[\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962-\u0963]/.test(str);
      const endsHalant = /\u094D$/.test(currentLine);
      const dx = prevX !== null ? x - (prevX + prevWidth) : fontH * 0.3;
      const needsSpace =
        !startsCombining &&
        !endsHalant &&
        !/\s$/.test(currentLine) &&
        !/^\s/.test(str) &&
        dx > Math.max(1.5, fontH * 0.16);
      currentLine += (needsSpace ? ' ' : '') + str;
    } else {
      currentLine = str;
    }

    prevX = x;
    prevWidth = width;
    prevY = y;

    if (item?.hasEOL) {
      if (currentLine.trim()) lines.push(currentLine.trim());
      currentLine = '';
      prevX = null;
      prevY = null;
    }
  }

  if (currentLine.trim()) lines.push(currentLine.trim());
  return cleanDevanagariSpacing(lines.join('\n')).trim();
}

async function extractPdfText(arrayBuffer: ArrayBuffer): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) });
  const pdf = await loadingTask.promise;
  const maxPages = Math.min(pdf.numPages, 30);
  const chunks: string[] = [];

  for (let pageNo = 1; pageNo <= maxPages; pageNo++) {
    const page = await pdf.getPage(pageNo);
    const content = await page.getTextContent();
    const pageText = assemblePdfTextItems(content.items);
    if (pageText) chunks.push(pageText);
  }

  return chunks.join('\n');
}

async function extractExcelText(arrayBuffer: ArrayBuffer): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(arrayBuffer);
  const lines: string[] = [];

  workbook.eachSheet((sheet) => {
    lines.push(`[Sheet: ${sheet.name}]`);
    sheet.eachRow({ includeEmpty: false }, (row, rowIdx) => {
      if (rowIdx > 300) return;
      const vals = Array.isArray(row.values)
        ? row.values
            .slice(1)
            .map((v) => {
              if (v === null || v === undefined) return '';
              if (typeof v === 'object' && 'text' in v) return String(v.text);
              if (typeof v === 'object' && 'result' in v) return String(v.result ?? '');
              return String(v);
            })
            .filter(Boolean)
        : [];
      if (vals.length) lines.push(vals.join(' | '));
    });
  });

  return lines.join('\n');
}

export function extractReadableBinaryStrings(arrayBuffer: ArrayBuffer): string {
  const bytes = new Uint8Array(arrayBuffer);
  const limit = Math.min(bytes.length, 600000);
  const found: string[] = [];
  const seen = new Set<string>();

  // 1. UTF-16LE runs (common in MS Word .doc / Excel .xls BIFF records, supports English + Devanagari)
  let u16Buf = '';
  for (let i = 0; i + 1 < limit; i += 2) {
    const code = bytes[i] | (bytes[i + 1] << 8);
    const isPrintable =
      (code >= 32 && code <= 126) || (code >= 0x0900 && code <= 0x097f);
    if (isPrintable) {
      u16Buf += String.fromCharCode(code);
    } else {
      const trimmed = u16Buf.trim();
      if (trimmed.length >= 4 && !seen.has(trimmed)) {
        seen.add(trimmed);
        found.push(trimmed);
      }
      u16Buf = '';
    }
  }
  if (u16Buf.trim().length >= 4 && !seen.has(u16Buf.trim())) {
    found.push(u16Buf.trim());
  }

  // 2. ASCII runs
  let ascBuf = '';
  for (let i = 0; i < limit; i++) {
    const b = bytes[i];
    if (b >= 32 && b <= 126) {
      ascBuf += String.fromCharCode(b);
    } else {
      const trimmed = ascBuf.trim();
      if (trimmed.length >= 5 && /[A-Za-z0-9]/.test(trimmed) && !seen.has(trimmed)) {
        seen.add(trimmed);
        found.push(trimmed);
      }
      ascBuf = '';
    }
  }

  return found.join(' ').slice(0, 40000);
}

export async function extractTextFromFile(file: File): Promise<{
  extractedText: string;
  fileExt: string;
}> {
  const fileExt = getFileExtension(file.name);
  try {
    if (fileExt === 'pdf') {
      const buf = await file.arrayBuffer();
      const text = await extractPdfText(buf);
      return { extractedText: text, fileExt };
    }
    if (fileExt === 'xlsx') {
      const buf = await file.arrayBuffer();
      const text = await extractExcelText(buf);
      return { extractedText: text, fileExt };
    }
    if (fileExt === 'csv' || fileExt === 'txt' || fileExt === 'json') {
      const text = await file.text();
      return { extractedText: text.slice(0, 60000), fileExt };
    }
    if (fileExt === 'docx') {
      const buf = await file.arrayBuffer();
      const res = await mammoth.extractRawText({ arrayBuffer: buf });
      return { extractedText: (res.value || '').trim(), fileExt };
    }
    if (fileExt === 'doc' || fileExt === 'xls') {
      const buf = await file.arrayBuffer();
      const text = extractReadableBinaryStrings(buf);
      return { extractedText: text, fileExt };
    }
  } catch (err) {
    console.warn('File text extraction fallback:', err);
  }
  return { extractedText: '', fileExt };
}

function normalizeDateToken(raw: string): string | undefined {
  const slashOrDash = raw.match(/^(\d{2})[\/-](\d{2})[\/-](\d{4})$/);
  if (slashOrDash) {
    const [, dd, mm, yyyy] = slashOrDash;
    const mNum = Number(mm);
    const dNum = Number(dd);
    if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
      return `${yyyy}-${mm}-${dd}`;
    }
  }
  const iso = raw.match(/^(\d{4})[\/-](\d{2})[\/-](\d{2})$/);
  if (iso) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  return undefined;
}

export function guessDocCategory(text: string, fileName: string, mimeType: string): DocCategory {
  const combined = `${fileName}\n${text}`.toLowerCase();

  // Specific FBO Compliance Annexures & Checklists (check before generic "improvement notice" / "inspection")
  if (
    combined.includes('list of annexures') ||
    combined.includes('संलग्नक सूची') ||
    combined.includes('enclosures to compliance reply')
  ) {
    return 'annexure_list';
  }
  if (
    combined.includes('internal self-audit') ||
    combined.includes('self audit checklist') ||
    combined.includes('अंतर्गत स्व-लेखापरीक्षण')
  ) {
    return 'self_audit_checklist';
  }
  if (
    combined.includes('मासिक स्वच्छतेचे') ||
    combined.includes('cleaning schedule') ||
    combined.includes('cleaning checklist')
  ) {
    return 'cleaning_checklist';
  }
  if (
    combined.includes('रेफ्रिजरेटर तापमान') ||
    combined.includes('तापमान नोंद तक्ता') ||
    combined.includes('temperature log') ||
    combined.includes('refrigerator temp')
  ) {
    return 'temp_log_checklist';
  }
  if (
    combined.includes('compliance reply') ||
    combined.includes('पूर्तता केलेबाबत') ||
    combined.includes('पूर्तता अहवाल') ||
    combined.includes('notice answer') ||
    combined.includes('answers') ||
    combined.includes('compliance report') ||
    combined.includes('reply')
  ) {
    return 'fbo_answers';
  }
  if (combined.includes('form v-a') || combined.includes('form va') || combined.includes('form 5a') || combined.includes('rule 2.4.1')) {
    return 'form_va';
  }
  if (combined.includes('form vi') || combined.includes('form 6') || combined.includes('memorandum to food analyst')) {
    return 'form_vi';
  }
  if (combined.includes('food analyst') || combined.includes('form vii') || combined.includes('substandard') || combined.includes('misbranded')) {
    return 'lab_report';
  }
  if (combined.includes('panchnama') || combined.includes('पंचनामा')) {
    return 'panchnama';
  }
  if (combined.includes('seizure') || combined.includes('destruction') || combined.includes('custody bond') || combined.includes('जप्ती')) {
    return 'seizure_memo';
  }
  if (combined.includes('improvement notice') || combined.includes('section 32') || combined.includes('sec 32') || combined.includes('सुधारणा नोटीस')) {
    return 'notice_sec32';
  }
  if (combined.includes('foscoris') || combined.includes('schedule 4') || combined.includes('inspection report') || combined.includes('foscos')) {
    return 'portal_inspection';
  }
  if (combined.includes('speed post') || combined.includes('courier') || combined.includes('dispatch')) {
    return 'dispatch_slip';
  }
  if (combined.includes('bill') || combined.includes('invoice') || combined.includes('voucher') || combined.includes('receipt')) {
    return 'purchase_bill';
  }
  if (fileName.toLowerCase().endsWith('.xlsx') || fileName.toLowerCase().endsWith('.xls') || fileName.toLowerCase().endsWith('.csv')) {
    return 'excel_register';
  }
  if (mimeType.startsWith('image/')) {
    return 'photo';
  }
  return 'other';
}

/**
 * Strips trailing boilerplate (Marathi licence labels, FSSAI keywords, 12+ digit numbers, garbled boxes)
 * from an extracted shop heading so only the clean shop name remains.
 */
export function cleanExtractedShopName(raw: string): string {
  let s = cleanDevanagariSpacing(String(raw || ''))
    .replace(/\uFFFD+/g, ' ')
    .replace(/^(?:m\s*\/\s*s\.?|messrs\.?|आस्थापनेचे\s*नाव)\s*[:.-]?\s*/i, '')
    .trim();

  const cutPatterns = [
    /\s+(?:अन्न\s*सुर[^\n]*|अन्न\s*परवाना[^\n]*|परवाना\s*क्र[^\n]*|पत्ता\s*[:.-][^\n]*)/i,
    /\s+(?:fssai\b[^\n]*|licen[cs]e\b[^\n]*|valid\s*up\s*to\b[^\n]*|address\s*[:.-][^\n]*)/i,
    /\s+\b[12]\d{11,13}\b/,
  ];
  for (const pat of cutPatterns) {
    s = s.replace(pat, '');
  }
  return s.replace(/[\s,.:;-]+$/, '').trim().slice(0, 80);
}

export function normalizeShopKey(raw: string): string {
  return cleanExtractedShopName(raw)
    .toLowerCase()
    .replace(/^(?:m\s*\/\s*s\.?|ms\.?|messrs\.?)\s+/i, '')
    .replace(/[^a-z0-9\u0900-\u097f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function findMatchingShop(
  shops: FboShop[],
  fssaiNo?: string,
  shopNameGuess?: string,
  fullText = '',
  fileName = ''
): FboShop | null {
  if (shops.length === 0) return null;

  const targetLic = (fssaiNo || '').replace(/\D/g, '');
  if (targetLic.length >= 12) {
    const exactLic = shops.find((s) => s.fssaiNo.replace(/\D/g, '') === targetLic);
    if (exactLic) return exactLic;

    // Handle OCR dropping 1 leading digit (e.g. 1521003000071 vs 11521003000071)
    const fuzzyLic = shops.find((s) => {
      const sLic = s.fssaiNo.replace(/\D/g, '');
      return (
        sLic.length >= 12 &&
        (sLic.endsWith(targetLic.slice(-11)) || targetLic.endsWith(sLic.slice(-11)))
      );
    });
    if (fuzzyLic) return fuzzyLic;
  }

  const guessKey = shopNameGuess ? normalizeShopKey(shopNameGuess) : '';
  const hayKey = normalizeShopKey(`${fileName}\n${fullText}`);

  // Prefer matching shortest clean normalized shop name key present in either guess or document text
  for (const s of shops) {
    const shopKey = normalizeShopKey(s.shopName);
    if (shopKey.length < 4) continue;
    if (guessKey && (shopKey === guessKey || shopKey.includes(guessKey) || guessKey.includes(shopKey))) {
      return s;
    }
    if (hayKey.includes(shopKey)) {
      return s;
    }
  }
  return null;
}

export function extractMetadataAndMatchShop(
  text: string,
  fileName: string,
  mimeType: string,
  shops: FboShop[]
): { meta: ExtractedMeta; matchedShopId: string | null } {
  const fssaiMatches = text.match(/\b[12]\d{12,13}\b/g);
  const fssaiNo = fssaiMatches?.find((d) => d.length === 14) || fssaiMatches?.[0];

  const sampleMatch = text.match(/(?:sample\s*(?:code|no|number|id)|code\s*no)[:\s#-]*([A-Z0-9\/-]{4,24})/i);
  const sampleCode = sampleMatch?.[1];

  const refMatch = text.match(/(?:inspection\s*(?:id|no|ref)|ref(?:erence)?\s*(?:no|id)|notice\s*no)[:\s#-]*([A-Z0-9\/-]{4,28})/i);
  const refNo = refMatch?.[1];

  const dateMatch = text.match(/\b(\d{2}[\/-]\d{2}[\/-]\d{4}|\d{4}[\/-]\d{2}[\/-]\d{2})\b/);
  const detectedDate = dateMatch ? normalizeDateToken(dateMatch[1]) : undefined;

  const fboLineMatch = text.match(
    /(?:fbo\s*name|shop\s*name|trade\s*name|name\s*of\s*(?:fbo|firm|establishment|shop|premises)|आस्थापनेचे\s*नाव|m\/s\.?|messrs)[:\s-]+([^\n|;]{3,90})/i
  );
  const rawShopGuess = fboLineMatch?.[1]?.trim();
  const cleanedGuess =
    rawShopGuess && !rawShopGuess.startsWith('{') ? cleanExtractedShopName(rawShopGuess) : '';
  const shopNameGuess = cleanedGuess.length >= 3 ? cleanedGuess : undefined;

  const guessedCategory = guessDocCategory(text, fileName, mimeType);
  const matched = findMatchingShop(shops, fssaiNo, shopNameGuess, text, fileName);

  return {
    meta: {
      fssaiNo,
      shopNameGuess,
      sampleCode,
      detectedDate,
      refNo,
      guessedCategory,
    },
    matchedShopId: matched?.id || null,
  };
}

export interface ParsedShopImportRow {
  shopName: string;
  ownerName: string;
  fssaiNo: string;
  phone: string;
  address: string;
  wardArea: string;
  category: string;
}

function findColumnIndex(headers: string[], candidates: string[]): number {
  const lower = headers.map((h) => h.toLowerCase().trim());
  for (const cand of candidates) {
    const exact = lower.findIndex((h) => h === cand);
    if (exact >= 0) return exact;
  }
  for (const cand of candidates) {
    const partial = lower.findIndex((h) => h.includes(cand));
    if (partial >= 0) return partial;
  }
  return -1;
}

export async function parseShopsFromSpreadsheet(file: File): Promise<ParsedShopImportRow[]> {
  const ext = getFileExtension(file.name);
  let rows: string[][] = [];

  if (ext === 'csv') {
    const text = await file.text();
    rows = parseCsvRows(text);
  } else if (ext === 'xlsx') {
    const buf = await file.arrayBuffer();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buf);
    const sheet = workbook.worksheets[0];
    if (sheet) {
      sheet.eachRow({ includeEmpty: false }, (row) => {
        const vals = Array.isArray(row.values)
          ? row.values.slice(1).map((v) => {
              if (v === null || v === undefined) return '';
              if (typeof v === 'object' && 'text' in v) return String(v.text).trim();
              if (typeof v === 'object' && 'result' in v) return String(v.result ?? '').trim();
              return String(v).trim();
            })
          : [];
        if (vals.some(Boolean)) rows.push(vals);
      });
    }
  } else {
    throw new Error('Please upload an .xlsx or .csv shop list file exported from FoSCoS.');
  }

  if (rows.length < 2) return [];

  const header = rows[0];
  const iName = findColumnIndex(header, ['shop name', 'fbo name', 'company name', 'business name', 'premises name', 'firm name', 'name']);
  const iLic = findColumnIndex(header, ['fssai', 'license no', 'licence no', 'registration no', 'reg no', 'license']);
  const iOwner = findColumnIndex(header, ['owner', 'proprietor', 'contact person', 'partner']);
  const iPhone = findColumnIndex(header, ['phone', 'mobile', 'contact no', 'tel']);
  const iAddr = findColumnIndex(header, ['address', 'premises address', 'location']);
  const iWard = findColumnIndex(header, ['ward', 'taluka', 'area', 'zone', 'division', 'circle']);
  const iCat = findColumnIndex(header, ['category', 'kind of business', 'kob', 'business type']);

  const parsed: ParsedShopImportRow[] = [];
  for (let r = 1; r < rows.length; r++) {
    const cols = rows[r];
    const shopName = (iName >= 0 ? cols[iName] : cols[0]) || '';
    if (!shopName.trim()) continue;
    parsed.push({
      shopName: shopName.trim(),
      fssaiNo: ((iLic >= 0 ? cols[iLic] : '') || '').replace(/\s+/g, ''),
      ownerName: ((iOwner >= 0 ? cols[iOwner] : '') || '').trim(),
      phone: ((iPhone >= 0 ? cols[iPhone] : '') || '').trim(),
      address: ((iAddr >= 0 ? cols[iAddr] : '') || '').trim(),
      wardArea: ((iWard >= 0 ? cols[iWard] : '') || '').trim(),
      category: ((iCat >= 0 ? cols[iCat] : '') || 'General').trim(),
    });
  }
  return parsed;
}
