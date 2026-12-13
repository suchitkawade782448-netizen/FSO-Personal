import JSZip from 'jszip';

export interface ParsedWorksheet {
  name: string;
  rows: string[][];
}

export type RegisterStage =
  | 'completed_closed'
  | 'followup_done_pending_close'
  | 'reply_received_reinspection_due'
  | 'notice_issued_waiting_reply'
  | 'notice_pending';

export interface ParsedDateInfo {
  primaryIso?: string;
  secondaryIso?: string;
  allIsos: string[];
  rawText: string;
  inwardOrFlag?: string;
  isYes: boolean;
  isNoOrNa: boolean;
  warning?: string;
}

export interface ParsedImprovementRegisterRow {
  rowNumber: number;
  srNo: string;
  fsoName: string;
  inspectionDateIso?: string;
  inspectionDateRaw: string;
  rawFirmAndAddress: string;
  shopName: string;
  ownerName: string;
  address: string;
  wardArea: string;
  fssaiNo: string;
  noticeOfflineDateIso?: string;
  noticeOfflineRaw: string;
  noticeOnlineDateIso?: string;
  noticeOnlineRaw: string;
  replyDateIso?: string;
  replyPortalUploadDateIso?: string;
  replyInwardRef?: string;
  replyReceived: boolean;
  replyRaw: string;
  followupDateIso?: string;
  followupDatesText: string;
  followupDone: boolean;
  followupRecommendation: string;
  hearingDateRaw: string;
  hearingDateIso?: string;
  hearingOrder: string;
  postInspectionRaw: string;
  postRecommendation: string;
  suspensionStatus: string;
  appealStatus: string;
  finalRemark: string;
  closedOnFoscos: boolean;
  stage: RegisterStage;
  isCompleted: boolean;
  isFsoBlank: boolean;
  dataQualityNotes: string[];
}

export interface ParsedImprovementRegisterResult {
  sheetName: string;
  detectedFsoNames: string[];
  fsoCounts: Record<string, number>;
  blankFsoRowCount: number;
  blankFsoSampleFirms: string[];
  rows: ParsedImprovementRegisterRow[];
  skippedDuplicateSheets: string[];
  stageCounts: Record<RegisterStage, number>;
}

function unescapeXml(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function colRefToIndex(colRef: string): number {
  let col = 0;
  for (let i = 0; i < colRef.length; i++) {
    const code = colRef.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      col = col * 26 + (code - 64);
    }
  }
  return Math.max(0, col - 1);
}

function excelSerialToIso(serialStr: string): string | null {
  const num = Number(serialStr);
  if (!Number.isFinite(num) || num < 20000 || num > 80000) return null;
  const ms = Date.UTC(1899, 11, 30) + Math.round(num * 86400 * 1000);
  return new Date(ms).toISOString().slice(0, 10);
}

function normalizePath(p: string): string {
  return p.replace(/^\/+/, '').replace(/^xl\//, 'xl/');
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRe.exec(xml))) {
    const inner = m[1];
    const parts: string[] = [];
    const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
    let tm: RegExpExecArray | null;
    while ((tm = tRe.exec(inner))) {
      parts.push(tm[1]);
    }
    strings.push(unescapeXml(parts.join('')));
  }
  return strings;
}

function parseDateStyleIndices(stylesXml: string): Set<number> {
  const customDateNumFmtIds = new Set<number>([14, 15, 16, 17, 22, 164, 165, 166, 167]);
  const nfRe = /<numFmt\b[^>]*numFmtId="(\d+)"[^>]*formatCode="([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = nfRe.exec(stylesXml))) {
    const id = parseInt(m[1], 10);
    const code = m[2].replace(/\[[^\]]*\]/g, '');
    if (/[dy]/i.test(code)) {
      customDateNumFmtIds.add(id);
    }
  }

  const dateStyleIndices = new Set<number>();
  const xfsBlock = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml)?.[1] || '';
  const xfRe = /<xf\b([^>]*)/g;
  let idx = 0;
  while ((m = xfRe.exec(xfsBlock))) {
    const nidStr = /numFmtId="(\d+)"/.exec(m[1])?.[1];
    const nid = nidStr ? parseInt(nidStr, 10) : 0;
    if (customDateNumFmtIds.has(nid)) {
      dateStyleIndices.add(idx);
    }
    idx++;
  }
  return dateStyleIndices;
}

