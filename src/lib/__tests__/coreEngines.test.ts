import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import Docxtemplater from 'docxtemplater';
import PizZip from 'pizzip';
import { describe, expect, it } from 'vitest';
import { buildOfflineFormattedDraft } from '@/lib/aiAgent';
import { createSessionToken, verifySessionToken } from '@/lib/authSession';
import { addDaysISO } from '@/lib/db';
import { findDuplicateShopClusters } from '@/lib/fileActions';
import {
  clampNonNegativeNumber,
  isValidIsoDate,
  nextUniqueSampleCode,
  sanitizeFssaiInput,
  sanitizePhoneInput,
  validateFssaiOptional,
  validatePhoneOptional,
} from '@/lib/validation';
import {
  BackupPasswordError,
  decryptBytesWithPassword,
  encryptBytesWithPassword,
  sanitizeFolderSegment,
} from '@/lib/backupEngine';
import { buildDocPreviewModel, buildStandardDocxBlob, DOC_TYPE_DEFINITIONS } from '@/lib/docxEngine';
import {
  assemblePdfTextItems,
  cleanDevanagariSpacing,
  cleanExtractedShopName,
  extractMetadataAndMatchShop,
  extractReadableBinaryStrings,
  guessDocCategory,
  isExtractedPdfTextGarbled,
  parseCsvRows,
} from '@/lib/fileExtractor';
import { createInitialWorkspaceDrafts } from '@/context/WorkspaceContext';
import {
  buildExactFormatCombinedRegisterBlob,
  buildOfficialRegisterPreviewRows,
  OFFICIAL_REGISTER_HEADERS,
} from '@/lib/excelEngine';
import { getDriveServerSnapshot } from '@/lib/googleDriveSync';
import {
  parseFirmAndAddressBlock,
  parseImprovementRegisterFile,
  parseImprovementRegisterWorksheets,
  parseRegisterDateCell,
  streamParseXlsxWorkbook,
} from '@/lib/registerParser';
import {
  collectCustomRegisterColumns,
  computeCombinedStage,
  CUSTOM_REGISTER_COL_PREFIX,
  getEffectiveShopOfficer,
  isBlankOfficerName,
  isRecordForOfficer,
  isShopForOfficer,
} from '@/lib/registerSync';
import {
  convertRomanTextToMarathi,
  convertWordBeforeCursor,
  getMarathiWordSuggestions,
  looksLikeLegacyMarathiAscii,
  normalizeSearchText,
  transliterateWordToMarathi,
} from '@/lib/marathiTools';
import { collectDueAlertsForNotification } from '@/lib/mobileNotifications';
import { maskSensitiveText, unmaskSensitiveText } from '@/lib/piiMasker';
import { buildDailyDigestText } from '@/lib/server/notificationSender';
import type { FboShop, InspectionRecord, OfficerProfile, SampleRecord } from '@/lib/types';
import { computeWorkflowGuidance } from '@/lib/workflowEngine';

const SAMPLE_SHOPS: FboShop[] = [
  {
    id: 'shop_1',
    shopName: 'Shri Ganesh Dairy & Sweets',
    ownerName: 'Ramesh Patil',
    fssaiNo: '11524001000412',
    phone: '9822011223',
    address: 'Shop 4, Market Road, Haveli',
    wardArea: 'Market Road',
    category: 'Milk & Dairy',
    noticeStatus: 'notice_sent',
    createdAt: 1000,
    updatedAt: 1000,
  },
];

const SAMPLE_PROFILE: OfficerProfile = {
  id: 'default',
  name: 'Priya Kulkarni',
  designation: 'Food Safety Officer',
  fsoCode: 'MH-PUN-04',
  talukaWard: 'Haveli',
  district: 'Pune',
  officeAddress: 'FDA Pune',
  defaultNoticeDays: 14,
  defaultReinspectDays: 5,
  updatedAt: 1000,
};

describe('piiMasker', () => {
  it('masks and restores shop, owner, FSSAI license, and phone cleanly', () => {
    const raw =
      'Visited Shri Ganesh Dairy & Sweets (owner Ramesh Patil, FSSAI 11524001000412, phone 9822011223). Kitchen dirty.';
    const { maskedText, replacements } = maskSensitiveText(raw, SAMPLE_SHOPS);

    expect(maskedText).not.toContain('Shri Ganesh Dairy & Sweets');
    expect(maskedText).not.toContain('Ramesh Patil');
    expect(maskedText).not.toContain('11524001000412');
    expect(maskedText).not.toContain('9822011223');
    expect(replacements.length).toBeGreaterThanOrEqual(4);

    const restored = unmaskSensitiveText(maskedText, replacements);
    expect(restored).toBe(raw);
  });
});

