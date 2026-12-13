'use client';

export interface FssDefectPhrase {
  id: string;
  label: string;
  en: string;
  mr: string;
}

export interface FssMinSampleItem {
  food: string;
  quantity: string;
  notes: string;
}

export interface FssPenaltyItem {
  section: string;
  offence: string;
  forum: string;
  maxPenalty: string;
}

export interface FssReferenceData {
  commonDefectPhrases: FssDefectPhrase[];
  minSampleQuantities: FssMinSampleItem[];
  fssActPenalties: FssPenaltyItem[];
}

const EMPTY_REF: FssReferenceData = {
  commonDefectPhrases: [],
  minSampleQuantities: [],
  fssActPenalties: [],
};

let cachedData: FssReferenceData | null = null;
let inflightPromise: Promise<FssReferenceData> | null = null;

/**
 * Fetches /data/fssReference.json once per browser session and caches the parsed
 * payload in memory so navigating across sections never triggers duplicate requests.
 */
export async function getFssReferenceData(): Promise<FssReferenceData> {
  if (cachedData) return cachedData;
  if (inflightPromise) return inflightPromise;

  inflightPromise = fetch('/data/fssReference.json')
    .then((res) => (res.ok ? res.json() : EMPTY_REF))
    .then((raw) => {
      const normalized: FssReferenceData = {
        commonDefectPhrases: Array.isArray(raw?.commonDefectPhrases) ? raw.commonDefectPhrases : [],
        minSampleQuantities: Array.isArray(raw?.minSampleQuantities) ? raw.minSampleQuantities : [],
        fssActPenalties: Array.isArray(raw?.fssActPenalties) ? raw.fssActPenalties : [],
      };
      cachedData = normalized;
      return normalized;
    })
    .catch(() => EMPTY_REF)
    .finally(() => {
      inflightPromise = null;
    });

  return inflightPromise;
}

export function getCachedFssReferenceSync(): FssReferenceData | null {
  return cachedData;
}