function extractInlineText(inner: string): string {
  const parts: string[] = [];
  const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
  let tm: RegExpExecArray | null;
  while ((tm = tRe.exec(inner))) {
    parts.push(tm[1]);
  }
  return unescapeXml(parts.join(''));
}

function parseRowXmlFragment(
  rowBody: string,
  sharedStrings: string[],
  dateStyleIndices: Set<number>
): string[] {
  const sparse: { idx: number; val: string }[] = [];
  const cRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
  let cm: RegExpExecArray | null;
  let maxIdx = -1;

  while ((cm = cRe.exec(rowBody))) {
    const attrs = cm[1];
    const inner = cm[2];
    if (!inner || (!inner.includes('<v') && !inner.includes('<is'))) continue;

    const refMatch = /r="([A-Z]+)\d+"/.exec(attrs);
    const colIdx = refMatch ? colRefToIndex(refMatch[1]) : maxIdx + 1;
    const t = /\bt="([^"]+)"/.exec(attrs)?.[1] || '';
    const sStr = /\bs="([^"]+)"/.exec(attrs)?.[1];
    const sIdx = sStr !== undefined ? parseInt(sStr, 10) : -1;

    let val = '';
    if (t === 'inlineStr') {
      val = extractInlineText(inner);
    } else {
      const vMatch = /<v>([\s\S]*?)<\/v>/.exec(inner);
      if (!vMatch) continue;
      const rawV = unescapeXml(vMatch[1]);
      if (t === 's') {
        const sIndex = parseInt(rawV, 10);
        val = sharedStrings[sIndex] ?? rawV;
      } else if (t === 'b') {
        val = rawV === '1' ? 'TRUE' : 'FALSE';
      } else if ((!t || t === 'n') && dateStyleIndices.has(sIdx)) {
        val = excelSerialToIso(rawV) || rawV;
      } else {
        val = rawV;
      }
    }

    const trimmed = val.trim();
    if (trimmed) {
      sparse.push({ idx: colIdx, val: trimmed });
      if (colIdx > maxIdx) maxIdx = colIdx;
    }
  }

  if (sparse.length === 0 || maxIdx < 0) return [];
  const rowArr = new Array<string>(maxIdx + 1).fill('');
  for (const item of sparse) {
    rowArr[item.idx] = item.val;
  }
  return rowArr;
}

/**
 * Memory-safe streaming .xlsx reader. Ignores empty styled cells so even 50MB+
 * Excel registers with 450MB+ of formatted blank rows load cleanly on mobile.
 */
