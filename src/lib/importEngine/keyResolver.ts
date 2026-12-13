import { normalizeFssaiDigits, normalizeShopNameKey, normalizeWhitespaceCollapse } from './normalizer';
import type {
  BusinessKeyTier,
  CanonicalImprovementBusinessData,
  ProbableRelinkCandidate,
  RegisterRecordEntity,
} from './types';

function normalizeKeyToken(raw: string): string {
  return normalizeWhitespaceCollapse(raw)
    .toUpperCase()
    .replace(/[^A-Z0-9/_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function computeShopAnchor(shopName: string, fssaiNo: string, address?: string): string {
  const digits = normalizeFssaiDigits(fssaiNo);
  const shopKey = normalizeShopNameKey(shopName);
  if (digits.length >= 12) {
    if (shopKey.length >= 2 && !shopKey.startsWith('fssai ')) {
      const shortSlug = shopKey.split(' ').filter(Boolean).slice(0, 3).join('-');
      if (shortSlug) {
        return `lic:${digits}~${shortSlug}`;
      }
    }
    return `lic:${digits}`;
  }
  if (shopKey.length >= 2) {
    const wardToken = normalizeKeyToken(address || '')
      .split('-')
      .filter((t) => t.length >= 3)
      .slice(-2)
      .join('-');
    return wardToken ? `firm:${shopKey}::${wardToken}` : `firm:${shopKey}`;
  }
  return '';
}

export interface BusinessKeyResolution {
  businessKey: string;
  keyTier: BusinessKeyTier;
  shopAnchor: string;
  error?: string;
}

/**
 * 3-Tier Business Key Resolution:
 * Tier 1: Explicit immutable Ref ID (Improvement ID / Inspection ID / Notice Ref)
 * Tier 2: Sort-safe Natural Composite = Shop Anchor + Inspection Date (or Notice/Sr fallback)
 * Tier 3: Handled via findProbableDateDriftCandidate when Tier 1/2 misses due to date edit.
 */
export function resolveImprovementBusinessKey(params: {
  explicitRef?: string;
  canonical: CanonicalImprovementBusinessData;
}): BusinessKeyResolution {
  const explicit = normalizeWhitespaceCollapse(params.explicitRef);
  const shopAnchor = computeShopAnchor(
    params.canonical.shopName,
    params.canonical.fssaiNo,
    params.canonical.wardArea || params.canonical.address
  );

  if (explicit) {
    return {
      businessKey: `ref:${normalizeKeyToken(explicit)}`,
      keyTier: 'explicit_ref',
      shopAnchor,
    };
  }

  if (!shopAnchor) {
    return {
      businessKey: '',
      keyTier: 'invalid',
      shopAnchor: '',
      error: 'Missing permanent business identifier (need Firm/Shop Name or FSSAI Licence No.).',
    };
  }

  const caseAnchor =
    params.canonical.inspectionDateIso ||
    (params.canonical.noticeOfflineDateIso ? `noff:${params.canonical.noticeOfflineDateIso}` : '') ||
    (params.canonical.noticeOnlineDateIso ? `nonl:${params.canonical.noticeOnlineDateIso}` : '') ||
    (params.canonical.srNo ? `sr:${normalizeKeyToken(params.canonical.srNo)}` : '') ||
    'nodate';

  return {
    businessKey: `${shopAnchor}::${caseAnchor}`,
    keyTier: 'natural_composite',
    shopAnchor,
  };
}

/**
 * Level-1.5 Date-Drift Re-Link Guard:
 * If a row did not match on `shopAnchor::inspectionDateIso` (e.g., an officer corrected
 * an Inspection Date from 10-12-2026 to 11-12-2026 in Excel), check unmatched existing
 * records for the SAME shop sharing Sr. No or Offline/Online Notice Date.
 */
export function findProbableDateDriftCandidate(params: {
  shopAnchor: string;
  incoming: CanonicalImprovementBusinessData;
  unmatchedExistingForShop: RegisterRecordEntity[];
}): ProbableRelinkCandidate | undefined {
  if (!params.shopAnchor || params.unmatchedExistingForShop.length === 0) return undefined;

  const incomingSr = normalizeKeyToken(params.incoming.srNo);
  const incomingOff = params.incoming.noticeOfflineDateIso;
  const incomingOn = params.incoming.noticeOnlineDateIso;

  const strongMatches = params.unmatchedExistingForShop.filter((rec) => {
    const ex = rec.businessData;
    const sameSr = Boolean(incomingSr && normalizeKeyToken(ex.srNo) === incomingSr);
    const sameOffNotice = Boolean(incomingOff && ex.noticeOfflineDateIso === incomingOff);
    const sameOnNotice = Boolean(incomingOn && ex.noticeOnlineDateIso === incomingOn);
    return sameSr || sameOffNotice || sameOnNotice;
  });

  if (strongMatches.length === 1) {
    const candidate = strongMatches[0];
    return {
      existingRecordId: candidate.id,
      existingEntityId: candidate.entityId,
      existingBusinessKey: candidate.businessKey,
      oldInspectionDate: candidate.businessData.inspectionDateIso || 'Blank',
      newInspectionDate: params.incoming.inspectionDateIso || 'Blank',
      reason: 'Matched same Establishment + Notice Date / Sr. No with edited Inspection Date',
    };
  }

  if (
    params.unmatchedExistingForShop.length === 1 &&
    !params.unmatchedExistingForShop[0].businessData.closedOnFoscos
  ) {
    const sole = params.unmatchedExistingForShop[0];
    if (sole.businessData.inspectionDateIso !== params.incoming.inspectionDateIso) {
      return {
        existingRecordId: sole.id,
        existingEntityId: sole.entityId,
        existingBusinessKey: sole.businessKey,
        oldInspectionDate: sole.businessData.inspectionDateIso || 'Blank',
        newInspectionDate: params.incoming.inspectionDateIso || 'Blank',
        reason: 'Sole open record for this Establishment has a different Inspection Date',
      };
    }
  }

  return undefined;
}
