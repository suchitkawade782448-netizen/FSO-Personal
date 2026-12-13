import {
  computeBusinessContentHash,
  normalizeBlankSentinel,
} from './normalizer';
import type {
  CanonicalImprovementBusinessData,
  CellPresence,
  FieldDiff,
  FieldDiffStatus,
} from './types';

interface ComparableFieldSpec {
  key: keyof CanonicalImprovementBusinessData;
  presenceKey: string;
  label: string;
  format?: (data: CanonicalImprovementBusinessData) => string;
  compareEqual?: (a: CanonicalImprovementBusinessData, b: CanonicalImprovementBusinessData) => boolean;
}

const COMPARABLE_FIELDS: ComparableFieldSpec[] = [
  { key: 'srNo', presenceKey: 'srNo', label: 'Sr. No.' },
  {
    key: 'fsoName',
    presenceKey: 'fsoName',
    label: 'FSO Name',
    compareEqual: (a, b) => a.fsoName.toLowerCase() === b.fsoName.toLowerCase(),
  },
  { key: 'inspectionDateIso', presenceKey: 'inspectionDate', label: 'Inspection Date' },
  {
    key: 'shopName',
    presenceKey: 'shopName',
    label: 'Firm / Shop Name',
    compareEqual: (a, b) => a.shopName.toLowerCase() === b.shopName.toLowerCase(),
  },
  {
    key: 'ownerName',
    presenceKey: 'firmAndAddress',
    label: 'Owner / Partner',
    compareEqual: (a, b) => a.ownerName.toLowerCase() === b.ownerName.toLowerCase(),
  },
  {
    key: 'address',
    presenceKey: 'address',
    label: 'Address',
    compareEqual: (a, b) => a.address.toLowerCase() === b.address.toLowerCase(),
  },
  {
    key: 'wardArea',
    presenceKey: 'wardArea',
    label: 'Ward / Area',
    compareEqual: (a, b) => a.wardArea.toLowerCase() === b.wardArea.toLowerCase(),
  },
  { key: 'fssaiNo', presenceKey: 'licenceNo', label: 'FSSAI Licence No.' },
  { key: 'noticeOfflineDateIso', presenceKey: 'noticeOffline', label: 'Offline Notice Date' },
  { key: 'noticeOnlineDateIso', presenceKey: 'noticeOnline', label: 'Online Upload Date' },
  { key: 'replyDateIso', presenceKey: 'replySubmitted', label: 'FBO Reply Date' },
  { key: 'replyInwardRef', presenceKey: 'replySubmitted', label: 'Reply Inward Ref' },
  { key: 'followupDateIso', presenceKey: 'followupDate', label: 'Follow-Up Date' },
  { key: 'followupDatesText', presenceKey: 'followupDate', label: 'Follow-Up Notes / Dates' },
  { key: 'followupRecommendation', presenceKey: 'followupRec', label: 'Follow-Up Recommendation' },
  { key: 'hearingDateIso', presenceKey: 'hearingDate', label: 'Hearing Date' },
  { key: 'hearingOrder', presenceKey: 'hearingOrder', label: 'Hearing Order' },
  { key: 'postInspectionRaw', presenceKey: 'postInspection', label: 'Post-Inspection Date' },
  { key: 'postRecommendation', presenceKey: 'postRec', label: 'Recommendation' },
  { key: 'suspensionStatus', presenceKey: 'suspension', label: 'Suspension' },
  { key: 'appealStatus', presenceKey: 'appeal', label: 'Appeal' },
  { key: 'finalRemark', presenceKey: 'remark', label: 'Remark' },
  {
    key: 'closedOnFoscos',
    presenceKey: 'closedOnFoscos',
    label: 'Closed on FoSCoS / Status',
    format: (d) => (d.closedOnFoscos ? 'Closed (Yes)' : 'Open (Pending)'),
    compareEqual: (a, b) => Boolean(a.closedOnFoscos) === Boolean(b.closedOnFoscos),
  },
];

/**
 * Merges incoming data with existing record strictly honoring:
 * - Missing Excel column never erases stored field values.
 * - Blank cell preserves stored value unless explicitly listed in clearApprovedFields.
 */
