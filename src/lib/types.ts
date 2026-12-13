export type DocCategory =
  | 'portal_inspection'
  | 'notice_sec32'
  | 'fbo_answers'
  | 'annexure_list'
  | 'self_audit_checklist'
  | 'cleaning_checklist'
  | 'temp_log_checklist'
  | 'form_va'
  | 'form_vi'
  | 'lab_report'
  | 'panchnama'
  | 'seizure_memo'
  | 'purchase_bill'
  | 'dispatch_slip'
  | 'photo'
  | 'excel_register'
  | 'other';

export const DOC_CATEGORY_OPTIONS: { id: DocCategory; label: string }[] = [
  { id: 'portal_inspection', label: 'Portal Inspection PDF (FoSCoRIS)' },
  { id: 'notice_sec32', label: 'Improvement Notice (Sec 32)' },
  { id: 'fbo_answers', label: 'FBO Compliance Reply / Notice Answers (Triggers Re-Inspect!)' },
  { id: 'annexure_list', label: 'List of Annexures (Enclosures A–N · संलग्नक सूची)' },
  { id: 'self_audit_checklist', label: 'Internal Self-Audit Checklist (स्व-लेखापरीक्षण)' },
  { id: 'cleaning_checklist', label: 'Monthly Cleaning Schedule & Checklist (स्वच्छता)' },
  { id: 'temp_log_checklist', label: 'Monthly Fridge Temperature Log (तापमान नोंद)' },
  { id: 'form_va', label: 'Form V-A (Sample Notice)' },
  { id: 'form_vi', label: 'Form VI (Lab Memo)' },
  { id: 'lab_report', label: 'Food / Water Lab Report (NABL / IS 10500)' },
  { id: 'panchnama', label: 'Panchnama' },
  { id: 'seizure_memo', label: 'Seizure / Destruction Memo (Form II / III)' },
  { id: 'purchase_bill', label: 'Sample Purchase Bill / Cash Memo' },
  { id: 'dispatch_slip', label: 'Dispatch / Speed Post Slip' },
  { id: 'photo', label: 'Field / Evidence Photo' },
  { id: 'excel_register', label: 'Excel / CSV Sheet' },
  { id: 'other', label: 'Other Document' },
];

export type ShopNoticeStatus =
  | 'none'
  | 'notice_sent'
  | 'answers_received'
  | 'overdue'
  | 'closed'
  | 'escalated';

export type VisitOutcome =
  | 'clean'
  | 'notice_sec32'
  | 'sample_taken'
  | 'panchnama_seizure';

export type SampleType = 'statutory' | 'surveillance';

export type SampleStatus =
  | 'lifted'
  | 'dispatched'
  | 'lab_received'
  | 'safe'
  | 'substandard'
  | 'misbranded'
  | 'unsafe';

export interface OfficerProfile {
  id: string;
  name: string;
  designation: string;
  fsoCode: string;
  registerFsoName?: string;
  talukaWard: string;
  district: string;
  officeAddress: string;
  defaultNoticeDays: number;
  defaultReinspectDays: number;
  customRegisterColumns?: string[];
  lastBackupAt?: number;
  updatedAt: number;
}

export interface FboShop {
  id: string;
  shopName: string;
  ownerName: string;
  fssaiNo: string;
  phone: string;
  address: string;
  wardArea: string;
  category: string;
  noticeStatus: ShopNoticeStatus;
  lastInspectedDate?: string;
  assignedFsoName?: string;
  taggedToFsoName?: string;
  tagNote?: string;
  tags?: string[];
  extraFields?: Record<string, string>;
  businessKey?: string;
  version?: number;
  lastImportBatchId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface ExtractedMeta {
  fssaiNo?: string;
  shopNameGuess?: string;
  sampleCode?: string;
  detectedDate?: string;
  refNo?: string;
  guessedCategory?: DocCategory;
}

export interface StoredFile {
  id: string;
  shopId: string | null;
  linkedEntityType: 'inbox' | 'shop' | 'inspection' | 'notice' | 'sample' | 'panchnama' | 'case' | 'general';
  linkedEntityId?: string;
  fileName: string;
  mimeType: string;
  fileExt: string;
  sizeBytes: number;
  docCategory: DocCategory;
  extractedText: string;
  extractedMeta: ExtractedMeta;
  notes?: string;
  gpsLat?: number;
  gpsLng?: number;
  sha256Hash?: string;
  capturedAt?: number;
  blob: Blob;
  createdAt: number;
}

export type StoredFileMeta = Omit<StoredFile, 'blob'> & { blob?: Blob };

export type InspectionSource = 'manual' | 'pdf_upload' | 'excel_register' | 'combined';

export interface InspectionRecord {
  id: string;
  shopId: string;
  foscorisRefId?: string;
  visitType: 'routine' | 'pre_license' | 'complaint' | 'drive' | 'reinspection';
  visitDate: string;
  notes: string;
  defects: string[];
  outcome: VisitOutcome;
  source?: InspectionSource;
  registerSrNo?: string;
  assignedFsoName?: string;
  taggedToFsoName?: string;
  taggedAt?: number;
  tagNote?: string;
  noticeRefNo?: string;
  noticeDaysGiven?: number;
  noticeDueDate?: string;
  noticeOfflineDate?: string;
  noticeOnlineDate?: string;
  replyInwardRef?: string;
  replyReceivedFlag?: boolean;
  answersReceivedDate?: string;
  answersSummary?: string;
  reinspectionDueDate?: string;
  reinspectionCompletedDate?: string;
  reinspectionResult?: 'complied' | 'escalated_do';
  followupDatesText?: string;
  followupRecommendation?: string;
  hearingDate?: string;
  hearingOrder?: string;
  postInspectionDate?: string;
  postRecommendation?: string;
  suspensionStatus?: string;
  appealStatus?: string;
  finalRemark?: string;
  closedOnFoscos?: boolean;
  dataQualityNote?: string;
  extraFields?: Record<string, string>;
  businessKey?: string;
  registerType?: 'improvement_register' | 'inspection_register' | 'licence_register' | 'notice_register' | 'sample_register';
  contentHash?: string;
  version?: number;
  lastImportBatchId?: string;
  createdAt: number;
  updatedAt: number;
}

export interface SampleRecord {
  id: string;
  shopId: string;
  inspectionId?: string;
  sampleCode: string;
  sampleType: SampleType;
  foodItem: string;
  quantityText: string;
  retailCostRs: number;
  sampleDate: string;
  dispatchDueDate: string;
  dispatchedDate?: string;
  labReportDueDate: string;
  labReportDate?: string;
  rflAppealDueDate?: string;
  sec77LimitDate: string;
  status: SampleStatus;
  notes?: string;
  extraFields?: Record<string, string>;
  createdAt: number;
  updatedAt: number;
}

export interface LegalCaseRecord {
  id: string;
  shopId: string;
  sampleId?: string;
  inspectionId?: string;
  caseType: 'ao_sec68' | 'court_unsafe' | 'compounding_sec69' | 'gutka_police';
  caseNumber?: string;
  nextHearingDate?: string;
  sec77LimitDate?: string;
  status: 'do_sanction_pending' | 'filed' | 'hearing' | 'penalty_ordered' | 'closed';
  penaltyAmountRs?: number;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface CustomTemplate {
  id: string;
  templateType: string;
  fileName: string;
  blob: Blob;
  updatedAt: number;
}