export async function streamParseXlsxWorkbook(buffer: ArrayBuffer): Promise<ParsedWorksheet[]> {
  const zip = await JSZip.loadAsync(buffer);

  const wbXml = await zip.file('xl/workbook.xml')?.async('string');
  const relsXml = await zip.file('xl/_rels/workbook.xml.rels')?.async('string');
  const ssXml = await zip.file('xl/sharedStrings.xml')?.async('string');
  const stylesXml = await zip.file('xl/styles.xml')?.async('string');

  const sharedStrings = ssXml ? parseSharedStrings(ssXml) : [];
  const dateStyleIndices = stylesXml ? parseDateStyleIndices(stylesXml) : new Set<number>();

  const relMap = new Map<string, string>();
  if (relsXml) {
    const relRe = /<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g;
    let rm: RegExpExecArray | null;
    while ((rm = relRe.exec(relsXml))) {
      const target = rm[2].startsWith('xl/') ? rm[2] : normalizePath(`xl/${rm[2]}`);
      relMap.set(rm[1], target);
    }
  }

  const sheetEntries: { name: string; path: string }[] = [];
  if (wbXml) {
    const sheetRe = /<sheet\b[^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g;
    let sm: RegExpExecArray | null;
    while ((sm = sheetRe.exec(wbXml))) {
      const target = relMap.get(sm[2]);
      if (target && zip.file(target)) {
        sheetEntries.push({ name: unescapeXml(sm[1]), path: target });
      }
    }
  }

  if (sheetEntries.length === 0) {
    for (const key of Object.keys(zip.files).sort()) {
      if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(key)) {
        sheetEntries.push({ name: key.split('/').pop() || 'Sheet1', path: key });
      }
    }
  }

  const worksheets: ParsedWorksheet[] = [];

  for (const entry of sheetEntries) {
    const fileObj = zip.file(entry.path);
    if (!fileObj) continue;

    const rows: string[][] = [];
    await new Promise<void>((resolve, reject) => {
      const decoder = new TextDecoder('utf-8');
      let carry = '';
      type StreamableZipObj = JSZip.JSZipObject & {
        internalStream: (type: 'uint8array') => {
          on: (event: string, listener: (arg: unknown) => void) => void;
          resume: () => void;
        };
      };
      const stream = (fileObj as StreamableZipObj).internalStream('uint8array');

      const processTail = (finalChunk: string) => {
        carry += finalChunk;
        const parts = carry.split('</row>');
        carry = parts.pop() || '';
        for (const part of parts) {
          const idx = part.indexOf('<row');
          if (idx === -1) continue;
          const gt = part.indexOf('>', idx);
          if (gt === -1) continue;
          const body = part.slice(gt + 1);
          if (!body.includes('<v') && !body.includes('<is')) continue;
          const parsedRow = parseRowXmlFragment(body, sharedStrings, dateStyleIndices);
          if (parsedRow.length > 0) {
            rows.push(parsedRow);
          }
        }
      };

      stream.on('data', (chunk: unknown) => {
        processTail(decoder.decode(chunk as Uint8Array, { stream: true }));
      });
      stream.on('end', () => {
        processTail(decoder.decode());
        resolve();
      });
      stream.on('error', (err: unknown) => {
        reject(err instanceof Error ? err : new Error(String(err)));
      });
      stream.resume();
    });

    worksheets.push({ name: entry.name, rows });
  }

  return worksheets;
}

function toIsoDateParts(dStr: string, mStr: string, yStr: string): { iso?: string; warning?: string } {
  const day = parseInt(dStr, 10);
  const month = parseInt(mStr, 10);
  let year = parseInt(yStr, 10);
  let warning: string | undefined;

  if (yStr.length === 2) {
    year += 2000;
  } else if (yStr.length === 3) {
    // Handles office typo like "10.06.206" -> 2026
    if (yStr.startsWith('20')) {
      const fixed = parseInt(`202${yStr.slice(2)}`, 10);
      warning = `Typo year "${yStr}" interpreted as ${fixed}`;
      year = fixed;
    } else {
      return {};
    }
  }

  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2000 || year > 2099) {
    return {};
  }
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  if (year < 2024) {
    warning = warning || `Old year (${year}) detected in date "${dStr}.${mStr}.${yStr}"`;
  }
  return { iso, warning };
}

/**
 * Parses messy real-world FSO register cells:
 * - DD.MM.YYYY / DD/MM/YYYY / YYYY-MM-DD
 * - Dual dates like "16.04.2026 (04.05.2026)" or "13.07.2026   12.08.2026"
 * - Typo years like "10.06.206 (10.06.2026)"
 * - Numeric inward register numbers like "89", "492", "433"
 * - "yes" / "no" / "NA"
 */