export function resolveEffectiveMergedBusinessData(params: {
  existing: CanonicalImprovementBusinessData;
  incoming: CanonicalImprovementBusinessData;
  presenceMap: Record<string, CellPresence>;
  clearApprovedFields?: string[];
  allowClearAllBlanks?: boolean;
}): {
  merged: CanonicalImprovementBusinessData;
  blankPreservedFields: string[];
} {
  const clearSet = new Set(params.clearApprovedFields || []);
  const merged: CanonicalImprovementBusinessData = {
    ...params.existing,
    customColumns: { ...(params.existing.customColumns || {}) },
  };
  const blankPreservedFields: string[] = [];

  const scalarKeys: (keyof Omit<CanonicalImprovementBusinessData, 'customColumns' | 'replyReceived' | 'closedOnFoscos'>)[] = [
    'srNo',
    'fsoName',
    'inspectionDateIso',
    'shopName',
    'ownerName',
    'address',
    'wardArea',
    'fssaiNo',
    'noticeOfflineDateIso',
    'noticeOnlineDateIso',
    'replyDateIso',
    'replyPortalUploadDateIso',
    'replyInwardRef',
    'followupDateIso',
    'followupDatesText',
    'followupRecommendation',
    'hearingDateIso',
    'hearingOrder',
    'postInspectionRaw',
    'postRecommendation',
    'suspensionStatus',
    'appealStatus',
    'finalRemark',
  ];

  const keyToPresence: Record<string, string> = {
    srNo: 'srNo',
    fsoName: 'fsoName',
    inspectionDateIso: 'inspectionDate',
    shopName: 'shopName',
    ownerName: 'firmAndAddress',
    address: 'address',
    wardArea: 'wardArea',
    fssaiNo: 'licenceNo',
    noticeOfflineDateIso: 'noticeOffline',
    noticeOnlineDateIso: 'noticeOnline',
    replyDateIso: 'replySubmitted',
    replyPortalUploadDateIso: 'replySubmitted',
    replyInwardRef: 'replySubmitted',
    followupDateIso: 'followupDate',
    followupDatesText: 'followupDate',
    followupRecommendation: 'followupRec',
    hearingDateIso: 'hearingDate',
    hearingOrder: 'hearingOrder',
    postInspectionRaw: 'postInspection',
    postRecommendation: 'postRec',
    suspensionStatus: 'suspension',
    appealStatus: 'appeal',
    finalRemark: 'remark',
  };

  for (const field of scalarKeys) {
    const pKey = keyToPresence[field] || field;
    const presence = params.presenceMap[pKey] || 'present';
    const incomingVal = normalizeBlankSentinel(params.incoming[field]);
    const existingVal = normalizeBlankSentinel(params.existing[field]);

    if (presence === 'missing_column') {
      continue;
    }
    if (!incomingVal && existingVal) {
      if (params.allowClearAllBlanks || clearSet.has(field) || clearSet.has(pKey)) {
        merged[field] = '';
      } else {
        blankPreservedFields.push(field);
      }
    } else if (incomingVal) {
      merged[field] = params.incoming[field];
    } else if (params.existing[field] !== '') {
      merged[field] = '';
    }
  }

  // Booleans: only update if column was actually present in uploaded file
  const closedPresence = params.presenceMap.closedOnFoscos || 'missing_column';
  if (closedPresence === 'present') {
    merged.closedOnFoscos = params.incoming.closedOnFoscos;
  } else if (
    closedPresence === 'blank_cell' &&
    params.existing.closedOnFoscos &&
    (params.allowClearAllBlanks || clearSet.has('closedOnFoscos'))
  ) {
    merged.closedOnFoscos = false;
  } else if (closedPresence === 'blank_cell' && params.existing.closedOnFoscos) {
    blankPreservedFields.push('closedOnFoscos');
  }

  const replyPresence = params.presenceMap.replySubmitted || 'missing_column';
  if (replyPresence === 'present') {
    merged.replyReceived = params.incoming.replyReceived;
  } else if (
    replyPresence === 'blank_cell' &&
    params.existing.replyReceived &&
    (params.allowClearAllBlanks || clearSet.has('replySubmitted'))
  ) {
    merged.replyReceived = false;
  }

  // Custom columns
  for (const [col, p] of Object.entries(params.presenceMap)) {
    if (!col.startsWith('customCol:')) continue;
    const colName = col.slice('customCol:'.length);
    const incVal = params.incoming.customColumns?.[colName] || '';
    const exVal = params.existing.customColumns?.[colName] || '';
    if (p === 'missing_column') continue;
    if (!incVal && exVal) {
      if (params.allowClearAllBlanks || clearSet.has(col)) {
        delete merged.customColumns[colName];
      } else {
        blankPreservedFields.push(col);
      }
    } else if (incVal) {
      merged.customColumns[colName] = incVal;
    }
  }

  return { merged, blankPreservedFields };
}

