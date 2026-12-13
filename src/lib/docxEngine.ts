import Docxtemplater from 'docxtemplater';
import PizZip from 'pizzip';
import { db, formatDisplayDate, todayISO, uid } from './db';
import type { DocCategory, FboShop, OfficerProfile, SampleRecord, StoredFile } from './types';

export type DocTemplateType =
  | 'inspection_116'
  | 'non_compliance'
  | 'sec32_draft'
  | 'complaint_resolution'
  | 'form_va'
  | 'vendor_disclosure'
  | 'cash_memo'
  | 'form_vi'
  | 'specimen_seal'
  | 'panchnama'
  | 'seizure_memo'
  | 'seizure_order_form_iii'
  | 'bsa_sec63'
  | 'fbo_compliance_reply'
  | 'fbo_self_audit'
  | 'fbo_annexure_list'
  | 'fbo_cleaning_schedule'
  | 'fbo_temp_log';

export type DocSectionGroup = 'fso' | 'fbo';

export interface DocTypeDefinition {
  id: DocTemplateType;
  sectionGroup: DocSectionGroup;
  title: string;
  subtitle: string;
  vaultCategory: DocCategory;
  defaultFilePrefix: string;
  realTemplateUrl?: string;
}

export const DOC_TYPE_DEFINITIONS: DocTypeDefinition[] = [
  {
    id: 'inspection_116',
    sectionGroup: 'fso',
    title: 'FoSCoS Inspection Report (116 Marks)',
    subtitle: 'Official 116-mark Schedule 4 scoring & observations sheet',
    vaultCategory: 'portal_inspection',
    defaultFilePrefix: 'FoSCoS_Inspection_116_Marks',
    realTemplateUrl: '/templates/02_Inspection_Report_116_Marks.docx',
  },
  {
    id: 'non_compliance',
    sectionGroup: 'fso',
    title: 'Non-Compliance & Inspection Report',
    subtitle: 'Bilingual spot observations & violations summary',
    vaultCategory: 'portal_inspection',
    defaultFilePrefix: 'NonCompliance_Report',
    realTemplateUrl: '/templates/Non_Compliance_Report_Template.docx',
  },
  {
    id: 'sec32_draft',
    sectionGroup: 'fso',
    title: 'Sec 32 Improvement Notice Draft (to DO)',
    subtitle: 'Draft proposal & compliance notice (min 14 days)',
    vaultCategory: 'notice_sec32',
    defaultFilePrefix: 'Sec32_Improvement_Notice',
    realTemplateUrl: '/templates/Sec32_Improvement_Notice_Template.docx',
  },
  {
    id: 'complaint_resolution',
    sectionGroup: 'fso',
    title: 'FoSCoS Complaint Reply Letter (तक्रार उत्तर)',
    subtitle: 'Official Marathi FDA closure reply to complainant',
    vaultCategory: 'portal_inspection',
    defaultFilePrefix: 'Complaint_Resolution_Reply',
    realTemplateUrl: '/templates/01_Complaint_Resolution_Letter.docx',
  },
  {
    id: 'form_va',
    sectionGroup: 'fso',
    title: 'Form V-A (Sampling Notice to FBO)',
    subtitle: 'Rule 2.4.1(3) official statutory sampling notice',
    vaultCategory: 'form_va',
    defaultFilePrefix: 'Form_VA_Sampling_Notice',
    realTemplateUrl: '/templates/03_Form_VA_Sampling_Notice.docx',
  },
  {
    id: 'vendor_disclosure',
    sectionGroup: 'fso',
    title: 'Notice — Vendor Disclosure & 4th Part',
    subtitle: 'Rule 2.4.1(4) supplier bill & 3-day NABL option',
    vaultCategory: 'notice_sec32',
    defaultFilePrefix: 'Notice_Vendor_Disclosure',
    realTemplateUrl: '/templates/04_Notice_Vendor_Disclosure.docx',
  },
  {
    id: 'cash_memo',
    sectionGroup: 'fso',
    title: 'Sample Purchase Cash Memo (₹ Receipt)',
    subtitle: 'Official vendor receipt for sample reimbursement',
    vaultCategory: 'purchase_bill',
    defaultFilePrefix: 'Sample_Cash_Memo',
    realTemplateUrl: '/templates/05_Cash_Memo.docx',
  },
  {
    id: 'form_vi',
    sectionGroup: 'fso',
    title: 'Form VI (Memorandum to Food Analyst)',
    subtitle: 'Rule 2.4.1(9) confidential sample code memo',
    vaultCategory: 'form_vi',
    defaultFilePrefix: 'Form_VI_Memo',
  },
  {
    id: 'specimen_seal',
    sectionGroup: 'fso',
    title: 'Specimen Seal Impression Cover Note',
    subtitle: 'Separate sealed cover impression for FA & DO',
    vaultCategory: 'dispatch_slip',
    defaultFilePrefix: 'Specimen_Seal_Note',
  },
  {
    id: 'panchnama',
    sectionGroup: 'fso',
    title: 'Marathi / Bilingual Panchnama (पंचनामा)',
    subtitle: 'Sec 38 spot evidence record with two panchas',
    vaultCategory: 'panchnama',
    defaultFilePrefix: 'Panchnama',
    realTemplateUrl: '/templates/Panchnama_Marathi_English_Template.docx',
  },
  {
    id: 'seizure_memo',
    sectionGroup: 'fso',
    title: 'Form II — Seizure Memo (Rule 2.3.1)',
    subtitle: 'Sec 38 official inventory, custody & destruction memo',
    vaultCategory: 'seizure_memo',
    defaultFilePrefix: 'Form_II_Seizure_Memo',
    realTemplateUrl: '/templates/06_Seizure_Memo_Form_II.docx',
  },
  {
    id: 'seizure_order_form_iii',
    sectionGroup: 'fso',
    title: 'Form III — Order of Seizure (Rule 2.3.2)',
    subtitle: 'Sec 38(1)(c) safe custody direction order to FBO',
    vaultCategory: 'seizure_memo',
    defaultFilePrefix: 'Form_III_Order_Of_Seizure',
    realTemplateUrl: '/templates/07_Order_of_Seizure_Form_III.docx',
  },
  {
    id: 'bsa_sec63',
    sectionGroup: 'fso',
    title: 'BSA 2023 Sec 63 Photo Evidence Certificate',
    subtitle: 'Digital photo hash & GPS timestamp certification',
    vaultCategory: 'other',
    defaultFilePrefix: 'BSA_Sec63_Certificate',
  },
  // FBO Compliance Documents (Point-wise Answers & Annexures Format)
  {
    id: 'fbo_compliance_reply',
    sectionGroup: 'fbo',
    title: 'Improvement Notice Answer / Compliance Reply (पूर्तता खुलासा)',
    subtitle: 'Point-wise Sec 32 compliance answers table with annexures',
    vaultCategory: 'fbo_answers',
    defaultFilePrefix: 'FBO_Improvement_Notice_Answer',
  },
  {
    id: 'fbo_self_audit',
    sectionGroup: 'fbo',
    title: 'Internal Self-Audit Checklist (स्व-लेखापरीक्षण सूची)',
    subtitle: 'Monthly Schedule 4 audit (Yes / No / N/A + Action Plan)',
    vaultCategory: 'self_audit_checklist',
    defaultFilePrefix: 'FBO_Self_Audit_Checklist',
  },
  {
    id: 'fbo_annexure_list',
    sectionGroup: 'fbo',
    title: 'List of Annexures (संलग्नक सूची A–N)',
    subtitle: 'Index of attached compliance proofs against Notice Sr. Nos.',
    vaultCategory: 'annexure_list',
    defaultFilePrefix: 'FBO_List_Of_Annexures',
  },
  {
    id: 'fbo_cleaning_schedule',
    sectionGroup: 'fbo',
    title: 'Monthly Cleaning Schedule & Checklist (मासिक स्वच्छता)',
    subtitle: '31-day Marathi register (Kitchen, Store, Fridge, Seating)',
    vaultCategory: 'cleaning_checklist',
    defaultFilePrefix: 'FBO_Monthly_Cleaning_Checklist',
  },
  {
    id: 'fbo_temp_log',
    sectionGroup: 'fbo',
    title: 'Monthly Fridge Temperature Log (तापमान नोंद तक्ता)',
    subtitle: '31-day Marathi register (Chilled ≤5°C / Freezer ≤-18°C)',
    vaultCategory: 'temp_log_checklist',
    defaultFilePrefix: 'FBO_Monthly_Temp_Log',
  },
];