describe('fileExtractor', () => {
  it('detects 14-digit FSSAI, FBO Name, Sample Code, Date, Category, and matches existing shop', () => {
    const samplePdfText =
      'FoSCoRIS Inspection Report Ref: INSP-2026/88 Date: 12/12/2026 License: 11524001000412 Sample Code: MH-PUN-101';
    const { meta, matchedShopId } = extractMetadataAndMatchShop(
      samplePdfText,
      'inspection.pdf',
      'application/pdf',
      SAMPLE_SHOPS
    );

    expect(meta.fssaiNo).toBe('11524001000412');
    expect(meta.sampleCode).toBe('MH-PUN-101');
    expect(meta.detectedDate).toBe('2026-12-12');
    expect(matchedShopId).toBe('shop_1');

    const unseenShop = extractMetadataAndMatchShop(
      'FBO License Number: 21526001000999\nFBO Name: Royal Mithai Center',
      'notice.pdf',
      'application/pdf',
      SAMPLE_SHOPS
    );
    expect(unseenShop.matchedShopId).toBeNull();
    expect(unseenShop.meta.shopNameGuess).toBe('Royal Mithai Center');
    expect(unseenShop.meta.fssaiNo).toBe('21526001000999');

    // Strip Marathi boilerplate suffix cleanly & prevent duplicate creation on 13-digit OCR typo
    expect(cleanExtractedShopName('M/s Shreeji Super Market अन्न सुरक्षा परवाना क्र.: 11521003000071')).toBe(
      'Shreeji Super Market'
    );
    const noisyExistingShop: FboShop = {
      ...SAMPLE_SHOPS[0],
      id: 'shop_shreeji',
      shopName: 'Shreeji Super Market अन्न \uFFFDरक्षा परवाना क्र.: 11521003000071',
      fssaiNo: '11521003000071',
    };
    const secondUpload = extractMetadataAndMatchShop(
      'आस्थापनेचे नाव: M/s Shreeji Super Market अन्न सुरक्षा परवाना क्र.: 1521003000071',
      'temp_log.pdf',
      'application/pdf',
      [noisyExistingShop]
    );
    expect(secondUpload.matchedShopId).toBe('shop_shreeji');
  });

  it('classifies Marathi and English document categories accurately', () => {
    expect(guessDocCategory('सुधारणा नोटीस कलम ३२ Sec 32 Improvement Notice', 'notice.pdf', 'application/pdf')).toBe(
      'notice_sec32'
    );
    expect(guessDocCategory('स्थळ पंचनामा', 'panch.pdf', 'application/pdf')).toBe('panchnama');
    expect(guessDocCategory('Reply compliance report पूर्तता अहवाल', 'reply.pdf', 'application/pdf')).toBe(
      'fbo_answers'
    );
    expect(
      guessDocCategory('LIST OF ANNEXURES संलग्नक सूची Improvement Notice', 'annex.pdf', 'application/pdf')
    ).toBe('annexure_list');
    expect(
      guessDocCategory('INTERNAL SELF-AUDIT CHECKLIST अंतर्गत स्व-लेखापरीक्षण', 'audit.pdf', 'application/pdf')
    ).toBe('self_audit_checklist');
    expect(
      guessDocCategory('मासिक स्वच्छतेचे नियोजन व चेकलिस्ट', 'clean.pdf', 'application/pdf')
    ).toBe('cleaning_checklist');
    expect(
      guessDocCategory('मासिक रेफ्रिजरेटर तापमान नोंद तक्ता (चेकलिस्ट)', 'temp.pdf', 'application/pdf')
    ).toBe('temp_log_checklist');
  });

  it('parses quoted CSV rows correctly', () => {
    const csv = 'Shop Name,FSSAI,Address\n"Sai Bakery, Main",21524002000819,"Ward C, Pune"';
    const rows = parseCsvRows(csv);
    expect(rows).toHaveLength(2);
    expect(rows[1][0]).toBe('Sai Bakery, Main');
    expect(rows[1][1]).toBe('21524002000819');
  });

  it('extracts ASCII and UTF-16LE strings from legacy binary buffers', () => {
    const txt = 'FSSAI 11524001000412 Shri Ganesh Dairy';
    const u16 = new Uint8Array(txt.length * 2 + 4);
    for (let i = 0; i < txt.length; i++) {
      u16[i * 2] = txt.charCodeAt(i);
      u16[i * 2 + 1] = 0;
    }
    const extracted = extractReadableBinaryStrings(u16.buffer);
    expect(extracted).toContain('11524001000412');
    expect(extracted).toContain('Shri Ganesh Dairy');
  });

  it('assembles Marathi Devanagari glyph runs without breaking matras and detects garbled CMap text', () => {
    const items = [
      { str: 'प्', transform: [10, 0, 0, 10, 10, 700], width: 6 },
      { str: 'र', transform: [10, 0, 0, 10, 16, 700], width: 5 },
      { str: 'ति', transform: [10, 0, 0, 10, 21, 700], width: 7 },
      { str: ',', transform: [10, 0, 0, 10, 28, 700], width: 2 },
      { str: 'सु', transform: [10, 0, 0, 10, 38, 700], width: 6 },
      { str: 'ध', transform: [10, 0, 0, 10, 44, 700], width: 5 },
      { str: 'ा', transform: [10, 0, 0, 10, 49, 700], width: 2 },
      { str: 'र', transform: [10, 0, 0, 10, 51, 700], width: 4 },
      { str: 'ण', transform: [10, 0, 0, 10, 55, 700], width: 5 },
      { str: 'ा', transform: [10, 0, 0, 10, 60, 700], width: 2 },
    ];
    const clean = assemblePdfTextItems(items);
    expect(clean).toBe('प्रति, सुधारणा');
    expect(cleanDevanagariSpacing('दि नां क ,  स ु ध ा र ण ा   प् र ति')).toBe(
      'दि नां क , सु धा र णा प्र ति'
    );

    expect(
      isExtractedPdfTextGarbled('बृ हन् मं" ब ई$ \uFFFD\uFFFD\uFFFD सुधारणा नो*टी#स=')
    ).toBe(true);
    expect(isExtractedPdfTextGarbled('अन्न व औषध प्रशासन, महाराष्ट्र राज्य — सुधारणा नोटीस')).toBe(
      false
    );
  });
});

