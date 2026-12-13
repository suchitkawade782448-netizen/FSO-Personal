import JSZip from 'jszip';
import { formatDisplayDate, getFileBlob } from './db';
import type { FboShop, InspectionRecord, StoredFile, StoredFileMeta } from './types';

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

export async function shareOrDownloadFile(blob: Blob, filename: string, title?: string): Promise<'shared' | 'downloaded'> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File !== 'undefined') {
    try {
      const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({ title: title || filename, files: [file] });
        return 'shared';
      }
    } catch {
      // User cancelled share or browser unsupported; fall back to download
    }
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._\-\u0900-\u097F]+/g, '_').replace(/^_+|_+$/g, '') || 'file';
}

function folderForCategory(category: StoredFile['docCategory']): string {
  switch (category) {
    case 'portal_inspection':
      return '01_Inspections';
    case 'notice_sec32':
    case 'fbo_answers':
    case 'annexure_list':
    case 'self_audit_checklist':
    case 'cleaning_checklist':
    case 'temp_log_checklist':
      return '02_Notices_And_Answers';
    case 'form_va':
    case 'form_vi':
    case 'lab_report':
    case 'purchase_bill':
    case 'dispatch_slip':
      return '03_Sampling_And_Labs';
    case 'panchnama':
    case 'seizure_memo':
      return '04_Panchnama_And_Seizures';
    case 'photo':
      return '05_Evidence_Photos';
    default:
      return '06_Other_Documents';
  }
}

export async function exportShopCaseZip(
  shop: FboShop,
  files: StoredFileMeta[],
  inspections: InspectionRecord[]
): Promise<void> {
  const zip = new JSZip();

  const summaryLines = [
    `MAHARASHTRA FDA - FSO DIGITAL CASE FILE`,
    `========================================`,
    `Shop / FBO Name : ${shop.shopName}`,
    `Owner Name      : ${shop.ownerName || '-'}`,
    `FSSAI No.       : ${shop.fssaiNo || '-'}`,
    `Ward / Taluka   : ${shop.wardArea || '-'}`,
    `Category        : ${shop.category || '-'}`,
    `Address         : ${shop.address || '-'}`,
    `Notice Status   : ${shop.noticeStatus}`,
    `Exported On     : ${new Date().toLocaleString('en-IN')}`,
    ``,
    `INSPECTIONS & NOTICES (${inspections.length})`,
    `----------------------------------------`,
    ...inspections.map((ins, i) => [
      `${i + 1}. Date: ${formatDisplayDate(ins.visitDate)} | Type: ${ins.visitType} | Outcome: ${ins.outcome}`,
      ins.foscorisRefId ? `   FoSCoRIS Ref: ${ins.foscorisRefId}` : '',
      ins.noticeDueDate ? `   Sec 32 Due: ${formatDisplayDate(ins.noticeDueDate)}` : '',
      ins.answersReceivedDate ? `   FBO Answers Received: ${formatDisplayDate(ins.answersReceivedDate)} | Re-Inspect Due: ${formatDisplayDate(ins.reinspectionDueDate)}` : '',
      ins.notes ? `   Notes: ${ins.notes}` : '',
    ].filter(Boolean).join('\n')),
    ``,
    `ATTACHED FILES (${files.length})`,
    `----------------------------------------`,
    ...files.map((f, i) => `${i + 1}. [${folderForCategory(f.docCategory)}] ${f.fileName}${f.sha256Hash ? ` (SHA256: ${f.sha256Hash.slice(0, 16)}...)` : ''}`),
  ];

  zip.file('00_CASE_SUMMARY.txt', summaryLines.join('\n'));

  const seenNames = new Set<string>();
  for (const f of files) {
    const fileBlob = f.blob || (await getFileBlob(f.id));
    if (!fileBlob) continue;
    const folder = folderForCategory(f.docCategory);
    let path = `${folder}/${sanitizeFileName(f.fileName)}`;
    if (seenNames.has(path)) {
      path = `${folder}/${f.createdAt}_${sanitizeFileName(f.fileName)}`;
    }
    seenNames.add(path);
    zip.file(path, fileBlob);
  }

  const outBlob = await zip.generateAsync({ type: 'blob' });
  const zipName = `${sanitizeFileName(shop.shopName)}_Case_Pack.zip`;
  await shareOrDownloadFile(outBlob, zipName, `${shop.shopName} Case Pack`);
}

export function downloadCalendarEventIcs(
  eventId: string,
  summary: string,
  location: string,
  description: string,
  dueDateIso: string,
  filenamePrefix = 'fso-reminder'
): void {
  const compactDate = dueDateIso.replace(/-/g, '');
  const dtStamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const uidStr = `${eventId}-${compactDate}@maharashtra-fso`;

  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Maharashtra FDA FSO Assistant//EN',
    'BEGIN:VEVENT',
    `UID:${uidStr}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${compactDate}T093000`,
    `DTEND:${compactDate}T103000`,
    `SUMMARY:${summary.replace(/[\r\n]/g, ' ')}`,
    `LOCATION:${(location || 'Field / Office').replace(/[\r\n,;]/g, ' ')}`,
    `DESCRIPTION:${description.replace(/[\r\n]/g, ' ')}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT30M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${summary.replace(/[\r\n]/g, ' ')}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  downloadBlob(blob, `${sanitizeFileName(filenamePrefix)}-${compactDate}.ics`);
}

export function downloadReinspectionCalendarIcs(
  shop: FboShop,
  dueDateIso: string,
  reason: string
): void {
  downloadCalendarEventIcs(
    `fso-reinspect-${shop.id}`,
    `FSO Re-Inspection: ${shop.shopName}`,
    shop.address || shop.wardArea || 'Field Visit',
    `${reason} | FSSAI: ${shop.fssaiNo || 'N/A'}`,
    dueDateIso,
    `reinspect-${shop.shopName}`
  );
}
