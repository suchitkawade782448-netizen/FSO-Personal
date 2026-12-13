import type { RegisterStage } from '@/lib/registerParser';

export type RegisterType =
  | 'improvement_register'
  | 'inspection_register'
  | 'licence_register'
  | 'notice_register'
  | 'sample_register';

export type CellPresence = 'present' | 'blank_cell' | 'missing_column';

export type FieldDiffStatus =
  | 'unchanged'
  | 'modified'
  | 'new_value'
  | 'blank_preserved'
  | 'explicitly_cleared';

export interface FieldDiff {
  fieldName: string;
  label: string;
  oldValue: string;
  newValue: string;
  status: FieldDiffStatus;
  presence: CellPresence;
}

export type RecordClassification =
  | 'NEW_RECORD'
  | 'UNCHANGED_RECORD'
  | 'MODIFIED_RECORD'
  | 'DUPLICATE_IN_UPLOAD'
  | 'INVALID_RECORD'
  | 'CONFLICT_STALE';

export type StagingResolution =
  | 'pending'
  | 'insert'
  | 'skip_unchanged'
  | 'accept_incoming'
  | 'keep_existing'
  | 'review_later'
  | 'blocked_invalid'
  | 'blocked_duplicate'
  | 'conflict_stale';

export type BusinessKeyTier = 'explicit_ref' | 'natural_composite' | 'relinked_date_drift' | 'invalid';

export type ColumnMappingMatchStatus =
  | 'auto_exact'
  | 'auto_alias'
  | 'saved_profile'
  | 'ambiguous'
  | 'custom_column'
  | 'unmapped';

export interface HeaderMappingChoice {
  excelIndex: number;
  excelHeader: string;
  normalizedHeader: string;
  targetField: string | null;
  status: ColumnMappingMatchStatus;
  candidateFields: string[];
  confidence: number;
}

export interface ColumnMappingAnalysis {
  registerType: RegisterType;
  sheetName: string;
  headerRowIndex: number;
  headerSignature: string;
  choices: HeaderMappingChoice[];
  missingMandatoryFields: { field: string; label: string }[];
  missingOptionalFields: { field: string; label: string }[];
  unknownColumns: HeaderMappingChoice[];
  duplicateTargetConflicts: { targetField: string; excelIndices: number[] }[];
  requiresConfirmation: boolean;
  usedSavedProfile: boolean;
}

export interface SheetCandidate {
  sheetName: string;
  rowCount: number;
  nonEmptyRows: number;
  headerRowIndex: number;
  score: number;
  matchedColumnsCount: number;
  isRecommended: boolean;
}

export interface CellWarningNote {
  rowNumber: number;
  columnHeader: string;
  message: string;
}

export interface ParsedWorkbookAnalysis {
  fileName: string;
  fileSizeBytes: number;
  fileHash: string;
  sheets: SheetCandidate[];
  selectedSheetName: string;
  headerRowIndex: number;
  rawHeaders: string[];
  rawRows: string[][];
  formulaWarnings: CellWarningNote[];
}

export type UpdatePolicy = 'require_approval' | 'auto_accept_new_non_blank' | 'keep_existing';

export interface RegisterFieldDef {
  key: string;
  label: string;
  mandatory?: boolean;
  dataType: 'text' | 'date' | 'fssai' | 'boolean_yes_no' | 'sequence' | 'mixed_ref_date';
  aliases: string[];
  editable: boolean;
  preserveBlankDefault: boolean;
  trimCollapseSpaces?: boolean;
}

export interface RegisterImportConfig {
  registerType: RegisterType;
  displayName: string;
  entityTable: 'inspections' | 'shops' | 'samples' | 'cases';
  mandatoryFields: string[];
  fields: RegisterFieldDef[];
  updatePolicy: UpdatePolicy;
  minHeaderMatchCount: number;
}

export interface NormalizedFieldCell {
  raw: string;
  normalized: string;
  presence: CellPresence;
  secondaryIso?: string;
  inwardOrFlag?: string;
  isYes?: boolean;
  isNoOrNa?: boolean;
  warning?: string;
}

export interface CanonicalImprovementBusinessData {
  srNo: string;
  fsoName: string;
  inspectionDateIso: string;
  shopName: string;
  ownerName: string;
  address: string;
  wardArea: string;
  fssaiNo: string;
  noticeOfflineDateIso: string;
  noticeOnlineDateIso: string;
  replyDateIso: string;
  replyPortalUploadDateIso: string;
  replyInwardRef: string;
  replyReceived: boolean;
  followupDateIso: string;
  followupDatesText: string;
  followupRecommendation: string;
  hearingDateIso: string;
  hearingOrder: string;
  postInspectionRaw: string;
  postRecommendation: string;
  suspensionStatus: string;
  appealStatus: string;
  finalRemark: string;
  closedOnFoscos: boolean;
  customColumns: Record<string, string>;
}