export interface DocBuilderInput {
  docType: DocTemplateType;
  docDate: string;
  refNo: string;
  defectsText: string;
  notesText: string;
  daysGiven: number;
  sampleCode: string;
  foodItem: string;
  sampleQty: string;
  retailCostRs: string;
  preservativeAdded: string;
  sealImpressionNo: string;
  pancha1: string;
  pancha2: string;
  seizedItemsText: string;
  seizureAction: 'seized_custody' | 'destroyed_perishable';
}

export interface RenderedDocTable {
  caption?: string;
  headers: string[];
  rows: string[][];
}

export interface RenderedDocModel {
  headerLines: string[];
  title: string;
  subtitle: string;
  refLine: string;
  metaRows: { label: string; value: string }[];
  bodyParagraphs: string[];
  tables?: RenderedDocTable[];
  signatures: string[];
}

export function buildDocPreviewModel(
  input: DocBuilderInput,
  profile: OfficerProfile,
  shop: FboShop,
  shopPhotos: StoredFile[],
  linkedSample?: SampleRecord
): RenderedDocModel {
  const officerName = profile.name || '________________________';
  const designation = profile.designation || 'Food Safety Officer';
  const area = [profile.talukaWard, profile.district].filter(Boolean).join(', ') || 'Maharashtra';
  const officeAddr =
    profile.officeAddress || 'Office of Assistant Commissioner (Food), Food & Drug Administration, Maharashtra';
  const dateDisplay = formatDisplayDate(input.docDate || todayISO());

  const commonHeader = [
    'FOOD AND DRUG ADMINISTRATION, MAHARASHTRA STATE',
    'अन्न व औषध प्रशासन, महाराष्ट्र राज्य',
    officeAddr,
  ];

  const baseShopMeta = [
    { label: 'FBO / Shop Name', value: shop.shopName },
    { label: 'Owner / Proprietor', value: shop.ownerName || '—' },
    { label: 'FSSAI License / Reg No.', value: shop.fssaiNo || 'Unlicensed / Not Provided' },
    { label: 'Premises Address', value: [shop.address, shop.wardArea].filter(Boolean).join(', ') || '—' },
    { label: 'FSO Name & Area', value: `${officerName} (${designation}, ${area})` },
  ];

  const sCode = input.sampleCode || linkedSample?.sampleCode || '________';
  const fItem = input.foodItem || linkedSample?.foodItem || '________';
  const sQty = input.sampleQty || linkedSample?.quantityText || '________';
  const rCost = input.retailCostRs || (linkedSample ? String(linkedSample.retailCostRs) : '0');

  switch (input.docType) {
    case 'inspection_116':
      return {
        headerLines: commonHeader,
        title: 'FoSCoS AUTO-GENERATED INSPECTION REPORT (116 MARKS)',
        subtitle: 'Schedule 4 Checklist: Design, Operation, Sanitation, Personal Hygiene & Training',
        refLine: `Report ID: ${input.refNo || 'FoSCoS/INSP/____'}   |   Inspection Date: ${dateDisplay}`,
        metaRows: [
          ...baseShopMeta,
          { label: 'Total Marks / Compliance', value: 'Total Marks: 116   |   Obtained: ____   |   Result: [ ] Compliance  [ ] Non-Compliance' },
        ],
        bodyParagraphs: [
          `Checklist Sections Covered in Official 116-Mark Word Output (.docx):\n1. Design & Facilities (15 parameters)  2. Control of Operation (17 parameters)  3. Maintenance & Sanitation (7 parameters)  4. Personal Hygiene (4 parameters)  5. Training & Record Keeping (4 parameters).`,
          `Section Observations / Violations Noted:`,
          input.defectsText.trim() || '(Record inspection observations across Design, Kitchen Hygiene, Temperature, Pest Control & Records)',
          input.notesText.trim() ? `Additional Remarks: ${input.notesText.trim()}` : '',
        ].filter(Boolean),
        signatures: [
          `Vendor / Owner Signature\n(${shop.ownerName || shop.shopName})`,
          `Witness (Pancha):\n${input.pancha1 || '________________'}`,
          `Yours faithfully,\n${officerName}\n${designation}, ${area}`,
        ],
      };

    case 'complaint_resolution':
      return {
        headerLines: [
          'महाराष्ट्र शासन · अन्न व औषध प्रशासन, महाराष्ट्र राज्य',
          'GOVERNMENT OF MAHARASHTRA · FOOD & DRUG ADMINISTRATION',
          officeAddr,
        ],
        title: 'FoSCoS तक्रार निवारण उत्तर पत्र / COMPLAINT RESOLUTION LETTER',
        subtitle: 'विषय: अन्न सुरक्षा व मानके कायदा २००६, नियम व नियमन २०११ अंतर्गत FoSCoS तक्रार',
        refLine: `जा.क्र. / Outward Ref: अमुमाका/प्रिपपा/त.उ/${input.refNo || '____'}/२०२६   |   दिनांक: ${dateDisplay}`,
        metaRows: [
          { label: 'प्रति (Complainant)', value: 'Complainant Name / Mobile / Email (fill in Word or Remarks)' },
          { label: 'तपासलेली आस्थापना (FBO)', value: `${shop.shopName} (${shop.fssaiNo || 'FSSAI No. —'})` },
          { label: 'पत्ता (Address)', value: [shop.address, shop.wardArea].filter(Boolean).join(', ') || '—' },
          { label: 'तक्रार संदर्भ / Ticket Notes', value: input.notesText.trim() || 'FoSCoS प्रणालीवर प्राप्त तक्रार' },
        ],
        bodyParagraphs: [
          `महोदय,`,
          `आपणांस कळविण्यात येते की, ${shop.shopName}, ${shop.address || area} या आस्थापनेची दिनांक ${dateDisplay} रोजी अन्न सुरक्षा व मानके कायदा २००६, नियम व नियमन २०११ अंतर्गत तक्रारीच्या अनुषंगाने सखोल तपासणी करण्यात आली आहे.`,
          input.defectsText.trim()
            ? `तपासणीत आढळलेले मुद्दे: ${input.defectsText.trim()}`
            : `या तपासणीनुसार सदर आस्थापनेवर अन्न सुरक्षा व मानके कायदा २००६, नियम व नियमन २०११ अंतर्गत नियमानुसार पुढील कारवाई करण्यात येत आहे.`,
          `आपण प्रशासनास केलेल्या सहकार्याबद्दल आपले धन्यवाद.`,
        ].filter(Boolean),
        signatures: [
          `आपली / आपला,\n(${officerName})\nअन्न सुरक्षा अधिकारी, अन्न व औषध प्रशासन (म.रा.), ${profile.district || area}`,
        ],
      };

    case 'vendor_disclosure':
      return {
        headerLines: commonHeader,
        title: 'NOTICE TO VENDOR — SUPPLIER DISCLOSURE & 4TH SAMPLE PART',
        subtitle: '(See Rule 2.4.1(4) & Rule 2.4.5 of FSS Rules, 2011)',
        refLine: `From Ref: ${input.refNo || 'FDA/VEND/____'}   |   Date: ${dateDisplay}`,
        metaRows: [
          ...baseShopMeta,
          { label: 'Article of Food & Qty', value: `${fItem} (${sQty})` },
          { label: 'D.O. Slip Code & Sr. No.', value: `${sCode}   |   Sr. No: ${input.refNo || '____'}` },
        ],
        bodyParagraphs: [
          `To, ${shop.shopName} (${shop.ownerName || 'Owner'}), ${shop.address || ''}`,
          `Sir, Today (${dateDisplay}), I am drawing the sample(s) of food article "${fItem}" (${sQty}) [DO Slip Code: ${sCode}] from your premises recorded above in Form V-A.`,
          `1. Now, you are requested to disclose the name, address, and other particulars of the person from whom you have purchased the above article(s) of food along with a copy of purchase bill or invoice, if any, to the undersigned immediately.`,
          `2. You are also requested to intimate undersigned immediately if you desire to get analyzed the fourth part of any of the above said sample(s) from any NABL accredited / FSSAI notified laboratory and to pay the prescribed cost as per Rule 2.4.5 within three days from the date of sampling.`,
          input.notesText.trim() ? `Remarks: ${input.notesText.trim()}` : '',
        ].filter(Boolean),
        signatures: [
          `Vendor Acknowledgment\n(${shop.ownerName || 'FBO'})`,
          `Witness:\n${input.pancha1 || '________________'}`,
          `Yours faithfully,\n${officerName}\n${designation}, ${profile.district || area}`,
        ],
      };

    case 'cash_memo':
      return {
        headerLines: commonHeader,
        title: 'OFFICIAL SAMPLE PURCHASE CASH MEMO',
        subtitle: 'Receipt for Food Article Purchased Under Section 47 FSS Act, 2006',
        refLine: `Date: ${dateDisplay}   |   Ref / Sample Code: ${sCode}`,
        metaRows: [
          { label: 'To (Purchasing Officer)', value: `${officerName}, ${designation}, FDA ${profile.district || area}` },
          { label: 'From Vendor (M/s)', value: `${shop.shopName} (${shop.address || '—'})` },
          { label: 'Sr. No. 1 — Food Article', value: fItem },
          { label: 'Quantity & Cost Paid (₹)', value: `${sQty}   |   Rs. ${rCost}/-` },
        ],
        bodyParagraphs: [
          `Received Rs. ${rCost}/- towards the cost of sample of "${fItem}" (Quantity: ${sQty}) drawn by the Food Safety Officer for laboratory analysis on ${dateDisplay}.`,
          input.notesText.trim() ? `Notes: ${input.notesText.trim()}` : '',
        ].filter(Boolean),
        signatures: [
          `Vendor Signature\n(${shop.ownerName || shop.shopName})`,
          `Witness (Pancha):\n${input.pancha1 || '________________'}`,
        ],
      };

    case 'seizure_order_form_iii':
      return {
        headerLines: commonHeader,
        title: 'FORM III — FORM OF ORDER OF SEIZURE',
        subtitle: '[Refer Rule 2.3.2(1)] · Section 38(1)(c) Safe Custody Direction Order',
        refLine: `Batch / Sample Ref: ${sCode}   |   Date: ${dateDisplay}`,
        metaRows: [
          ...baseShopMeta,
          { label: 'Seized Stock / Article', value: input.seizedItemsText.trim() || fItem },
          { label: 'Qty & Batch / No. of Units', value: `${sQty}   |   Code: ${sCode}` },
          { label: 'Witness (Pancha)', value: input.pancha1 || '________________' },
        ],
        bodyParagraphs: [
          `To, ${shop.shopName} (${shop.ownerName || 'FBO'}), ${shop.address || ''}`,
          `Whereas below-mentioned articles of food (${input.seizedItemsText.trim() || fItem}) intended for sale which is in your possession appears to me to be adulterated / misbranded in violation of FSS Act, 2006:`,
          input.defectsText.trim() || `Contravention Details / Remarks: ${input.notesText.trim() || 'Section 38 FSS Act inspection findings'}`,
          `Now therefore under clause (c) of sub-section (1) of section 38 of the Food Safety and Standards Act, 2006 (34 of 2006), I hereby direct you to keep in your safe custody the said sealed stock subject to such orders as may be issued subsequently in relation thereto.`,
        ].filter(Boolean),
        signatures: [
          `Vendor Signature\n(${shop.ownerName || shop.shopName})`,
          `Witness:\n${input.pancha1 || '________________'}`,
          `(${officerName})\n${designation}, Area ${shop.wardArea || area}\nPlace: ${profile.district || 'Maharashtra'}`,
        ],
      };

    case 'non_compliance':
      return {
        headerLines: commonHeader,
        title: 'INSPECTION & NON-COMPLIANCE REPORT (SEC 38)',
        subtitle: 'तपासणी व त्रुटी अहवाल (अन्न सुरक्षा व मानदे कायदा, २००६)',
        refLine: `Ref No: ${input.refNo || 'FDA/FSO/INSP/____'}   |   Date: ${dateDisplay}`,
        metaRows: baseShopMeta,
        bodyParagraphs: [
          `1. On ${dateDisplay}, an inspection under Section 38 of the Food Safety and Standards Act, 2006 was conducted at the above-mentioned Food Business Operator (FBO) premises.`,
          `2. Observed Non-Compliances / Violations (आढळलेल्या त्रुटी):`,
          input.defectsText.trim() || '(No specific defect text entered)',
          input.notesText.trim() ? `3. Additional Field Observations: ${input.notesText.trim()}` : '',
          `4. Recommendation: Submitted for record and necessary compliance action / Improvement Notice under Section 32.`,
        ].filter(Boolean),
        signatures: [
          `FBO / Representative Signature\n(${shop.ownerName || shop.shopName})`,
          `${officerName}\n${designation}, ${area}`,
        ],
      };

    case 'sec32_draft':
      return {
        headerLines: commonHeader,
        title: 'DRAFT IMPROVEMENT NOTICE UNDER SECTION 32',
        subtitle: 'सुधारणा नोटीस मसुदा — कलम ३२ (मा. पदनिर्देशित अधिकारी यांच्या मान्यतेसाठी)',
        refLine: `Draft Ref: ${input.refNo || 'FDA/DO/SEC32/____'}   |   Date: ${dateDisplay}`,
        metaRows: [
          ...baseShopMeta,
          { label: 'Compliance Period', value: `${Math.max(14, input.daysGiven || 14)} Days from receipt` },
        ],
        bodyParagraphs: [
          `To, ${shop.ownerName || shop.shopName}, ${shop.address || ''}`,
          `Whereas during the inspection conducted by the Food Safety Officer on ${dateDisplay}, it was observed that your food business failed to comply with Schedule 4 hygiene and statutory requirements under the FSS Act, 2006 and FSS (Licensing & Registration) Regulations, 2011:`,
          input.defectsText.trim() || '(List specific Schedule 4 defects here)',
          input.notesText.trim() ? `Additional Direction: ${input.notesText.trim()}` : '',
          `You are hereby directed under Section 32(1) to rectify all defects above within ${Math.max(14, input.daysGiven || 14)} days and submit written Compliance Answers along with supporting proof to this office, failing which license suspension/cancellation action under Section 32(3) may be initiated.`,
        ].filter(Boolean),
        signatures: [
          `Submitted By:\n${officerName}\n${designation}`,
          `Approved & Issued By:\nDesignated Officer / Asst. Commissioner (Food)\n${area}`,
        ],
      };

    case 'form_va':
      return {
        headerLines: commonHeader,
        title: 'FORM V-A — NOTICE TO FOOD BUSINESS OPERATOR',
        subtitle: '(See Rule 2.4.1(3) of FSS Rules, 2011 · Section 47 Sampling Notice)',
        refLine: `Sample Code: ${sCode}   |   Date: ${dateDisplay}`,
        metaRows: [
          ...baseShopMeta,
          { label: 'Food Article Sampled', value: fItem },
          { label: 'Quantity & Retail Cost Paid', value: `${sQty}   |   ₹${rCost}/-` },
          { label: 'Preservative Added (if any)', value: input.preservativeAdded || 'None' },
        ],
        bodyParagraphs: [
          `To, ${shop.ownerName || shop.shopName},`,
          `I have this day (${dateDisplay}) taken from your premises situated at ${shop.address || 'the above address'} a sample of the food article "${fItem}" (${sQty}) for the purpose of analysis under Section 47 of the Food Safety and Standards Act, 2006.`,
          `The retail price of ₹${rCost}/- has been paid to you. The sample has been divided into four equal parts, sealed properly, and marked with Sample Code "${sCode}".`,
          `You are also informed of your right under Section 47(1)(c)(iii) to request sending the fourth part to an NABL-accredited laboratory at your own cost.`,
          input.notesText.trim() ? `Remarks: ${input.notesText.trim()}` : '',
        ].filter(Boolean),
        signatures: [
          `Signature / Thumb Impression of FBO\n(Received copy & ₹${rCost}/-)`,
          `Witness (if any):\n${input.pancha1 || '________________'}`,
          `${officerName}\n${designation}, ${area}`,
        ],
      };

    case 'form_vi':
      return {
        headerLines: commonHeader,
        title: 'FORM VI — MEMORANDUM TO FOOD ANALYST',
        subtitle: '(See Rule 2.4.1(9) of FSS Rules, 2011)',
        refLine: `Sample Code: ${sCode}   |   Dispatch Date: ${dateDisplay}`,
        metaRows: [
          { label: 'From', value: `${officerName}, ${designation}, ${area}` },
          { label: 'To', value: 'The Food Analyst, State Public Health / FDA Laboratory' },
          { label: 'Sample Code (Confidential)', value: sCode },
          { label: 'Nature / Article of Food', value: fItem },
          { label: 'Date & Place of Collection', value: `${dateDisplay} · ${shop.wardArea || area}` },
          { label: 'Preservative / Seal No.', value: `${input.preservativeAdded || 'None'} · Seal: ${input.sealImpressionNo || 'FSO Official Seal'}` },
        ],
        bodyParagraphs: [
          `1. The sample of food described above (Part I) is sent herewith for analysis under the provisions of the Food Safety and Standards Act, 2006 and Rules/Regulations made thereunder.`,
          `2. The sample was divided, packed, fastened, and sealed strictly in accordance with Rule 2.4.1. A specimen impression of the seal used to seal the packet is being sent separately in a sealed cover.`,
          `3. Kindly analyze the sample and forward the Food Analyst Report (Form VII) within 14 days as per Section 42(2) / 46(3).`,
          input.notesText.trim() ? `4. Specific Analysis Notes: ${input.notesText.trim()}` : '',
        ].filter(Boolean),
        signatures: [`${officerName}\n${designation}\nFSO Code: ${profile.fsoCode || '—'}`],
      };

    case 'specimen_seal':
      return {
        headerLines: commonHeader,
        title: 'SPECIMEN IMPRESSION OF SEAL (SEPARATE COVER)',
        subtitle: 'नमुना सील नमुना ठसा पत्र (Rule 2.4.1)',
        refLine: `Sample Code: ${sCode}   |   Date: ${dateDisplay}`,
        metaRows: [
          { label: 'Sample Code', value: sCode },
          { label: 'Food Article', value: fItem },
          { label: 'Seal Identifier', value: input.sealImpressionNo || 'Official Brass Seal of FSO' },
          { label: 'Dispatched By', value: `${officerName} (${designation}, ${area})` },
        ],
        bodyParagraphs: [
          `Enclosed herewith is the Specimen Impression of the official seal used by the undersigned Food Safety Officer for sealing Sample Code "${sCode}" collected on ${dateDisplay}.`,
          `[ AFIX CLEAR WAX / INK SPECIMEN SEAL IMPRESSION IN THE BOX BELOW ]`,
          input.notesText.trim() ? `Remarks: ${input.notesText.trim()}` : '',
        ].filter(Boolean),
        signatures: [`${officerName}\n${designation}, ${area}`],
      };

    case 'panchnama':
      return {
        headerLines: commonHeader,
        title: 'स्थळ पंचनामा / SPOT PANCHNAMA (SECTION 38)',
        subtitle: 'अन्न सुरक्षा व मानदे कायदा, २००६ कलम ३८ अन्वये कार्यवाही',
        refLine: `जा.क्र./Ref: ${input.refNo || 'FDA/PANCH/____'}   |   दिनांक/Date: ${dateDisplay}`,
        metaRows: [
          ...baseShopMeta,
          { label: 'पंच क्र. १ (Witness 1)', value: input.pancha1 || '________________________' },
          { label: 'पंच क्र. २ (Witness 2)', value: input.pancha2 || '________________________' },
        ],
        bodyParagraphs: [
          `आम्ही खालील सह्या करणारे पंच नमूद करतो की, आज दिनांक ${dateDisplay} रोजी अन्न सुरक्षा अधिकारी श्री./श्रीमती ${officerName} यांनी वरील आस्थापनेस समक्ष भेट देऊन तपासणी केली असता खालीलप्रमाणे परिस्थिती व अन्न साठा आढळून आला:`,
          input.defectsText.trim() || input.seizedItemsText.trim() || '(तपासणी व जप्ती / नमुना तपशील येथे नमूद करा)',
          input.notesText.trim() ? `विशेष नोंद / Notes: ${input.notesText.trim()}` : '',
          `सदर पंचनामा आमचे समक्ष जागेवरच लिहिण्यात आला असून तो आम्हास वाचून दाखवला. तो बरोबर असल्याने आम्ही त्यावर सह्या केल्या आहेत.`,
        ].filter(Boolean),
        signatures: [
          `पंच क्र. १ सही\n(${input.pancha1 || 'Witness 1'})`,
          `पंच क्र. २ सही\n(${input.pancha2 || 'Witness 2'})`,
          `व्यावसायिक सही\n(${shop.ownerName || 'FBO'})`,
          `अन्न सुरक्षा अधिकारी\n${officerName}`,
        ],
      };

    case 'seizure_memo':
      return {
        headerLines: commonHeader,
        title:
          input.seizureAction === 'destroyed_perishable'
            ? 'PERISHABLE FOOD DESTRUCTION MEMO (SEC 38(4))'
            : 'SEIZURE MEMO & SAFE CUSTODY ORDER (SEC 38)',
        subtitle:
          input.seizureAction === 'destroyed_perishable'
            ? 'नाशवंत अयोग्य अन्न साठा नष्ट केल्याचा मेमो'
            : 'संशयित अन्न साठा जप्ती व ताबेपत्र मेमो',
        refLine: `Memo Ref: ${input.refNo || 'FDA/SEIZ/____'}   |   Date: ${dateDisplay}`,
        metaRows: [
          ...baseShopMeta,
          { label: 'Action Type', value: input.seizureAction === 'destroyed_perishable' ? 'On-Spot Destruction (Unfit Perishable)' : 'Seized & Kept in Safe Custody' },
          { label: 'Witnesses (Panchas)', value: `${input.pancha1 || '—'} ; ${input.pancha2 || '—'}` },
        ],
        bodyParagraphs: [
          `Details of Food Stock Seized / Destroyed (जप्त / नष्ट केलेल्या अन्न साठ्याचा तपशील):`,
          input.seizedItemsText.trim() || input.defectsText.trim() || '(Item name, quantity, batch, estimated value)',
          input.seizureAction === 'destroyed_perishable'
            ? `As the above perishable food articles were found manifestly decomposed/unfit for human consumption, the same have been destroyed on the spot after written notice under Section 38(4) to prevent public health hazard.`
            : `The above suspected food articles have been seized after drawing representative sample (${sCode}) and kept in safe custody of the FBO under Surety/Custody Bond, with strict direction not to tamper with seals or sell the stock.`,
          input.notesText.trim() ? `Remarks: ${input.notesText.trim()}` : '',
        ].filter(Boolean),
        signatures: [
          `FBO Signature\n(${shop.ownerName || shop.shopName})`,
          `Witnesses:\n1) ${input.pancha1 || '______'}\n2) ${input.pancha2 || '______'}`,
          `${officerName}\n${designation}, ${area}`,
        ],
      };

    case 'bsa_sec63': {
      const photoLines =
        shopPhotos.length > 0
          ? shopPhotos.map(
              (ph, idx) =>
                `${idx + 1}. File: ${ph.fileName} | Captured: ${
                  ph.capturedAt ? new Date(ph.capturedAt).toLocaleString('en-IN') : new Date(ph.createdAt).toLocaleString('en-IN')
                } | GPS: ${
                  ph.gpsLat !== undefined && ph.gpsLng !== undefined ? `${ph.gpsLat}, ${ph.gpsLng}` : 'Unavailable'
                } | SHA-256: ${ph.sha256Hash || 'Not Computed'}`
            )
          : ['(No evidence photos stored for this shop yet — capture or upload photos first)'];

      return {
        headerLines: commonHeader,
        title: 'CERTIFICATE UNDER SECTION 63 OF BHARATIYA SAKSHYA ADHINIYAM, 2023',
        subtitle: '(Electronic Record Integrity Certificate for Field Evidence Photographs)',
        refLine: `Ref: ${input.refNo || 'FDA/BSA63/____'}   |   Date: ${dateDisplay}`,
        metaRows: [
          ...baseShopMeta,
          { label: 'Total Evidence Photos', value: String(shopPhotos.length) },
        ],
        bodyParagraphs: [
          `I, ${officerName}, working as ${designation} (${area}), do hereby solemnly affirm and certify under Section 63 of the Bharatiya Sakshya Adhiniyam, 2023 (formerly Section 65B of the Indian Evidence Act) that the electronic photographic records listed below were captured using my official/authorized mobile device during the inspection at "${shop.shopName}" and stored directly in the local encrypted/hashed mobile evidence vault without alteration.`,
          `Details & SHA-256 Cryptographic Hashes of Photographs:`,
          ...photoLines,
          `I certify that the device was operating properly at the time of capture and that the printed/exported copies accurately reproduce the original electronic records.`,
        ],
        signatures: [`${officerName}\n${designation}, ${area}\nDate: ${dateDisplay}`],
      };
    }

    case 'fbo_compliance_reply': {
      const defectLines = input.defectsText
        .split('\n')
        .map((l) => l.replace(/^[•\-*\s]+/, '').trim())
        .filter(Boolean);

      const complianceRows: string[][] =
        defectLines.length > 0
          ? defectLines.map((line, i) => [
              String(i + 1),
              'Compliance Point',
              line,
              'Rectified and complied as per Schedule 4 & FSS Regulations; regular register maintained.',
              `Annexure ${String.fromCharCode(65 + (i % 14))}: Proof / Photo`,
            ])
          : [
              ['1', 'Design', 'Updated FSSAI licence (Form C) not displayed prominently.', 'True copy of valid FSSAI licence framed and displayed prominently at the customer counter.', 'Annexure A & Photos'],
              ['2', 'Design', 'Food material not tested through accredited laboratory.', 'Food products tested through FSSAI-notified / NABL laboratory; 6-monthly schedule set.', 'Annexure B: Food Testing Report'],
              ['3', 'Design', 'Potable water (IS 10500) testing records not available.', 'Municipal potable water tested as per IS 10500; overhead/storage tank cleaned & logged.', 'Annexure C: Water Test Report'],
              ['4', 'Control of Operation', 'Incoming raw materials / approved supplier & invoice records incomplete.', 'Purchases restricted to FSSAI-licensed suppliers with GST invoices & batch records.', 'Annexure D: Supplier List & Bills'],
              ['5', 'Maintenance & Sanitation', 'Cleaning schedule, refrigerator temperature log & pest-control records incomplete.', 'Daily cleaning register, fridge temp log (<=5°C / <=-18°C) & monthly pest-control started.', 'Annexure E & F: Schedules & Logs'],
              ['6', 'Personal Hygiene & Training', 'Medical fitness certificates, FoSTaC supervisor & aprons/gloves/headgear compliance.', 'Registered doctor fitness certificates obtained; FoSTaC nominated; clean protective wear issued.', 'Annexure G: Medical & Training'],
            ];

      return {
        headerLines: [
          shop.shopName.toUpperCase(),
          [shop.address, shop.wardArea].filter(Boolean).join(', ') || 'Premises Address',
          `FSSAI License No.: ${shop.fssaiNo || '________________'}`,
        ],
        title: 'COMPLIANCE REPLY TO IMPROVEMENT NOTICE (पूर्तता खुलासा)',
        subtitle: 'विषय – सुधारणा नोटीस मधील सर्व मुद्द्यांची पूर्तता केलेबाबत (Sec 32 Compliance Reply)',
        refLine: `संदर्भ जा.क्र. / Notice Ref: ${input.refNo || 'असुमाका/निसोवी/सु.नो./____'}   |   दिनांक / Date: ${dateDisplay}`,
        metaRows: [
          { label: 'प्रति (To)', value: `मा. सहायक आयुक्त (अन्न) तथा पदावधित अधिकारी · ${officeAddr}` },
          { label: 'तपासणी अधिकारी (FSO)', value: `${officerName} (${designation}, ${area})` },
          { label: 'विषय (Subject)', value: 'सुधारणा नोटीस मधील सर्व मुद्द्यांची पूर्तता केलेबाबत' },
        ],
        bodyParagraphs: [
          `महोदय,\nआपणास सादर करण्यात येते की, अन्न सुरक्षा अधिकारी ${officerName} यांनी आस्थापनेची तपासणी केली व तपासणीवेळी आढळलेल्या त्रुटींच्या अनुषंगाने सर्व मुद्द्यांची पूर्तता करण्यात आली असून त्याबाबतचा तपशीलवार खुलासा खालील तक्त्यात सादर करत आहे:`,
          input.notesText.trim() ? `विशेष नोंद / Additional Remarks: ${input.notesText.trim()}` : '',
        ].filter(Boolean),
        tables: [
          {
            caption: `Point-Wise Compliance Summary — ${shop.shopName}`,
            headers: ['Sr. No.', 'Area', 'Inspection Finding', 'Corrective Action Taken & Current Status', 'Evidence Attached'],
            rows: complianceRows,
          },
        ],
        signatures: [
          `कळावे,\nआपला विश्वासू,\n(स्वाक्षरी व शिक्का)\n${shop.ownerName || '________________'}\nमालक / FBO, ${shop.shopName}`,
        ],
      };
    }

    case 'fbo_self_audit': {
      const checklistRows: string[][] = [
        ['1', 'Design & Facilities — Equipment & containers clean, non-corrosive & food-grade', '[ ]', '[ ]', '[ ]', ''],
        ['2', 'Design & Facilities — Floors non-absorbent, non-slippery, sloped to drain', '[ ]', '[ ]', '[ ]', ''],
        ['3', 'Design & Facilities — Valid FSSAI Licence (Form C) displayed prominently', '[ ]', '[ ]', '[ ]', ''],
        ['4', 'Design & Facilities — NABL/FSSAI food testing & IS 10500 potable water report current', '[ ]', '[ ]', '[ ]', ''],
        ['5', 'Control of Operation — Purchases only from FSSAI-licensed suppliers with invoices', '[ ]', '[ ]', '[ ]', ''],
        ['6', 'Control of Operation — Food-grade packaging & conformity certificate on file', '[ ]', '[ ]', '[ ]', ''],
        ['7', 'Control of Operation — Refrigerator temperature recorded daily (<=5°C / <=-18°C)', '[ ]', '[ ]', '[ ]', ''],
        ['8', 'Control of Operation — FIFO / FEFO followed; expired stock segregated in Hold area', '[ ]', '[ ]', '[ ]', ''],
        ['9', 'Maintenance & Sanitation — Written cleaning schedule displayed & signed daily', '[ ]', '[ ]', '[ ]', ''],
        ['10', 'Maintenance & Sanitation — Thermometer/weighing scale calibrated; preventive maintenance current', '[ ]', '[ ]', '[ ]', ''],
        ['11', 'Maintenance & Sanitation — Monthly pest control by licensed agency; zero pest signs', '[ ]', '[ ]', '[ ]', ''],
        ['12', 'Personal Hygiene — Valid annual medical fitness certificates for all handlers', '[ ]', '[ ]', '[ ]', ''],
        ['13', 'Personal Hygiene — Clean aprons, headgear & gloves worn while handling open food', '[ ]', '[ ]', '[ ]', ''],
        ['14', 'Training & Records — FoSTaC Food Safety Supervisor trained; records kept >=1 year', '[ ]', '[ ]', '[ ]', ''],
        ['15', 'Licence Conditions — Separate cooking-medium board (ghee/oil/vanaspati) displayed', '[ ]', '[ ]', '[ ]', ''],
      ];

      return {
        headerLines: [
          shop.shopName.toUpperCase(),
          [shop.address, shop.wardArea].filter(Boolean).join(', ') || 'Premises Address',
          `FSSAI License No.: ${shop.fssaiNo || '________________'}`,
        ],
        title: 'INTERNAL SELF-AUDIT CHECKLIST (अंतर्गत स्व-लेखापरीक्षण तपासणी सूची)',
        subtitle: 'Food Safety and Standards Act, 2006 · Frequency: Monthly',
        refLine: `Reference Notice No.: ${input.refNo || '____'}   |   Audit Date: ${dateDisplay}`,
        metaRows: [
          { label: 'Name of Unit & Address', value: `${shop.shopName}, ${[shop.address, shop.wardArea].filter(Boolean).join(', ')}` },
          { label: 'FSSAI License No.', value: shop.fssaiNo || '________________' },
          { label: 'Jurisdiction', value: `FDA Maharashtra (${area})` },
          { label: 'Owner / FBO', value: `${shop.ownerName || '________________'} (Proprietor)` },
        ],
        bodyParagraphs: [
          `Instructions: Tick (✓) Yes, No, or N/A for each checkpoint. Record corrective actions for any "No" item.`,
          input.notesText.trim() ? `Audit Notes: ${input.notesText.trim()}` : '',
        ].filter(Boolean),
        tables: [
          {
            caption: 'Monthly Schedule 4 Compliance Checklist',
            headers: ['Sr.', 'Area & Checkpoint', 'Yes', 'No', 'N/A', 'Remarks / Action Needed'],
            rows: checklistRows,
          },
          {
            caption: 'Audit Summary & Corrective Action Plan',
            headers: ['Total Checkpoints', 'Complied (Yes)', 'Not Complied (No)', 'Not Applicable (N/A)'],
            rows: [[String(checklistRows.length), '', '', '']],
          },
        ],
        signatures: [
          `Audited By\nSignature: ______________\nDate: ${dateDisplay}`,
          `Reviewed By (Owner / FBO)\nName: ${shop.ownerName || '______________'}\nDate: ${dateDisplay}`,
        ],
      };
    }

    case 'fbo_annexure_list': {
      const extraLines = input.notesText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const rows: string[][] = [
        ['Annexure A', 'Copy of FSSAI Licence (Form C)', 'Display & Conditions', ''],
        ['Annexure B', 'Food testing report from FSSAI-notified / NABL laboratory', 'Six-Monthly Food Test', ''],
        ['Annexure C', 'Water testing report (IS 10500) & tank-cleaning record', 'Potable Water', ''],
        ['Annexure D', 'Approved supplier list, licence copies & purchase invoices', 'Procurement', ''],
        ['Annexure E', 'Written cleaning schedule & daily cleaning checklist', 'Sanitation', ''],
        ['Annexure F', 'Pest control contract & monthly service reports', 'Pest Control', ''],
        ['Annexure G', 'Calibration certificates & daily refrigerator temperature logs', 'Temperature & Calibration', ''],
        ['Annexure H', 'Annual medical fitness certificates of all food handlers', 'Personal Hygiene', ''],
        ['Annexure I', 'FoSTaC enrolment / certificate & internal self-audit report', 'Training & Audit', ''],
        ['Annexure J', 'Dated photographs (premises, kitchen, bins, gloves/aprons, boards)', 'Visual Evidence', ''],
        ...extraLines.map((line, i) => [
          `Annexure ${String.fromCharCode(75 + (i % 15))}`,
          line,
          'Additional Proof',
          '',
        ]),
      ];

      return {
        headerLines: [
          shop.shopName.toUpperCase(),
          [shop.address, shop.wardArea].filter(Boolean).join(', ') || 'Premises Address',
          `FSSAI License No.: ${shop.fssaiNo || '________________'}`,
        ],
        title: 'LIST OF ANNEXURES (संलग्नक सूची)',
        subtitle: `Enclosures to Compliance Reply against Improvement Notice Ref: ${input.refNo || '____'} (Date: ${dateDisplay})`,
        refLine: `Total Annexures: ${rows.length} (Annexure A onwards)`,
        metaRows: baseShopMeta,
        bodyParagraphs: [
          `Each annexure is labelled on its first page and enclosed in order along with the point-wise Compliance Reply.`,
        ],
        tables: [
          {
            caption: 'Enclosures Checklist',
            headers: ['Annexure', 'Document Attached', 'Related Section / Sr.', 'Attached (✓)'],
            rows,
          },
        ],
        signatures: [
          `आपला विश्वासू,\n(स्वाक्षरी व शिक्का)\n${shop.ownerName || '________________'}\nमालक, ${shop.shopName}`,
        ],
      };
    }

    case 'fbo_cleaning_schedule': {
      const mrDigits = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];
      const toMr = (n: number) =>
        String(n)
          .split('')
          .map((d) => mrDigits[Number(d)] ?? d)
          .join('');

      const daysRows: string[][] = Array.from({ length: 31 }, (_, idx) => [
        toMr(idx + 1),
        '',
        '',
        '',
        '',
        '',
        '',
      ]);

      return {
        headerLines: [
          'मासिक स्वच्छतेचे नियोजन व चेकलिस्ट (MONTHLY CLEANING SCHEDULE)',
          `आस्थापनेचे नाव: ${shop.shopName}   |   परवाना क्र.: ${shop.fssaiNo || '________________'}`,
          `पत्ता: ${[shop.address, shop.wardArea].filter(Boolean).join(', ') || '—'}`,
        ],
        title: 'मासिक स्वच्छतेचे नियोजन व चेकलिस्ट',
        subtitle: `महिना व वर्ष (Month & Year): ${(input.docDate || todayISO()).slice(0, 7)}`,
        refLine: `संदर्भ / Ref: ${input.refNo || '____'}   |   मालक: ${shop.ownerName || '—'}`,
        metaRows: [],
        bodyParagraphs: [
          `टीप: प्रत्येक विभागाची दैनंदिन स्वच्छता पूर्ण झाल्यावर संबंधित रकान्यात (✓) खूण करावी. किचन उपकरणे व टोस्टर प्रत्येक वापरानंतर स्वच्छ करावीत.${input.notesText.trim() ? `\nविशेष नोंद: ${input.notesText.trim()}` : ''}`,
        ],
        tables: [
          {
            headers: ['अ.क्र.', 'तारीख', 'किचन व उपकरणे', 'स्टोअर रूम', 'फ्रिज', 'बैठक विभाग', 'बाहेरील परिसर'],
            rows: daysRows,
          },
        ],
        signatures: [
          `पर्यवेक्षकाचे नाव व स्वाक्षरी`,
          `अन्न व्यावसायिक / मालकाची स्वाक्षरी व शिक्का\nश्री./श्रीमती ${shop.ownerName || '________________'}`,
        ],
      };
    }

    case 'fbo_temp_log': {
      const mrDigits = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];
      const toMr = (n: number) =>
        String(n)
          .split('')
          .map((d) => mrDigits[Number(d)] ?? d)
          .join('');

      const daysRows: string[][] = Array.from({ length: 31 }, (_, idx) => [
        toMr(idx + 1),
        '',
        '',
        '',
        '',
      ]);

      return {
        headerLines: [
          'मासिक रेफ्रिजरेटर तापमान नोंद तक्ता (चेकलिस्ट)',
          `आस्थापनेचे नाव: ${shop.shopName}   |   परवाना क्र.: ${shop.fssaiNo || '________________'}`,
          `पत्ता: ${[shop.address, shop.wardArea].filter(Boolean).join(', ') || '—'}`,
        ],
        title: 'मासिक रेफ्रिजरेटर तापमान नोंद तक्ता (चेकलिस्ट)',
        subtitle: `महिना व वर्ष: ${(input.docDate || todayISO()).slice(0, 7)}   |   रेफ्रिजरेटर तपशील: ${input.notesText.trim() || 'Chiller / Freezer Unit'}`,
        refLine: `मानक मर्यादा: थंड ≤ ५°से. / फ्रीझर ≤ −१८°से.   |   मालक: ${shop.ownerName || '—'}`,
        metaRows: [],
        bodyParagraphs: [
          `टीप: रेफ्रिजरेटरचे तापमान दररोज नियमित वेळेस तपासून नोंदवावे व संबंधित कर्मचाऱ्याने स्वाक्षरी करावी.`,
        ],
        tables: [
          {
            headers: ['अ.क्र.', 'तारीख', 'वेळ', 'रेफ्रिजरेटरचे तापमान (°से.) (≤ ५° / ≤ −१८°)', 'स्वाक्षरी'],
            rows: daysRows,
          },
        ],
        signatures: [
          `पर्यवेक्षकाचे नाव व स्वाक्षरी`,
          `अन्न व्यावसायिक / मालकाची स्वाक्षरी व शिक्का\nश्री./श्रीमती ${shop.ownerName || '________________'}`,
        ],
      };
    }
  }
}

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function xmlParagraph(text: string, options?: { bold?: boolean; sizeHalfPt?: number; center?: boolean; spaceAfter?: number }): string {
  const boldTag = options?.bold ? '<w:b/><w:bCs/>' : '';
  const szTag = options?.sizeHalfPt
    ? `<w:sz w:val="${options.sizeHalfPt}"/><w:szCs w:val="${options.sizeHalfPt}"/>`
    : '<w:sz w:val="22"/><w:szCs w:val="22"/>';
  const jcTag = options?.center ? '<w:jc w:val="center"/>' : '';
  const spacingTag = `<w:spacing w:after="${options?.spaceAfter ?? 120}"/>`;

  const lines = String(text || '').split('\n');
  const runs = lines
    .map(
      (line, idx) =>
        `<w:r><w:rPr><w:rFonts w:ascii="Noto Sans Devanagari" w:hAnsi="Noto Sans Devanagari" w:cs="Nirmala UI"/>${boldTag}${szTag}<w:lang w:val="en-IN" w:eastAsia="en-US" w:bidi="mr-IN"/></w:rPr>${
          idx > 0 ? '<w:br/>' : ''
        }<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`
    )
    .join('');

  return `<w:p><w:pPr>${jcTag}${spacingTag}</w:pPr>${runs}</w:p>`;
}

