/**
 * Shared client & data validation helpers for FSO Assistant forms,
 * spreadsheets, backup restores, and numeric inputs.
 */

export function sanitizeFssaiInput(value: string): string {
  return String(value || '').replace(/\D/g, '').slice(0, 14);
}

export function validateFssaiOptional(value: string): string | null {
  const digits = String(value || '').replace(/\s+/g, '');
  if (!digits) return null;
  if (!/^\d{14}$/.test(digits)) {
    return 'FSSAI License / Reg. No. must be exactly 14 numeric digits (or leave blank if pending).';
  }
  return null;
}

export function sanitizePhoneInput(value: string): string {
  const raw = String(value || '').trim();
  const hasPlus = raw.startsWith('+');
  const digits = raw.replace(/\D/g, '').slice(0, hasPlus ? 12 : 10);
  return hasPlus ? `+${digits}` : digits;
}

export function validatePhoneOptional(value: string): string | null {
  const clean = String(value || '').replace(/[\s-]/g, '');
  if (!clean) return null;
  if (/^(?:\+91)?[6-9]\d{9}$/.test(clean) || /^\d{10,11}$/.test(clean)) {
    return null;
  }
  return 'Enter a valid 10-digit mobile number (or leave blank).';
}

export function clampNonNegativeNumber(raw: string | number | undefined | null): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100) / 100;
}

export function isValidIsoDate(value: string | undefined | null): boolean {
  const match = String(value || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function nextUniqueSampleCode(existingCodes: string[], prefix = 'SMP'): string {
  let maxNum = 0;
  const existingSet = new Set(existingCodes.map((c) => c.trim().toUpperCase()));
  for (const code of existingCodes) {
    const match = code.trim().match(/(\d+)$/);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  let candidateNum = Math.max(existingCodes.length + 1, maxNum + 1);
  let candidate = `${prefix}-${String(candidateNum).padStart(3, '0')}`;
  while (existingSet.has(candidate.toUpperCase())) {
    candidateNum++;
    candidate = `${prefix}-${String(candidateNum).padStart(3, '0')}`;
  }
  return candidate;
}