export function parseRegisterDateCell(rawValue?: string): ParsedDateInfo {
  const raw = (rawValue || '').trim();
  if (!raw) {
    return { allIsos: [], rawText: '', isYes: false, isNoOrNa: false };
  }

  const lower = raw.toLowerCase();
  if (/^(n\/?a|nil|none|-+|no)$/i.test(lower)) {
    return { allIsos: [], rawText: raw, isYes: false, isNoOrNa: true };
  }
  if (/^yes$/i.test(lower)) {
    return { allIsos: [], rawText: raw, inwardOrFlag: 'Yes', isYes: true, isNoOrNa: false };
  }

  // ISO dates YYYY-MM-DD
  const allIsos: string[] = [];
  const warnings: string[] = [];

  const isoRe = /\b(20\d{2})-(\d{2})-(\d{2})\b/g;
  let im: RegExpExecArray | null;
  while ((im = isoRe.exec(raw))) {
    allIsos.push(`${im[1]}-${im[2]}-${im[3]}`);
  }

  // DD.MM.YYYY or DD/MM/YYYY or DD-MM-YYYY (also catches 3-digit typo year like 10.06.206)
  const dmyRe = /\b(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\b/g;
  let dm: RegExpExecArray | null;
  while ((dm = dmyRe.exec(raw))) {
    const parsed = toIsoDateParts(dm[1], dm[2], dm[3]);
    if (parsed.iso && !allIsos.includes(parsed.iso)) {
      allIsos.push(parsed.iso);
    }
    if (parsed.warning) warnings.push(parsed.warning);
  }

  // Check for standalone register / inward numbers like "89", "106", "433", "492"
  let inwardOrFlag: string | undefined;
  if (allIsos.length === 0 && /^\d{1,6}$/.test(raw)) {
    inwardOrFlag = raw;
  }

  return {
    primaryIso: allIsos[0],
    secondaryIso: allIsos[1],
    allIsos,
    rawText: raw,
    inwardOrFlag,
    isYes: allIsos.length > 0 || Boolean(inwardOrFlag),
    isNoOrNa: false,
    warning: warnings[0],
  };
}

export function parseFirmAndAddressBlock(raw: string): {
  shopName: string;
  ownerName: string;
  address: string;
  wardArea: string;
} {
  const cleaned = raw.replace(/\r\n/g, '\n').trim();
  const lines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  let topLine = lines[0] || '';
  const addrLines = lines.slice(1);

  // If single-line firm + address separated before "SHOP NO" / "FLOOR" / "PLOT" / "WARD"
  if (lines.length === 1 && cleaned.length > 55) {
    const splitMatch = /^(.+?)(?:,\s*(?:shop\s*no|floor|flr|plot|unit\s*no|room|gala|bldg|\d+\s*,))/i.exec(cleaned);
    if (splitMatch && splitMatch[1].length >= 6) {
      topLine = splitMatch[1].trim();
      addrLines.push(cleaned.slice(splitMatch[1].length).replace(/^,\s*/, '').trim());
    }
  }

  let shopName = topLine;
  let ownerName = '';

  const ownerSplit = /^(.*?)(?:\s*[-–/,]\s*(?:MR\.?|MRS\.?|SMT\.?|SHRI\.?|PARTNERS?|PROPRIETOR)\b|\s*\((?:PARTNER|PROPRIETOR|PROP)[^)]*\))/i.exec(
    topLine
  );
  if (ownerSplit && ownerSplit[1].trim().length >= 3) {
    shopName = ownerSplit[1].trim().replace(/[,/-]+$/, '').trim();
    ownerName = topLine
      .slice(ownerSplit[1].length)
      .replace(/^[\s,-/–()]+/, '')
      .replace(/\)+$/, '')
      .trim()
      .slice(0, 120);
  } else {
    const commaOwner = /^([^,]{4,60}),\s*((?:MR\.?|MRS\.?|SMT\.?|SHRI\.?)[\s\S]+)$/i.exec(topLine);
    if (commaOwner) {
      shopName = commaOwner[1].trim();
      ownerName = commaOwner[2].trim().slice(0, 120);
    }
  }

  const address = (addrLines.join(', ') || topLine).trim();
  const wardMatch = /\bWard[-\s]*([A-Z0-9]+(?:\/[A-Z0-9]+)?)\b/i.exec(cleaned);
  const wardArea = wardMatch ? `Ward-${wardMatch[1].toUpperCase()}` : '';

  return {
    shopName: shopName.slice(0, 180) || 'Unnamed Establishment',
    ownerName,
    address,
    wardArea,
  };
}

