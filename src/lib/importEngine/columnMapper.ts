import { sha256HexSync } from './fileHasher';
import { getRegisterImportConfig } from './registry';
import type {
  ColumnMappingAnalysis,
  HeaderMappingChoice,
  RegisterColumnMappingProfile,
  RegisterFieldDef,
  RegisterType,
} from './types';

export function normalizeHeaderText(raw: string): string {
  return String(raw || '')
    .replace(/\u00A0/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function compactHeaderText(raw: string): string {
  return normalizeHeaderText(raw).replace(/\s+/g, '');
}

export function computeHeaderSignature(headers: string[]): string {
  const normalized = headers
    .map((h) => normalizeHeaderText(h))
    .filter(Boolean)
    .sort();
  return sha256HexSync(normalized.join('|'));
}

function scoreAliasMatch(
  normHeader: string,
  compactHeader: string,
  field: RegisterFieldDef
): { score: number; status: 'auto_exact' | 'auto_alias' | 'ambiguous' | null } {
  if (!normHeader) return { score: 0, status: null };

  const normLabel = normalizeHeaderText(field.label);
  const compactLabel = compactHeaderText(field.label);
  if (normHeader === normLabel || compactHeader === compactLabel) {
    return { score: 1.0, status: 'auto_exact' };
  }

  let bestScore = 0;
  for (const alias of field.aliases) {
    const normA = normalizeHeaderText(alias);
    const compA = compactHeaderText(alias);
    if (normHeader === normA || compactHeader === compA) {
      return { score: 0.98, status: 'auto_alias' };
    }
    if (normHeader.length >= 4 && normA.length >= 4) {
      const hTokens = new Set(normHeader.split(' '));
      const aTokens = normA.split(' ');
      const overlapCount = aTokens.filter((t) => hTokens.has(t)).length;
      if (overlapCount === aTokens.length && aTokens.length >= 2) {
        bestScore = Math.max(bestScore, 0.86);
      } else if (overlapCount > 0) {
        const unionSize = new Set([...aTokens, ...normHeader.split(' ')]).size;
        const jaccard = overlapCount / Math.max(1, unionSize);
        if (jaccard >= 0.5) {
          bestScore = Math.max(bestScore, 0.6 + jaccard * 0.25);
        }
      }
    }
  }

  if (bestScore >= 0.82) return { score: bestScore, status: 'auto_alias' };
  if (bestScore >= 0.65) return { score: bestScore, status: 'ambiguous' };
  return { score: 0, status: null };
}

function isMandatoryGroupSatisfied(
  groupSpec: string,
  mappedTargetSet: Set<string>
): boolean {
  const alternatives = groupSpec.split('|').map((s) => s.trim());
  return alternatives.some((alt) => mappedTargetSet.has(alt));
}

function describeMandatoryGroup(groupSpec: string, fields: RegisterFieldDef[]): string {
  const alts = groupSpec.split('|').map((s) => s.trim());
  return alts
    .map((k) => fields.find((f) => f.key === k)?.label || k)
    .join(' or ');
}

export function analyzeColumnMapping(params: {
  registerType: RegisterType;
  sheetName: string;
  headerRowIndex: number;
  rawHeaders: string[];
  savedProfile?: RegisterColumnMappingProfile | null;
  manualOverrides?: Record<number, string | null>;
}): ColumnMappingAnalysis {
  const cfg = getRegisterImportConfig(params.registerType);
  const headerSignature = computeHeaderSignature(params.rawHeaders);
  const savedMap = params.savedProfile?.fieldByNormalizedHeader || {};
  const savedCustomMap = params.savedProfile?.customColumnsByHeader || {};
  const usedSavedProfile = Boolean(params.savedProfile);

  const choices: HeaderMappingChoice[] = [];

  for (let i = 0; i < params.rawHeaders.length; i++) {
    const excelHeader = (params.rawHeaders[i] || '').trim();
    const norm = normalizeHeaderText(excelHeader);
    const compact = compactHeaderText(excelHeader);
    if (!excelHeader) {
      choices.push({
        excelIndex: i,
        excelHeader: `Column ${i + 1}`,
        normalizedHeader: '',
        targetField: null,
        status: 'unmapped',
        candidateFields: [],
        confidence: 0,
      });
      continue;
    }

    // Check explicit manual UI override first
    if (params.manualOverrides && Object.prototype.hasOwnProperty.call(params.manualOverrides, i)) {
      const overrideVal = params.manualOverrides[i];
      if (!overrideVal) {
        choices.push({
          excelIndex: i,
          excelHeader,
          normalizedHeader: norm,
          targetField: null,
          status: 'unmapped',
          candidateFields: [],
          confidence: 1,
        });
      } else if (overrideVal.startsWith('customCol:')) {
        choices.push({
          excelIndex: i,
          excelHeader,
          normalizedHeader: norm,
          targetField: overrideVal,
          status: 'custom_column',
          candidateFields: [],
          confidence: 1,
        });
      } else {
        choices.push({
          excelIndex: i,
          excelHeader,
          normalizedHeader: norm,
          targetField: overrideVal,
          status: 'saved_profile',
          candidateFields: [overrideVal],
          confidence: 1,
        });
      }
      continue;
    }

    // Check previously saved confirmation for exact header signature
    if (norm && savedMap[norm]) {
      choices.push({
        excelIndex: i,
        excelHeader,
        normalizedHeader: norm,
        targetField: savedMap[norm],
        status: 'saved_profile',
        candidateFields: [savedMap[norm]],
        confidence: 1,
      });
      continue;
    }
    if (norm && savedCustomMap[norm]) {
      choices.push({
        excelIndex: i,
        excelHeader,
        normalizedHeader: norm,
        targetField: `customCol:${savedCustomMap[norm]}`,
        status: 'custom_column',
        candidateFields: [],
        confidence: 1,
      });
      continue;
    }

    // Evaluate all fields for alias scoring
    const scored = cfg.fields
      .map((f) => ({
        fieldKey: f.key,
        ...scoreAliasMatch(norm, compact, f),
      }))
      .filter((s) => s.status !== null)
      .sort((a, b) => b.score - a.score);

    if (scored.length === 0) {
      choices.push({
        excelIndex: i,
        excelHeader,
        normalizedHeader: norm,
        targetField: `customCol:${excelHeader}`,
        status: 'custom_column',
        candidateFields: [],
        confidence: 0,
      });
      continue;
    }

    const top = scored[0];
    const second = scored[1];
    const nearTie = Boolean(
      second && top.score < 0.98 && top.score - second.score < 0.14
    );

    if (top.status === 'ambiguous' || nearTie) {
      choices.push({
        excelIndex: i,
        excelHeader,
        normalizedHeader: norm,
        targetField: top.fieldKey,
        status: 'ambiguous',
        candidateFields: scored.slice(0, 3).map((s) => s.fieldKey),
        confidence: top.score,
      });
    } else {
      choices.push({
        excelIndex: i,
        excelHeader,
        normalizedHeader: norm,
        targetField: top.fieldKey,
        status: top.status!,
        candidateFields: scored.slice(0, 3).map((s) => s.fieldKey),
        confidence: top.score,
      });
    }
  }

  // Detect conflicts: two different Excel columns claiming the same internal target field
  const targetToIndices = new Map<string, number[]>();
  for (const c of choices) {
    if (!c.targetField || c.targetField.startsWith('customCol:')) continue;
    const arr = targetToIndices.get(c.targetField) || [];
    arr.push(c.excelIndex);
    targetToIndices.set(c.targetField, arr);
  }

  const duplicateTargetConflicts: { targetField: string; excelIndices: number[] }[] = [];
  for (const [targetField, indices] of targetToIndices.entries()) {
    if (indices.length <= 1) continue;

    // Auto-resolve if one has exact >= 0.98 confidence and the others are < 0.98
    const exactOnes = indices.filter((idx) => (choices[idx]?.confidence || 0) >= 0.98);
    if (exactOnes.length === 1 && !params.manualOverrides) {
      const winnerIdx = exactOnes[0];
      for (const idx of indices) {
        if (idx !== winnerIdx) {
          const fallback = choices[idx].candidateFields.find((f) => f !== targetField && !targetToIndices.has(f));
          if (fallback) {
            choices[idx].targetField = fallback;
            choices[idx].status = 'auto_alias';
          } else {
            choices[idx].targetField = `customCol:${choices[idx].excelHeader}`;
            choices[idx].status = 'custom_column';
          }
        }
      }
    } else {
      duplicateTargetConflicts.push({ targetField, excelIndices: indices });
      for (const idx of indices) {
        if (choices[idx]) choices[idx].status = 'ambiguous';
      }
    }
  }

  const mappedTargets = new Set<string>();
  for (const c of choices) {
    if (c.targetField && !c.targetField.startsWith('customCol:')) {
      mappedTargets.add(c.targetField);
    }
  }

  const missingMandatoryFields = cfg.mandatoryFields
    .filter((group) => !isMandatoryGroupSatisfied(group, mappedTargets))
    .map((group) => ({
      field: group,
      label: describeMandatoryGroup(group, cfg.fields),
    }));

  const missingOptionalFields = cfg.fields
    .filter((f) => !mappedTargets.has(f.key))
    .map((f) => ({ field: f.key, label: f.label }));

  const unknownColumns = choices.filter(
    (c) => c.normalizedHeader && (c.status === 'custom_column' || c.status === 'unmapped')
  );

  const hasAmbiguous = choices.some((c) => c.status === 'ambiguous');
  const requiresConfirmation =
    missingMandatoryFields.length > 0 ||
    duplicateTargetConflicts.length > 0 ||
    hasAmbiguous;

  return {
    registerType: params.registerType,
    sheetName: params.sheetName,
    headerRowIndex: params.headerRowIndex,
    headerSignature,
    choices,
    missingMandatoryFields,
    missingOptionalFields,
    unknownColumns,
    duplicateTargetConflicts,
    requiresConfirmation,
    usedSavedProfile,
  };
}

export function buildMappingProfilePayload(params: {
  analysis: ColumnMappingAnalysis;
  confirmedBy: string;
}): Omit<RegisterColumnMappingProfile, 'id' | 'createdAt' | 'updatedAt'> {
  const fieldByNormalizedHeader: Record<string, string> = {};
  const customColumnsByHeader: Record<string, string> = {};

  for (const ch of params.analysis.choices) {
    if (!ch.normalizedHeader || !ch.targetField) continue;
    if (ch.targetField.startsWith('customCol:')) {
      customColumnsByHeader[ch.normalizedHeader] = ch.targetField.slice('customCol:'.length);
    } else {
      fieldByNormalizedHeader[ch.normalizedHeader] = ch.targetField;
    }
  }

  return {
    registerType: params.analysis.registerType,
    headerSignature: params.analysis.headerSignature,
    fieldByNormalizedHeader,
    customColumnsByHeader,
    confirmedBy: params.confirmedBy,
  };
}