function xmlTable(rows: { label: string; value: string }[]): string {
  const borders =
    '<w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/><w:left w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/><w:right w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/></w:tblBorders>';

  const trXml = rows
    .map(
      (r) =>
        `<w:tr><w:tc><w:tcPr><w:tcW w:w="3200" w:type="dxa"/></w:tcPr>${xmlParagraph(r.label, {
          bold: true,
          sizeHalfPt: 20,
          spaceAfter: 60,
        })}</w:tc><w:tc><w:tcPr><w:tcW w:w="6100" w:type="dxa"/></w:tcPr>${xmlParagraph(r.value, {
          sizeHalfPt: 20,
          spaceAfter: 60,
        })}</w:tc></w:tr>`
    )
    .join('');

  return `<w:tbl><w:tblPr><w:tblW w:w="9300" w:type="dxa"/>${borders}</w:tblPr>${trXml}</w:tbl>`;
}

function xmlGridTable(table: RenderedDocTable): string {
  const borders =
    '<w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="1E3A5F"/><w:left w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="1E3A5F"/><w:right w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/></w:tblBorders>';
  const colCount = Math.max(1, table.headers.length);
  const colWidth = Math.floor(9300 / colCount);

  const headerRow = `<w:tr>${table.headers
    .map(
      (h) =>
        `<w:tc><w:tcPr><w:tcW w:w="${colWidth}" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="E2E8F0"/></w:tcPr>${xmlParagraph(
          h,
          { bold: true, sizeHalfPt: 18, spaceAfter: 40 }
        )}</w:tc>`
    )
    .join('')}</w:tr>`;

  const bodyRows = table.rows
    .map(
      (row) =>
        `<w:tr>${table.headers
          .map(
            (_, idx) =>
              `<w:tc><w:tcPr><w:tcW w:w="${colWidth}" w:type="dxa"/></w:tcPr>${xmlParagraph(row[idx] || '', {
                sizeHalfPt: 18,
                spaceAfter: 40,
              })}</w:tc>`
          )
          .join('')}</w:tr>`
    )
    .join('');

  return `<w:tbl><w:tblPr><w:tblW w:w="9300" w:type="dxa"/>${borders}</w:tblPr>${headerRow}${bodyRows}</w:tbl>`;
}