export function computeFieldLevelDiffs(params: {
  existing: CanonicalImprovementBusinessData;
  effectiveMerged: CanonicalImprovementBusinessData;
  incoming: CanonicalImprovementBusinessData;
  presenceMap: Record<string, CellPresence>;
  blankPreservedFields: string[];
}): {
  diffs: FieldDiff[];
  hasAnyBusinessChange: boolean;
  existingHash: string;
  effectiveMergedHash: string;
} {
  const preservedSet = new Set(params.blankPreservedFields);
  const diffs: FieldDiff[] = [];
  let hasAnyBusinessChange = false;

  for (const spec of COMPARABLE_FIELDS) {
    const presence = params.presenceMap[spec.presenceKey] || 'missing_column';
    const rawOldVal = spec.format
      ? spec.format(params.existing)
      : String(params.existing[spec.key] ?? '');
    const rawNewVal = spec.format
      ? spec.format(params.effectiveMerged)
      : String(params.effectiveMerged[spec.key] ?? '');
    const oldVal = spec.format ? rawOldVal : normalizeBlankSentinel(rawOldVal);
    const newVal = spec.format ? rawNewVal : normalizeBlankSentinel(rawNewVal);

    const equal = spec.compareEqual
      ? spec.compareEqual(params.existing, params.effectiveMerged)
      : oldVal === newVal;

    let status: FieldDiffStatus = 'unchanged';
    if (preservedSet.has(spec.key as string) || preservedSet.has(spec.presenceKey)) {
      status = 'blank_preserved';
    } else if (!equal) {
      hasAnyBusinessChange = true;
      if (!oldVal && newVal) {
        status = 'new_value';
      } else if (oldVal && !newVal) {
        status = 'explicitly_cleared';
      } else {
        status = 'modified';
      }
    }

    diffs.push({
      fieldName: spec.key,
      label: spec.label,
      oldValue: oldVal,
      newValue: newVal,
      status,
      presence,
    });
  }

  // Custom columns diff
  const customKeys = new Set([
    ...Object.keys(params.existing.customColumns || {}),
    ...Object.keys(params.effectiveMerged.customColumns || {}),
  ]);
  for (const k of Array.from(customKeys).sort()) {
    const fullKey = `customCol:${k}`;
    const presence = params.presenceMap[fullKey] || 'missing_column';
    const oldVal = params.existing.customColumns?.[k] || '';
    const newVal = params.effectiveMerged.customColumns?.[k] || '';
    let status: FieldDiffStatus = 'unchanged';
    if (preservedSet.has(fullKey)) {
      status = 'blank_preserved';
    } else if (oldVal !== newVal) {
      hasAnyBusinessChange = true;
      status = !oldVal && newVal ? 'new_value' : oldVal && !newVal ? 'explicitly_cleared' : 'modified';
    }
    diffs.push({
      fieldName: fullKey,
      label: k,
      oldValue: oldVal,
      newValue: newVal,
      status,
      presence,
    });
  }

  const existingHash = computeBusinessContentHash(params.existing);
  const effectiveMergedHash = computeBusinessContentHash(params.effectiveMerged);

  // Guard against hash collision or unformatted casing change: rely on BOTH explicit field diff & hash
  if (existingHash !== effectiveMergedHash && !hasAnyBusinessChange) {
    hasAnyBusinessChange = true;
  }

  return {
    diffs,
    hasAnyBusinessChange,
    existingHash,
    effectiveMergedHash,
  };
}