describe('backupEngine encryption & folder sanitization', () => {
  it('encrypts and decrypts .fsobackup payload with AES-256-GCM and rejects wrong password', async () => {
    const plain = new TextEncoder().encode(JSON.stringify({ ok: true, count: 42 }));
    const envelope = await encryptBytesWithPassword(plain, 'FsoSecret#2026');
    expect(envelope).toContain('FSO_ENCRYPTED_BACKUP_V1');

    const decrypted = await decryptBytesWithPassword(envelope, 'FsoSecret#2026');
    expect(new TextDecoder().decode(decrypted)).toBe(JSON.stringify({ ok: true, count: 42 }));

    await expect(decryptBytesWithPassword(envelope, 'wrongpass')).rejects.toBeInstanceOf(BackupPasswordError);
  });

  it('sanitizes Drive folder path segments safely', () => {
    expect(sanitizeFolderSegment('A/B:C*?"<>|  Shop')).toBe('A_B_C_Shop');
  });
});

describe('docxEngine & offline aiAgent', () => {
  it('builds valid preview models & non-empty DOCX ZIP blobs for all 18 document types (13 FSO + 5 FBO)', async () => {
    expect(DOC_TYPE_DEFINITIONS).toHaveLength(18);
    expect(DOC_TYPE_DEFINITIONS.filter((d) => d.sectionGroup === 'fbo')).toHaveLength(5);
    for (const def of DOC_TYPE_DEFINITIONS) {
      const model = buildDocPreviewModel(
        {
          docType: def.id,
          docDate: '2026-12-12',
          refNo: '2026/01',
          defectsText: 'Uncovered trays',
          notesText: 'Test note',
          daysGiven: 14,
          sampleCode: 'MH-01',
          foodItem: 'Paneer',
          sampleQty: '1kg',
          retailCostRs: '300',
          preservativeAdded: 'Formalin',
          sealImpressionNo: 'SEAL-04',
          pancha1: 'Pancha One',
          pancha2: 'Pancha Two',
          seizedItemsText: '10kg stale khoya',
          seizureAction: 'seized_custody',
        },
        SAMPLE_PROFILE,
        SAMPLE_SHOPS[0],
        []
      );
      expect(model.title.length).toBeGreaterThan(5);
      const blob = buildStandardDocxBlob(model);
      expect(blob.size).toBeGreaterThan(500);
      const header = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
      expect(String.fromCharCode(header[0], header[1])).toBe('PK');
    }
  });

  it('renders every real .docx file in public/templates cleanly with sample shop data', () => {
    const sampleData = {
      shopName: 'Shri Ganesh Dairy & Sweets',
      ownerName: 'Ramesh Patil',
      fssaiNo: '11524001000412',
      address: 'Shop 4, Market Road, Haveli',
      wardArea: 'Market Road',
      officerName: 'Priya Kulkarni',
      designation: 'Food Safety Officer',
      district: 'Pune',
      officeAddress: 'FDA Pune',
      date: '12/12/2026',
      refNo: '2026/01',
      defects: 'Uncovered trays in kitchen',
      notes: 'Complaint Ticket #104',
      daysGiven: '14',
      sampleCode: 'MH-PUN-101',
      foodItem: 'Loose Paneer',
      sampleQty: '1 kg',
      retailCostRs: '400',
      pancha1: 'Pancha One',
      pancha2: 'Pancha Two',
      seizedItems: '25 kg Spoiled Mawa',
    };

    const withRealTemplates = DOC_TYPE_DEFINITIONS.filter((d) => d.realTemplateUrl);
    expect(withRealTemplates.length).toBeGreaterThanOrEqual(10);

    for (const def of withRealTemplates) {
      const rel = def.realTemplateUrl!.replace(/^\//, '');
      const fullPath = path.resolve(process.cwd(), 'public', rel);
      const buf = readFileSync(fullPath);
      const zip = new PizZip(buf);
      const doc = new Docxtemplater(zip, { paragraphLoop: true, linebreaks: true, nullGetter: () => '' });
      doc.render(sampleData);
      const renderedXml = doc.getZip().file('word/document.xml')?.asText() || '';
      expect(renderedXml).toContain('Shri Ganesh Dairy');
    }
  });

  it('formats Marathi panchnama & Sec 32 offline drafts cleanly', () => {
    expect(buildOfflineFormattedDraft('dirty kitchen', 'panchnama')).toContain('तपासणी');
    expect(buildOfflineFormattedDraft('no license', 'sec32_draft')).toContain('Section 38');
  });
});

describe('workflowEngine context-aware guidance', () => {
  const emptyDrive = getDriveServerSnapshot();

  it('tracks real not_started states on an empty vault without fake completion', () => {
    const drafts = createInitialWorkspaceDrafts();
    const res = computeWorkflowGuidance({
      pathname: '/documents',
      shops: [],
      files: [],
      inspections: [],
      samples: [],
      cases: [],
      profile: SAMPLE_PROFILE,
      driveState: emptyDrive,
      drafts,
    });

    expect(res.counts.completed).toBe(0);
    expect(res.counts.notStarted).toBe(7);
    expect(res.nextRecommendation.href).toBe('/fbos');
  });

  it('detects unfinished drafts in other sections and failed samples needing cases', () => {
    const drafts = createInitialWorkspaceDrafts();
    drafts.documents.form.defectsText = 'Dirty trays';

    const failedSample: SampleRecord = {
      id: 'smp_1',
      shopId: 'shop_1',
      sampleCode: 'MH-01',
      sampleType: 'statutory',
      foodItem: 'Paneer',
      quantityText: '1kg',
      retailCostRs: 400,
      sampleDate: '2026-12-01',
      dispatchDueDate: '2026-12-02',
      labReportDueDate: '2026-12-15',
      sec77LimitDate: '2027-12-01',
      status: 'substandard',
      createdAt: 1000,
      updatedAt: 1000,
    };

    const res = computeWorkflowGuidance({
      pathname: '/',
      shops: SAMPLE_SHOPS,
      files: [],
      inspections: [],
      samples: [failedSample],
      cases: [],
      profile: SAMPLE_PROFILE,
      driveState: emptyDrive,
      drafts,
    });

    expect(res.resumeDrafts.some((r) => r.href === '/documents')).toBe(true);
    expect(res.stages.find((s) => s.href === '/documents')?.state).toBe('in_progress');
    expect(res.stages.find((s) => s.href === '/samples')?.state).toBe('needs_attention');
    expect(res.nextRecommendation.priority).toBe('urgent');
    expect(res.nextRecommendation.href).toBe('/samples');
  });
});

describe('mobileNotifications & Telegram digest', () => {
  it('collects masked due alerts without leaking phone/FSSAI digits and formats clean Telegram digest', () => {
    const shopWithDigits: FboShop = {
      ...SAMPLE_SHOPS[0],
      shopName: 'Shri Ganesh Dairy 11524001000412',
    };
    const ins: InspectionRecord = {
      id: 'ins_1',
      shopId: 'shop_1',
      visitType: 'routine',
      visitDate: '2026-12-01',
      notes: '',
      defects: ['Dirty kitchen'],
      outcome: 'notice_sec32',
      noticeDueDate: '2026-12-10',
      answersReceivedDate: '2026-12-11',
      reinspectionDueDate: '2026-12-12',
      createdAt: 1000,
      updatedAt: 1000,
    };

    const masked = collectDueAlertsForNotification({
      shops: [shopWithDigits],
      inspections: [ins],
      samples: [],
      cases: [],
      referenceDateIso: '2026-12-12',
    });

    expect(masked).toHaveLength(1);
    expect(masked[0].shopLabel).not.toContain('11524001000412');
    expect(masked[0].urgency).toBe('urgent');

    const digest = buildDailyDigestText(masked, '2026-12-12');
    expect(digest).toContain('Due Today / Overdue (1)');
    expect(digest).toContain('Shri Ganesh Dairy');
    expect(digest).toContain('Re-Inspect');
  });
});

describe('marathiTools phonetic typing, search normalization & legacy detection', () => {
  it('transliterates common FDA Marathi vocabulary and arbitrary syllables cleanly', () => {
    expect(transliterateWordToMarathi('namaskar')).toBe('नमस्कार');
    expect(transliterateWordToMarathi('tapasani')).toBe('तपासणी');
    expect(transliterateWordToMarathi('panchnama')).toBe('पंचनामा');
    expect(transliterateWordToMarathi('swachhata')).toBe('स्वच्छता');
    expect(convertRomanTextToMarathi('tapasani madhye truti aali')).toBe('तपासणी मध्ये त्रुटी आली');

    const conv = convertWordBeforeCursor('dukan band', 'dukan'.length);
    expect(conv.nextText).toBe('दुकान band');
    expect(getMarathiWordSuggestions('tapasani')).toContain('तपासणी');
  });

  it('normalizes Marathi numerals, matra spaces & detects legacy KrutiDev ASCII PDFs', () => {
    expect(normalizeSearchText('त पा स णी  १२३')).toBe('त पा स णी 123');
    expect(normalizeSearchText('दि नां क  सु ध ा र णा')).toBe('दि नां क सु धा र णा');
    expect(looksLikeLegacyMarathiAscii('izfr, fnukad 12/12/2026 egksn; vUu व औषध')).toBe(true);
    expect(isExtractedPdfTextGarbled('izfr, fnukad 12/12/2026 egksn; vUu व औषध')).toBe(true);
  });
});

describe('registerParser & officer tagging workflow', () => {
  it('parses dual dates, typo years, inward numbers, yes/no flags, and Firm+Address blocks', () => {
    const dual = parseRegisterDateCell('16.04.2026 (04.05.2026)');
    expect(dual.primaryIso).toBe('2026-04-16');
    expect(dual.secondaryIso).toBe('2026-05-04');
    expect(dual.isYes).toBe(true);

    const multi = parseRegisterDateCell('13.07.2026              12.08.2026');
    expect(multi.allIsos).toEqual(['2026-07-13', '2026-08-12']);

    const typo = parseRegisterDateCell('10.06.206 (10.06.2026)');
    expect(typo.allIsos).toEqual(['2026-06-10']);
    expect(typo.warning).toContain('206');

    const inward = parseRegisterDateCell('89');
    expect(inward.inwardOrFlag).toBe('89');
    expect(inward.isYes).toBe(true);
    expect(inward.primaryIso).toBeUndefined();

    const noVal = parseRegisterDateCell('no');
    expect(noVal.isNoOrNa).toBe(true);
    expect(noVal.isYes).toBe(false);

    const firm = parseFirmAndAddressBlock(
      'M/S PANCHVATI BAKERY, MR MOHAMMAD IZHAR SHAIKH\r\nFNMA-169, SION KOLIWADA, Greater Mumbai Ward-F/N, Mumbai 400022'
    );
    expect(firm.shopName).toBe('M/S PANCHVATI BAKERY');
    expect(firm.ownerName).toContain('MOHAMMAD IZHAR');
    expect(firm.wardArea).toBe('Ward-F/N');
  });

  it('classifies all 5 register stages and filters alerts by officer + claimed tags', () => {
    const parsed = parseImprovementRegisterWorksheets([
      {
        name: 'Sheet2',
        rows: [
          [
            'Sr. No',
            'FSO Name',
            'Inspection Date',
            'Firm Name and Address',
            'Licence No.',
            'Improvement notice Date offline',
            'improvement Notic online upload date',
            'Reply Submitted by FBO Date',
            'Followup Inspection Date',
            'Reccommndation after Followup inspection',
            'Hearing Date IF any',
            'Hearing Order',
            'Post Inspection after if any',
            'Reccommndation',
            'Suspention',
            'Appel',
            'Remark',
            'Closed on Foscos',
          ],
          ['1', 'A.S.Jadhav', '02.04.2026', 'Alpha Bakery\nWard-F/N', '11517003000230', '06.04.2026', '08.04.2026', '89', '', '', 'NA', 'NA', 'NA', 'NA', 'NA', 'NA', '', ''],
          ['2', 'H.A.Yeole', '05.04.2026', 'Beta Foods\nWard-F/S', '11518003000150', '06.04.2026', '08.04.2026', 'yes', '10.05.2026', 'Improvement done', 'NA', 'NA', 'NA', 'NA', 'NA', 'NA', 'Closed', 'Yes'],
        ],
      },
    ]);

    expect(parsed).not.toBeNull();
    expect(parsed!.rows).toHaveLength(2);
    expect(parsed!.rows[0].stage).toBe('reply_received_reinspection_due');
    expect(parsed!.rows[0].replyInwardRef).toBe('89');
    expect(parsed!.rows[0].hearingOrder).toBe('NA');
    expect(parsed!.rows[0].postInspectionRaw).toBe('NA');
    expect(parsed!.rows[0].postRecommendation).toBe('NA');
    expect(parsed!.rows[0].suspensionStatus).toBe('NA');
    expect(parsed!.rows[0].appealStatus).toBe('NA');
    expect(parsed!.rows[1].stage).toBe('completed_closed');
    expect(parsed!.rows[1].rawFirmAndAddress).toBe('Beta Foods\nWard-F/S');

    // Officer tagging & alert filtering
    const otherFsoInspection = {
      id: 'ins_other',
      shopId: 'shop_1',
      visitType: 'routine' as const,
      visitDate: '2026-04-02',
      notes: '',
      defects: [],
      outcome: 'notice_sec32' as const,
      source: 'excel_register' as const,
      assignedFsoName: 'A.S.Jadhav',
      replyInwardRef: '89',
      replyReceivedFlag: true,
      createdAt: 1,
      updatedAt: 1,
    };
    const closedInspection = {
      ...otherFsoInspection,
      id: 'ins_closed',
      assignedFsoName: 'H.A.Yeole',
      closedOnFoscos: true,
    };

    expect(computeCombinedStage(otherFsoInspection)).toBe('reply_received_reinspection_due');
    expect(computeCombinedStage(closedInspection)).toBe('completed_closed');
    expect(isRecordForOfficer(otherFsoInspection, 'H.A.Yeole')).toBe(false);

    const taggedToHer = { ...otherFsoInspection, taggedToFsoName: 'H.A.Yeole' };
    expect(isRecordForOfficer(taggedToHer, 'H.A.Yeole')).toBe(true);

    const alertsForHer = collectDueAlertsForNotification({
      shops: [{ ...SAMPLE_SHOPS[0], id: 'shop_1', shopName: 'Alpha Bakery' }],
      inspections: [taggedToHer, closedInspection],
      samples: [],
      cases: [],
      activeOfficerName: 'H.A.Yeole',
      referenceDateIso: '2026-05-01',
    });

    expect(alertsForHer).toHaveLength(1);
    expect(alertsForHer[0].title).toContain('[Tagged from A.S.Jadhav]');
    expect(alertsForHer[0].title).toContain('Ref #89');
  });

  it('streams and parses real 51MB Zone 03 Improvement Register Excel without OOM when present', async () => {
    const samplePath = 'c:/Users/User/Downloads/6 - Improvement Register zone 03 2026-27.xlsx';
    if (!existsSync(samplePath)) return;

    const raw = readFileSync(samplePath);
    const arrayBuf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    const parsed = await parseImprovementRegisterFile(arrayBuf);

    expect(parsed).not.toBeNull();
    expect(parsed!.sheetName).toBe('Sheet2');
    expect(parsed!.rows).toHaveLength(306);
    expect(parsed!.detectedFsoNames).toEqual(['A.S.Jadhav', 'H.A.Yeole', 'P.P.Patil']);
    expect(parsed!.stageCounts.completed_closed).toBe(22);
    expect(parsed!.stageCounts.followup_done_pending_close).toBe(58);
    expect(parsed!.stageCounts.reply_received_reinspection_due).toBe(77);
    expect(parsed!.stageCounts.notice_issued_waiting_reply).toBe(139);
    expect(parsed!.stageCounts.notice_pending).toBe(10);
  }, 20000);

  it('builds View-First 18-column official rows across Excel + Manual + PDF sources and exports single-sheet Sheet2', async () => {
    const shops: FboShop[] = [
      {
        id: 'shop-1',
        shopName: 'M/s Annapurna Dairy',
        ownerName: 'Ramesh Shinde',
        fssaiNo: '11521003000111',
        phone: '9822000001',
        address: 'Shop 4, FC Road, Pune',
        wardArea: 'Zone 03',
        category: 'Dairy & Milk Products',
        noticeStatus: 'closed',
        assignedFsoName: 'H.A.Yeole',
        taggedToFsoName: 'S.P.Patil',
        createdAt: 1000,
        updatedAt: 2000,
      },
      {
        id: 'shop-2',
        shopName: 'M/s Shreeji Super Market',
        ownerName: 'Kishor Jain',
        fssaiNo: '11521003000071',
        phone: '9822000002',
        address: 'MG Road, Shivajinagar, Pune',
        wardArea: 'Zone 03',
        category: 'Retailer / Supermarket',
        noticeStatus: 'notice_sent',
        assignedFsoName: 'S.P.Patil',
        createdAt: 1000,
        updatedAt: 2000,
      },
      {
        id: 'shop-3',
        shopName: 'M/s Balaji Bakery',
        ownerName: 'Suresh Kale',
        fssaiNo: '11521003000999',
        phone: '9822000003',
        address: 'Karve Nagar, Pune',
        wardArea: 'Zone 03',
        category: 'Bakery',
        noticeStatus: 'notice_sent',
        assignedFsoName: 'A.S.Jadhav',
        createdAt: 1000,
        updatedAt: 2000,
      },
    ];

    const inspections: InspectionRecord[] = [
      {
        id: 'ins-excel',
        shopId: 'shop-1',
        visitType: 'routine',
        visitDate: '2026-04-03',
        notes: 'Initial register inspection',
        defects: ['Pest proof mesh'],
        outcome: 'notice_sec32',
        source: 'excel_register',
        registerSrNo: '101',
        assignedFsoName: 'H.A.Yeole',
        taggedToFsoName: 'S.P.Patil',
        noticeOfflineDate: '2026-04-06',
        noticeOnlineDate: '2026-04-07',
        answersReceivedDate: '2026-04-20',
        replyInwardRef: 'INW/42',
        reinspectionCompletedDate: '2026-04-25',
        followupRecommendation: 'All defects complied',
        hearingDate: '2026-04-28',
        hearingOrder: 'Dropped',
        postInspectionDate: '2026-04-30',
        postRecommendation: 'Satisfactory',
        suspensionStatus: 'No',
        appealStatus: 'Nil',
        finalRemark: 'Closed after compliance',
        closedOnFoscos: true,
        createdAt: 1000,
        updatedAt: 2000,
      },
      {
        id: 'ins-manual',
        shopId: 'shop-2',
        visitType: 'routine',
        visitDate: '2026-12-10',
        notes: 'Cold storage temperature deviation',
        defects: ['Thermometer missing'],
        outcome: 'notice_sec32',
        source: 'manual',
        assignedFsoName: 'S.P.Patil',
        noticeOfflineDate: '2026-12-10',
        createdAt: 3000,
        updatedAt: 3000,
      },
      {
        id: 'ins-pdf',
        shopId: 'shop-3',
        visitType: 'complaint',
        visitDate: '2026-12-11',
        notes: 'FoSCoRIS portal upload',
        defects: ['Hygiene'],
        outcome: 'notice_sec32',
        source: 'pdf_upload',
        assignedFsoName: 'A.S.Jadhav',
        noticeOnlineDate: '2026-12-11',
        createdAt: 4000,
        updatedAt: 4000,
      },
    ];

    const myRows = buildOfficialRegisterPreviewRows({
      shops,
      inspections,
      files: [],
      scope: 'my',
      statusFilter: 'all',
      activeOfficer: 'S.P.Patil',
    });

    expect(myRows).toHaveLength(2);
    expect(myRows[0].cells).toHaveLength(18);
    expect(myRows[0].cells[0]).toBe('1');
    expect(myRows[0].cells[1]).toBe('S.P.Patil');
    expect(myRows[0].cells[2]).toBe('03.04.2026');
    expect(myRows[0].cells[5]).toBe('06.04.2026');
    expect(myRows[0].cells[6]).toBe('07.04.2026');
    expect(myRows[0].cells[7]).toBe('20.04.2026 (INW/42)');
    expect(myRows[0].cells[8]).toBe('25.04.2026');
    expect(myRows[0].cells[10]).toBe('28.04.2026');
    expect(myRows[0].cells[16]).toBe('Closed after compliance');
    expect(myRows[0].cells[17]).toBe('Yes');

    expect(myRows[1].sourceLabel).toBe('Manual Entry');
    expect(myRows[1].cells[0]).toBe('2');
    expect(myRows[1].cells[2]).toBe('10.12.2026');
    expect(myRows[1].cells[3]).toContain('M/s Shreeji Super Market');
    expect(myRows[1].cells[17]).toBe('');

    const allRows = buildOfficialRegisterPreviewRows({
      shops,
      inspections,
      files: [],
      scope: 'all',
      statusFilter: 'all',
      activeOfficer: 'S.P.Patil',
    });
    expect(allRows).toHaveLength(3);
    expect(allRows.map((r) => r.sourceLabel)).toContain('PDF / Word Upload');

    const { blob, fileName } = await buildExactFormatCombinedRegisterBlob({
      rows: allRows,
      scope: 'all',
      statusFilter: 'all',
      activeOfficer: 'S.P.Patil',
    });
    expect(fileName).toMatch(/^Improvement_Register_Zone_All_\d{4}-\d{2}-\d{2}\.xlsx$/);

    const parsedBack = await streamParseXlsxWorkbook(await blob.arrayBuffer());
    expect(parsedBack).toHaveLength(1);
    expect(parsedBack[0].name).toBe('Sheet2');

    const exportedRows = parsedBack[0].rows;
    expect(exportedRows).toHaveLength(4);
    expect(exportedRows[0]).toEqual([...OFFICIAL_REGISTER_HEADERS]);
    const reimportedClean = parseImprovementRegisterWorksheets(parsedBack);
    expect(reimportedClean).not.toBeNull();
    expect(reimportedClean!.rows).toHaveLength(3);
    expect(reimportedClean!.rows[0].postRecommendation).toBe('Satisfactory');
    expect(reimportedClean!.rows[0].suspensionStatus).toBe('No');
    expect(reimportedClean!.rows[0].appealStatus).toBe('Nil');
    expect(reimportedClean!.rows[0].closedOnFoscos).toBe(true);
    expect(exportedRows[1][0]).toBe('1');
    expect(exportedRows[1][1]).toBe('S.P.Patil');
    expect(exportedRows[1][2]).toBe('03.04.2026');
    expect(exportedRows[1][17]).toBe('Yes');
    expect(exportedRows[2][0]).toBe('2');
    expect(exportedRows[2][2]).toBe('10.12.2026');
    expect(exportedRows[3][0]).toBe('3');
    expect(exportedRows[3][1]).toBe('A.S.Jadhav');
    expect(exportedRows[3][6]).toBe('11.12.2026');

    // Filtered pending subset or whitespace registerSrNo also renumbers sequentially 1..N
    const pendingWithBlankSr = buildOfficialRegisterPreviewRows({
      shops,
      inspections: [{ ...inspections[1], registerSrNo: '   ' }, inspections[2]],
      files: [],
      scope: 'all',
      statusFilter: 'pending',
      activeOfficer: 'S.P.Patil',
    });
    expect(pendingWithBlankSr.map((r) => r.cells[0])).toEqual(['1', '2']);

    // Extra custom columns (Columns S, T...) round-trip cleanly alongside the 18 official columns
    const withCustomIns: InspectionRecord[] = [
      {
        ...inspections[0],
        extraFields: {
          [`${CUSTOM_REGISTER_COL_PREFIX}Fine Rs`]: '5000',
          [`${CUSTOM_REGISTER_COL_PREFIX}Sample Ref`]: 'PNQ-88',
        },
      },
      inspections[1],
    ];
    const extraCols = collectCustomRegisterColumns(
      { customRegisterColumns: ['Fine Rs'] },
      withCustomIns
    );
    expect(extraCols).toEqual(['Fine Rs', 'Sample Ref']);

    const customRows = buildOfficialRegisterPreviewRows({
      shops,
      inspections: withCustomIns,
      files: [],
      scope: 'all',
      statusFilter: 'all',
      activeOfficer: 'S.P.Patil',
      customColumns: extraCols,
    });
    expect(customRows[0].customCells).toEqual(['5000', 'PNQ-88']);
    expect(customRows[1].customCells).toEqual(['', '']);

    const customExport = await buildExactFormatCombinedRegisterBlob({
      rows: customRows,
      scope: 'all',
      statusFilter: 'all',
      activeOfficer: 'S.P.Patil',
      customColumns: extraCols,
    });
    const parsedCustom = await streamParseXlsxWorkbook(await customExport.blob.arrayBuffer());
    expect(parsedCustom[0].rows[0]).toEqual([...OFFICIAL_REGISTER_HEADERS, 'Fine Rs', 'Sample Ref']);
    expect(parsedCustom[0].rows[1][18]).toBe('5000');
    expect(parsedCustom[0].rows[1][19]).toBe('PNQ-88');
  });

  it('flags blank FSO Name rows in Excel validation and filters Shop Folders by selected officer', () => {
    const parsed = parseImprovementRegisterWorksheets([
      {
        name: 'Sheet2',
        rows: [
          ['Sr. No', 'FSO Name', 'Inspection Date', 'Firm Name and Address', 'Licence No.', 'Closed on Foscos'],
          ['1', '', '04.04.2026', 'Missing Officer Mart\nWard-F/N', '11521003000101', ''],
          ['2', 'P.P.Patil', '05.04.2026', 'Patil Dairy\nWard-F/N', '11521003000102', ''],
        ],
      },
    ]);

    expect(parsed).not.toBeNull();
    expect(parsed!.blankFsoRowCount).toBe(1);
    expect(parsed!.blankFsoSampleFirms).toEqual(['Missing Officer Mart']);
    expect(parsed!.detectedFsoNames).toEqual(['P.P.Patil']);
    expect(parsed!.rows[0].isFsoBlank).toBe(true);
    expect(parsed!.rows[0].fsoName).toBe('');
    expect(parsed!.rows[0].dataQualityNotes).toContain('Blank FSO Name — assign later');

    expect(isBlankOfficerName('')).toBe(true);
    expect(isBlankOfficerName('Unassigned FSO')).toBe(true);
    expect(isBlankOfficerName('P.P.Patil')).toBe(false);

    const sampleShopList: FboShop[] = [
      {
        id: 's1',
        shopName: 'Blank Officer Shop',
        ownerName: '',
        fssaiNo: '11521003000101',
        phone: '',
        address: 'Matunga',
        wardArea: 'Ward-F/N',
        category: 'General',
        noticeStatus: 'notice_sent',
        assignedFsoName: 'Unassigned FSO',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 's2',
        shopName: 'Patil Dairy',
        ownerName: '',
        fssaiNo: '11521003000102',
        phone: '',
        address: 'Dadar',
        wardArea: 'Ward-F/N',
        category: 'General',
        noticeStatus: 'notice_sent',
        assignedFsoName: 'P.P.Patil',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 's3',
        shopName: 'Tagged Dairy',
        ownerName: '',
        fssaiNo: '11521003000103',
        phone: '',
        address: 'Sion',
        wardArea: 'Ward-F/N',
        category: 'General',
        noticeStatus: 'notice_sent',
        assignedFsoName: 'H.A.Yeole',
        taggedToFsoName: 'P.P.Patil',
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    expect(getEffectiveShopOfficer(sampleShopList[0])).toBe('');
    expect(getEffectiveShopOfficer(sampleShopList[1])).toBe('P.P.Patil');
    expect(getEffectiveShopOfficer(sampleShopList[2])).toBe('P.P.Patil');
    expect(sampleShopList.filter((s) => isShopForOfficer(s, 'P.P.Patil')).map((s) => s.id)).toEqual([
      's2',
      's3',
    ]);
  });

  it('validates FSSAI, phone, non-negative numbers, ISO dates, and unique sample codes', () => {
    expect(sanitizeFssaiInput('1152-4001-0004-12abc')).toBe('11524001000412');
    expect(validateFssaiOptional('')).toBeNull();
    expect(validateFssaiOptional('11524001000412')).toBeNull();
    expect(validateFssaiOptional('12345')).not.toBeNull();

    expect(sanitizePhoneInput('+91 98220-11223')).toBe('+919822011223');
    expect(validatePhoneOptional('+919822011223')).toBeNull();
    expect(validatePhoneOptional('9822011223')).toBeNull();
    expect(validatePhoneOptional('123')).not.toBeNull();

    expect(clampNonNegativeNumber('-500')).toBe(0);
    expect(clampNonNegativeNumber('320.5')).toBe(320.5);
    expect(isValidIsoDate('2026-02-31')).toBe(false);
    expect(isValidIsoDate('2026-12-13')).toBe(true);

    expect(nextUniqueSampleCode(['SMP-2026-001', 'SMP-2026-004'], 'SMP-2026')).toBe('SMP-2026-005');
  });

  it('guards addDaysISO on invalid dates and masks +91 phones / spaced FSSAI without corrupting prose', () => {
    expect(addDaysISO('', 14)).toBe('');
    expect(addDaysISO('invalid-date', 14)).toBe('');
    expect(addDaysISO('2026-12-10', 14)).toBe('2026-12-24');

    const shopsWithShortName: FboShop[] = [
      ...SAMPLE_SHOPS,
      {
        id: 'shop_short',
        shopName: 'Pan',
        ownerName: 'Ram',
        fssaiNo: '11521003000099',
        phone: '',
        address: 'Main Road',
        wardArea: 'Ward A',
        category: 'General',
        noticeStatus: 'none',
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const raw =
      'Seized 5kg paneer from Shri Ganesh Dairy & Sweets, PAN ABCDE1234F, FSSAI 1152 4001 0004 12, phone +919822011223.';
    const { maskedText, replacements } = maskSensitiveText(raw, shopsWithShortName);
    expect(maskedText).toContain('paneer');
    expect(maskedText).not.toContain('9822011223');
    expect(maskedText).not.toContain('1152 4001 0004 12');
    expect(maskedText).not.toContain('ABCDE1234F');
    expect(unmaskSensitiveText(maskedText, replacements)).toBe(raw);
  });

  it('never merges distinct 14-digit FSSAI shops while preserving truncated OCR license deduplication', () => {
    const distinctShops: FboShop[] = [
      {
        id: 'a',
        shopName: 'Balaji',
        ownerName: '',
        fssaiNo: '11521003000111',
        phone: '',
        address: 'Road 1',
        wardArea: 'Zone 1',
        category: 'General',
        noticeStatus: 'none',
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: 'b',
        shopName: 'Balaji Dairy',
        ownerName: '',
        fssaiNo: '11521003000222',
        phone: '',
        address: 'Road 2',
        wardArea: 'Zone 2',
        category: 'General',
        noticeStatus: 'none',
        createdAt: 2,
        updatedAt: 2,
      },
      {
        id: 'c',
        shopName: 'Patil Mart',
        ownerName: '',
        fssaiNo: '11521003000999',
        phone: '',
        address: 'Road 3',
        wardArea: 'Zone 3',
        category: 'General',
        noticeStatus: 'none',
        createdAt: 3,
        updatedAt: 3,
      },
      {
        id: 'd',
        shopName: 'Patil Mart Duplicate OCR',
        ownerName: '',
        fssaiNo: '1521003000999',
        phone: '',
        address: 'Road 3',
        wardArea: 'Zone 3',
        category: 'General',
        noticeStatus: 'none',
        createdAt: 4,
        updatedAt: 4,
      },
    ];

    const clusters = findDuplicateShopClusters(distinctShops);
    expect(clusters).toHaveLength(1);
    expect(clusters[0].map((s) => s.id).sort()).toEqual(['c', 'd']);
  });

  it('rejects malformed backup encoding cleanly and round-trips signed session tokens', async () => {
    const badEnvelope = JSON.stringify({
      format: 'FSO_ENCRYPTED_BACKUP_V1',
      kdf: 'PBKDF2-SHA256',
      iterations: 999999999,
      saltB64: '!!!not-base64!!!',
      ivB64: 'AAAA',
      dataB64: 'AAAA',
    });
    await expect(decryptBytesWithPassword(badEnvelope, 'pass1234')).rejects.toThrow(BackupPasswordError);

    const token = await createSessionToken('fso');
    const ok = await verifySessionToken(token);
    expect(ok).toEqual({ valid: true, userId: 'fso' });
    const tampered = await verifySessionToken(`${token.slice(0, -2)}xx`);
    expect(tampered.valid).toBe(false);

    // Changing FSO_ACCESS_PASSWORD must invalidate active tokens even if AUTH_SECRET stays constant
    const prevAuthSecret = process.env.AUTH_SECRET;
    const prevAccessPass = process.env.FSO_ACCESS_PASSWORD;
    try {
      process.env.AUTH_SECRET = 'fixed-secret-xyz';
      process.env.FSO_ACCESS_PASSWORD = 'old-password-1';
      const oldSession = await createSessionToken('fso');
      expect((await verifySessionToken(oldSession)).valid).toBe(true);

      process.env.FSO_ACCESS_PASSWORD = 'new-password-2';
      expect((await verifySessionToken(oldSession)).valid).toBe(false);
    } finally {
      if (prevAuthSecret === undefined) delete process.env.AUTH_SECRET;
      else process.env.AUTH_SECRET = prevAuthSecret;
      if (prevAccessPass === undefined) delete process.env.FSO_ACCESS_PASSWORD;
      else process.env.FSO_ACCESS_PASSWORD = prevAccessPass;
    }
  });
});