export function classifyRegisterStage(input: {
  closedOnFoscos: boolean;
  followupDone: boolean;
  replyReceived: boolean;
  hasNoticeIssued: boolean;
}): RegisterStage {
  if (input.closedOnFoscos) return 'completed_closed';
  if (input.followupDone) return 'followup_done_pending_close';
  if (input.replyReceived) return 'reply_received_reinspection_due';
  if (input.hasNoticeIssued) return 'notice_issued_waiting_reply';
  return 'notice_pending';
}

function findHeaderColMap(headerRow: string[]): Record<string, number> | null {
  const norm = headerRow.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const find = (...needles: string[]) =>
    norm.findIndex((cell) => needles.some((n) => cell === n || cell.includes(n)));

  const colFso = find('fsoname', 'fso');
  const colFirm = find('firmnameandaddress', 'firmname', 'shopname', 'fboname');
  const colLic = find('licenceno', 'licenseno', 'fssaino', 'fssai');
  if (colFso === -1 || colFirm === -1 || colLic === -1) return null;

  return {
    srNo: find('srno', 'sr'),
    fsoName: colFso,
    inspectionDate: find('inspectiondate'),
    firmAndAddress: colFirm,
    licenceNo: colLic,
    noticeOffline: find('improvementnoticedateoffline', 'noticedateoffline'),
    noticeOnline: find(
      'improvementnoticeonlineuploaddate',
      'improvementnoticonlineuploaddate',
      'noticeonlineuploaddate',
      'onlineuploaddate'
    ),
    replySubmitted: find('replysubmittedbyfbodate', 'replysubmitted', 'fboreply'),
    followupDate: find('followupspectiondate', 'followupinspectiondate', 'followupdate'),
    followupRec: find('reccommndationafterfollowup', 'recommendationafterfollowup', 'afterfollowup'),
    hearingDate: find('hearingdate'),
    hearingOrder: find('hearingorder'),
    postInspection: find('postinspection'),
    postRec: find('reccommndation', 'recommendation'),
    suspension: find('suspention', 'suspension'),
    appeal: find('appel', 'appeal'),
    remark: find('remark'),
    closedOnFoscos: find('closedonfoscos', 'closed'),
  };
}

/**
 * Checks whether an uploaded Excel workbook matches the Zone Improvement Register format
 * (multi-FSO tracking sheet with FSO Name, Firm Name & Address, Improvement Notice & FoSCoS Closure columns).
 */