export interface ProbableRelinkCandidate {
  existingRecordId: string;
  existingEntityId: string;
  existingBusinessKey: string;
  oldInspectionDate: string;
  newInspectionDate: string;
  reason: string;
}

export interface RegisterRecordEntity {
  id: string;
  registerType: RegisterType;
  businessKey: string;
  keyTier: BusinessKeyTier;
  entityTable: 'inspections' | 'shops' | 'samples' | 'cases';
  entityId: string;
  shopId?: string;
  businessData: CanonicalImprovementBusinessData;
  contentHash: string;
  version: number;
  lastImportBatchId?: string;
  createdAt: number;
  updatedAt: number;
}

export type ImportBatchStatus =
  | 'analyzed'
  | 'executing'
  | 'completed'
  | 'completed_with_pending'
  | 'failed';

export interface ImportBatchRecord {
  id: string;
  registerType: RegisterType;
  fileName: string;
  sheetName: string;
  fileHash: string;
  fileSizeBytes: number;
  importedBy: string;
  importedAt: number;
  executedAt?: number;
  importStatus: ImportBatchStatus;
  totalRows: number;
  newRows: number;
  unchangedRows: number;
  modifiedRows: number;
  duplicateRows: number;
  invalidRows: number;
  reviewRequiredRows: number;
  insertedCount: number;
  skippedUnchangedCount: number;
  approvedUpdatedCount: number;
  rejectedCount: number;
  reviewLaterCount: number;
  failedCount: number;
  conflictCount: number;
  absentExistingCount: number;
  detectedFsoNames: string[];
  blankFsoRowCount: number;
  stageCounts: Record<RegisterStage, number>;
  columnMappingUsed: Record<string, string>;
  previousBatchId?: string;
  previousBatchAt?: number;
  previousBatchBy?: string;
  errorMessage?: string;
}

export interface ImportStagingRecord {
  id: string;
  batchId: string;
  registerType: RegisterType;
  rowNumber: number;
  collidingRowNumbers?: number[];
  duplicateGroupKey?: string;
  duplicateDropped?: boolean;
  businessKey: string;
  keyTier: BusinessKeyTier;
  classification: RecordClassification;
  resolution: StagingResolution;
  displayTitle: string;
  displaySubtitle: string;
  fsoName: string;
  isFsoBlank: boolean;
  stage: RegisterStage;
  incomingData: CanonicalImprovementBusinessData;
  incomingRaw: Record<string, string>;
  presenceMap?: Record<string, CellPresence>;
  existingData?: CanonicalImprovementBusinessData;
  existingRecordId?: string;
  existingEntityId?: string;
  existingShopId?: string;
  incomingContentHash: string;
  existingContentHash?: string;
  expectedVersion?: number;
  changedFields: FieldDiff[];
  clearApprovedFields: string[];
  blankPreservedFields: string[];
  validationErrors: string[];
  warnings: string[];
  probableRelinkCandidate?: ProbableRelinkCandidate;
  createdAt: number;
}

export type ChangeHistoryAction =
  | 'INSERT'
  | 'UPDATE_ACCEPTED'
  | 'MODIFIED_REJECTED'
  | 'REVIEW_LATER'
  | 'MANUAL_EDIT'
  | 'RECONCILED';

export interface RecordChangeHistoryEntry {
  id: string;
  registerType: RegisterType;
  businessKey: string;
  entityId: string;
  importBatchId: string;
  action: ChangeHistoryAction;
  oldValues: Record<string, string>;
  newValues: Record<string, string>;
  changedFields: string[];
  previousContentHash?: string;
  newContentHash: string;
  changedBy: string;
  changedAt: number;
}

export interface RegisterColumnMappingProfile {
  id: string;
  registerType: RegisterType;
  headerSignature: string;
  fieldByNormalizedHeader: Record<string, string>;
  customColumnsByHeader: Record<string, string>;
  confirmedBy: string;
  createdAt: number;
  updatedAt: number;
}

export interface ImportExecutionResult {
  batch: ImportBatchRecord;
  createdShops: number;
  updatedShops: number;
  insertedRecords: number;
  skippedUnchanged: number;
  approvedUpdated: number;
  rejectedChanges: number;
  reviewLaterCount: number;
  duplicateBlocked: number;
  invalidBlocked: number;
  conflictRows: number;
  absentExistingCount: number;
  selectedOfficer: string;
  revalidationRequired: boolean;
}