export function buildStandardDocxBlob(model: RenderedDocModel): Blob {
  const bodyParts: string[] = [];

  model.headerLines.forEach((line, idx) => {
    bodyParts.push(xmlParagraph(line, { bold: idx < 2, sizeHalfPt: idx === 0 ? 24 : 20, center: true, spaceAfter: 60 }));
  });

  bodyParts.push(xmlParagraph(model.title, { bold: true, sizeHalfPt: 26, center: true, spaceAfter: 60 }));
  bodyParts.push(xmlParagraph(model.subtitle, { sizeHalfPt: 20, center: true, spaceAfter: 120 }));
  bodyParts.push(xmlParagraph(model.refLine, { bold: true, sizeHalfPt: 20, spaceAfter: 140 }));

  if (model.metaRows.length > 0) {
    bodyParts.push(xmlTable(model.metaRows));
    bodyParts.push(xmlParagraph('', { spaceAfter: 100 }));
  }

  for (const para of model.bodyParagraphs) {
    bodyParts.push(xmlParagraph(para, { sizeHalfPt: 22, spaceAfter: 140 }));
  }

  if (model.tables && model.tables.length > 0) {
    for (const tbl of model.tables) {
      if (tbl.caption) {
        bodyParts.push(xmlParagraph(tbl.caption, { bold: true, sizeHalfPt: 20, spaceAfter: 60 }));
      }
      bodyParts.push(xmlGridTable(tbl));
      bodyParts.push(xmlParagraph('', { spaceAfter: 100 }));
    }
  }

  bodyParts.push(xmlParagraph('', { spaceAfter: 200 }));
  for (const sig of model.signatures) {
    bodyParts.push(xmlParagraph(sig, { bold: true, sizeHalfPt: 20, spaceAfter: 160 }));
  }

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${bodyParts.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr></w:body>` +
    '</w:document>';

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '</Types>';

  const relsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  const docRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:docDefaults><w:rPrDefault><w:rPr>' +
    '<w:rFonts w:ascii="Noto Sans Devanagari" w:hAnsi="Noto Sans Devanagari" w:cs="Nirmala UI"/>' +
    '<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-IN" w:bidi="mr-IN"/>' +
    '</w:rPr></w:rPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
    '</w:styles>';

  const zip = new PizZip();
  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', relsXml);
  zip.file('word/_rels/document.xml.rels', docRelsXml);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/document.xml', documentXml);

  return zip.generate({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

export async function fillCustomDocxTemplate(
  templateBlob: Blob,
  data: Record<string, string>
): Promise<Blob> {
  const buf = await templateBlob.arrayBuffer();
  const zip = new PizZip(buf);
  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: () => '',
  });
  doc.render(data);
  return doc.toBlob({
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

export async function fillOfficialTemplateFromUrl(
  templateUrl: string,
  data: Record<string, string>
): Promise<Blob | null> {
  try {
    const res = await fetch(templateUrl);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await fillCustomDocxTemplate(blob, data);
  } catch {
    return null;
  }
}

export async function saveDocxToShopVault(
  shopId: string,
  docType: DocTemplateType,
  fileName: string,
  blob: Blob,
  model: RenderedDocModel
): Promise<void> {
  const def = DOC_TYPE_DEFINITIONS.find((d) => d.id === docType);
  const extractedText = [
    model.title,
    model.subtitle,
    model.refLine,
    ...model.metaRows.map((m) => `${m.label}: ${m.value}`),
    ...model.bodyParagraphs,
    ...(model.tables || []).flatMap((t) => [
      t.caption || '',
      t.headers.join(' | '),
      ...t.rows.map((r) => r.join(' | ')),
    ]),
  ]
    .filter(Boolean)
    .join('\n');

  await db.files.put({
    id: uid('file'),
    shopId,
    linkedEntityType: 'shop',
    fileName,
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    fileExt: 'docx',
    sizeBytes: blob.size,
    docCategory: def?.vaultCategory || 'other',
    extractedText,
    extractedMeta: {
      detectedDate: todayISO(),
      guessedCategory: def?.vaultCategory || 'other',
    },
    notes: 'Generated in Document Studio',
    blob,
    createdAt: Date.now(),
  });
}
