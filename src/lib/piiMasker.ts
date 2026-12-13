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

const PLACEHOLDER_SPLIT_RE = /(\[[A-Z_]+_\d+\])/g;
const PLACEHOLDER_EXACT_RE = /^\[[A-Z_]+_\d+\]$/;

function replaceOutsidePlaceholders(
  input: string,
  pattern: RegExp,
  replacer: (match: string) => string
): string {
  return input
    .split(PLACEHOLDER_SPLIT_RE)
    .map((segment) => (PLACEHOLDER_EXACT_RE.test(segment) ? segment : segment.replace(pattern, replacer)))
    .join('');
}

export function maskSensitiveText(rawText: string, shops: FboShop[]): MaskedResult {
  let masked = rawText;
  const replacements: MaskReplacement[] = [];
  let counter = 1;

  const replaceAndTrack = (pattern: RegExp, labelPrefix: string) => {
    masked = replaceOutsidePlaceholders(masked, pattern, (match) => {
      const existing = replacements.find((r) => r.original === match);
      if (existing) return existing.token;
      const token = `[${labelPrefix}_${counter++}]`;
      replacements.push({ token, original: match });
      return token;
    });
  };

  // Specific identifiers first (numbers/codes) so partial address/shop text never fragments them
  // 14-digit FSSAI numbers (contiguous or space/hyphen separated)
  replaceAndTrack(/(?<!\d)[12]\d{3}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{2}(?!\d)/gu, 'FSSAI_NO');

  // 10-digit Indian mobile numbers (with optional +91, contiguous or spaced)
  replaceAndTrack(/(?<!\d)(?:\+91[\s-]?)?[6-9]\d{9}(?!\d)/gu, 'PHONE');

  // 12-digit Aadhaar-like sequences & PAN-like codes
  replaceAndTrack(/(?<!\d)\d{4}[\s-]?\d{4}[\s-]?\d{4}(?!\d)/gu, 'ID_NUM');
  replaceAndTrack(/(?<![A-Z0-9])[A-Z]{5}\d{4}[A-Z](?![A-Z0-9])/gu, 'PAN');

  // Known shop names, owner names, and addresses with word boundaries
  for (const shop of shops) {
    const cleanShop = shop.shopName?.trim() || '';
    if (cleanShop.length >= 4) {
      replaceAndTrack(
        new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(cleanShop)}(?![\\p{L}\\p{N}])`, 'giu'),
        'SHOP'
      );
    }
    const cleanOwner = shop.ownerName?.trim() || '';
    if (cleanOwner.length >= 4) {
      replaceAndTrack(
        new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(cleanOwner)}(?![\\p{L}\\p{N}])`, 'giu'),
        'OWNER'
      );
    }
    const cleanAddr = shop.address?.trim() || '';
    if (cleanAddr.length >= 6) {
      replaceAndTrack(
        new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(cleanAddr)}(?![\\p{L}\\p{N}])`, 'giu'),
        'ADDRESS'
      );
    }
  }

  return { maskedText: masked, replacements };
}

export function unmaskSensitiveText(maskedOutput: string, replacements: MaskReplacement[]): string {
  let restored = maskedOutput;
  for (const rep of replacements) {
    restored = restored.split(rep.token).join(rep.original);
  }
  return restored;
}
