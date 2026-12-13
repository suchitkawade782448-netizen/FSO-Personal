import type { FboShop } from './types';

export interface MaskReplacement {
  token: string;
  original: string;
}

export interface MaskedResult {
  maskedText: string;
  replacements: MaskReplacement[];
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function maskSensitiveText(rawText: string, shops: FboShop[]): MaskedResult {
  let masked = rawText;
  const replacements: MaskReplacement[] = [];
  let counter = 1;

  const replaceAndTrack = (pattern: RegExp, labelPrefix: string) => {
    masked = masked.replace(pattern, (match) => {
      const existing = replacements.find((r) => r.original === match);
      if (existing) return existing.token;
      const token = `[${labelPrefix}_${counter++}]`;
      replacements.push({ token, original: match });
      return token;
    });
  };

  // Known shop names, owner names, and addresses first
  for (const shop of shops) {
    if (shop.shopName && shop.shopName.trim().length >= 3) {
      replaceAndTrack(new RegExp(escapeRegExp(shop.shopName.trim()), 'gi'), 'SHOP');
    }
    if (shop.ownerName && shop.ownerName.trim().length >= 3) {
      replaceAndTrack(new RegExp(escapeRegExp(shop.ownerName.trim()), 'gi'), 'OWNER');
    }
    if (shop.address && shop.address.trim().length >= 6) {
      replaceAndTrack(new RegExp(escapeRegExp(shop.address.trim()), 'gi'), 'ADDRESS');
    }
  }

  // 14-digit FSSAI numbers
  replaceAndTrack(/\b[12]\d{13}\b/g, 'FSSAI_NO');

  // 10-digit Indian mobile numbers (with optional +91)
  replaceAndTrack(/(?:\+91[\s-]?)?\b[6-9]\d{9}\b/g, 'PHONE');

  // 12-digit Aadhaar-like sequences & PAN-like codes
  replaceAndTrack(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, 'ID_NUM');
  replaceAndTrack(/\b[A-Z]{5}\d{4}[A-Z]\b/g, 'PAN');

  return { maskedText: masked, replacements };
}

export function unmaskSensitiveText(maskedOutput: string, replacements: MaskReplacement[]): string {
  let restored = maskedOutput;
  for (const rep of replacements) {
    restored = restored.split(rep.token).join(rep.original);
  }
  return restored;
}