export function parseImprovementRegisterWorksheets(
  worksheets: ParsedWorksheet[]
): ParsedImprovementRegisterResult | null {
  let matchedSheet: ParsedWorksheet | null = null;
  let headerRowIdx = -1;
  let colMap: Record<string, number> | null = null;

  for (const ws of worksheets) {
    for (let r = 0; r < Math.min(ws.rows.length, 6); r++) {
      const map = findHeaderColMap(ws.rows[r]);
      if (map && (map.noticeOffline !== -1 || map.closedOnFoscos !== -1)) {
        matchedSheet = ws;
        headerRowIdx = r;
        colMap = map;
        break;
      }
    }
    if (matchedSheet) break;
  }

  if (!matchedSheet || !colMap) return null;

  const getCell = (row: string[], key: string): string => {
    const idx = colMap![key];
    return idx !== undefined && idx >= 0 ? (row[idx] || '').trim() : '';
  };

  const rows: ParsedImprovementRegisterRow[] = [];
  const fsoCounts: Record<string, number> = {};
  let blankFsoRowCount = 0;
  const blankFsoSampleFirms: string[] = [];
  const stageCounts: Record<RegisterStage, number> = {
    completed_closed: 0,
    followup_done_pending_close: 0,
    reply_received_reinspection_due: 0,
    notice_issued_waiting_reply: 0,
    notice_pending: 0,
  };

  for (let r = headerRowIdx + 1; r < matchedSheet.rows.length; r++) {
    const row = matchedSheet.rows[r];
    const fsoName = getCell(row, 'fsoName');
    const rawFirmAndAddress = getCell(row, 'firmAndAddress');
    const rawLic = getCell(row, 'licenceNo').replace(/\s+/g, '');
    if (!fsoName && !rawFirmAndAddress && !rawLic) continue;
    if (/^(total|grand total)/i.test(fsoName) || /^(total|grand total)/i.test(rawFirmAndAddress)) continue;

    const srNo = getCell(row, 'srNo') || String(rows.length + 1);
    const inspDate = parseRegisterDateCell(getCell(row, 'inspectionDate'));
    const offlineNotice = parseRegisterDateCell(getCell(row, 'noticeOffline'));
    const onlineNotice = parseRegisterDateCell(getCell(row, 'noticeOnline'));
    const replyCell = parseRegisterDateCell(getCell(row, 'replySubmitted'));
    const followupCell = parseRegisterDateCell(getCell(row, 'followupDate'));
    const hearingCell = parseRegisterDateCell(getCell(row, 'hearingDate'));

    // Secondary recommendation/remark column may be separate from followupRec
    let postRec = '';
    if (colMap.postRec >= 0 && colMap.postRec === colMap.followupRec) {
      // Avoid picking col J twice; find the second recommendation header if present
      const hdrs = matchedSheet.rows[headerRowIdx].map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
      const secondRecIdx = hdrs.findIndex(
        (h, i) => i > colMap!.followupRec && (h.includes('reccommndation') || h.includes('recommendation'))
      );
      if (secondRecIdx >= 0) postRec = (row[secondRecIdx] || '').trim();
    } else {
      postRec = getCell(row, 'postRec');
    }

    const followupRecommendation = getCell(row, 'followupRec');
    const hearingOrder = getCell(row, 'hearingOrder');
    const postInspectionRaw = getCell(row, 'postInspection');
    const suspensionStatus = getCell(row, 'suspension');
    const appealStatus = getCell(row, 'appeal');
    const finalRemark = getCell(row, 'remark');
    const closedRaw = getCell(row, 'closedOnFoscos');

    const closedOnFoscos = /^yes$/i.test(closedRaw) || /^closed$/i.test(closedRaw);
    const followupDone =
      Boolean(followupCell.primaryIso) ||
      followupCell.isYes ||
      Boolean(followupRecommendation && !/^(n\/?a|nil|none)$/i.test(followupRecommendation));
    const replyReceived = replyCell.isYes || Boolean(replyCell.primaryIso) || Boolean(replyCell.inwardOrFlag);
    const hasNoticeIssued =
      Boolean(offlineNotice.primaryIso) ||
      Boolean(onlineNotice.primaryIso) ||
      Boolean(onlineNotice.inwardOrFlag);

    const stage = classifyRegisterStage({
      closedOnFoscos,
      followupDone,
      replyReceived,
      hasNoticeIssued,
    });

    const dataQualityNotes: string[] = [];
    if (inspDate.warning) dataQualityNotes.push(`Inspection Date: ${inspDate.warning}`);
    if (offlineNotice.warning) dataQualityNotes.push(`Offline Notice Date: ${offlineNotice.warning}`);
    if (onlineNotice.warning) dataQualityNotes.push(`Online Notice Date: ${onlineNotice.warning}`);
    if (onlineNotice.inwardOrFlag) {
      dataQualityNotes.push(`Online Upload column contains ref "${onlineNotice.inwardOrFlag}" instead of date`);
    }
    if (replyCell.warning) dataQualityNotes.push(`Reply Date: ${replyCell.warning}`);
    if (replyCell.inwardOrFlag && !replyCell.isYes && !replyCell.primaryIso) {
      dataQualityNotes.push(`Reply Inward No. ${replyCell.inwardOrFlag}`);
    } else if (replyCell.inwardOrFlag && /^\d+$/.test(replyCell.inwardOrFlag)) {
      dataQualityNotes.push(`Reply logged with Inward No. ${replyCell.inwardOrFlag} (no exact date)`);
    }

    const firmParsed = parseFirmAndAddressBlock(rawFirmAndAddress);
    const trimmedFso = fsoName.trim();
    const isFsoBlank = !trimmedFso || /^unassigned(\s+fso)?$/i.test(trimmedFso);
    const normalizedFso = isFsoBlank ? '' : trimmedFso;
    if (isFsoBlank) {
      blankFsoRowCount++;
      dataQualityNotes.push('Blank FSO Name — assign later');
      if (blankFsoSampleFirms.length < 10) {
        blankFsoSampleFirms.push(firmParsed.shopName);
      }
    } else {
      fsoCounts[normalizedFso] = (fsoCounts[normalizedFso] || 0) + 1;
    }
    stageCounts[stage]++;

    rows.push({
      rowNumber: r + 1,
      srNo,
      fsoName: normalizedFso,
      isFsoBlank,
      inspectionDateIso: inspDate.primaryIso,
      inspectionDateRaw: inspDate.rawText,
      rawFirmAndAddress,
      shopName: firmParsed.shopName,
      ownerName: firmParsed.ownerName,
      address: firmParsed.address,
      wardArea: firmParsed.wardArea,
      fssaiNo: rawLic,
      noticeOfflineDateIso: offlineNotice.primaryIso,
      noticeOfflineRaw: offlineNotice.rawText,
      noticeOnlineDateIso: onlineNotice.primaryIso,
      noticeOnlineRaw: onlineNotice.rawText,
      replyDateIso: replyCell.primaryIso,
      replyPortalUploadDateIso: replyCell.secondaryIso,
      replyInwardRef: replyCell.inwardOrFlag,
      replyReceived,
      replyRaw: replyCell.rawText,
      followupDateIso: followupCell.primaryIso,
      followupDatesText: followupCell.rawText,
      followupDone,
      followupRecommendation,
      hearingDateRaw: hearingCell.rawText,
      hearingDateIso: hearingCell.primaryIso,
      hearingOrder,
      postInspectionRaw,
      postRecommendation: postRec,
      suspensionStatus,
      appealStatus,
      finalRemark,
      closedOnFoscos,
      stage,
      isCompleted: closedOnFoscos,
      dataQualityNotes,
    });
  }

  return {
    sheetName: matchedSheet.name,
    detectedFsoNames: Object.keys(fsoCounts).sort(),
    fsoCounts,
    blankFsoRowCount,
    blankFsoSampleFirms,
    rows,
    skippedDuplicateSheets: worksheets.filter((w) => w.name !== matchedSheet!.name).map((w) => w.name),
    stageCounts,
  };
}

export async function parseImprovementRegisterFile(
  fileOrBuffer: File | ArrayBuffer
): Promise<ParsedImprovementRegisterResult | null> {
  const buf = fileOrBuffer instanceof ArrayBuffer ? fileOrBuffer : await fileOrBuffer.arrayBuffer();
  const worksheets = await streamParseXlsxWorkbook(buf);
  return parseImprovementRegisterWorksheets(worksheets);
}
