/**
 * Marathi Phonetic Typing (Roman -> Devanagari), Search Normalization,
 * and Legacy Non-Unicode Font Detection utilities for Maharashtra FDA FSOs.
 */

const MARATHI_FDA_DICT: Record<string, string[]> = {
  namaskar: ['नमस्कार'],
  prati: ['प्रति'],
  mahoday: ['महोदय', 'महोदया'],
  mahodaya: ['महोदया', 'महोदय'],
  vishay: ['विषय'],
  sandarbh: ['संदर्भ'],
  dinank: ['दिनांक'],
  tarikh: ['तारीख'],
  maharashtra: ['महाराष्ट्र'],
  shasan: ['शासन'],
  anna: ['अन्न'],
  aushadh: ['औषध'],
  prashasan: ['प्रशासन'],
  suraksha: ['सुरक्षा'],
  kayda: ['कायदा'],
  niyam: ['नियम'],
  niyaman: ['नियमन'],
  kalam: ['कलम'],
  adhikari: ['अधिकारी'],
  padnirdeshit: ['पदनिर्देशित'],
  sahayak: ['सहायक'],
  ayukt: ['आयुक्त'],
  tapasani: ['तपासणी', 'तपासनी'],
  tapasni: ['तपासणी'],
  truti: ['त्रुटी'],
  trutya: ['त्रुटी', 'त्रुट्या'],
  ahaval: ['अहवाल'],
  ahwal: ['अहवाल'],
  purtata: ['पूर्तता'],
  khulasa: ['खुलासा'],
  sudharana: ['सुधारणा'],
  sudharna: ['सुधारणा'],
  notice: ['नोटीस'],
  notis: ['नोटीस'],
  panchnama: ['पंचनामा'],
  panch: ['पंच'],
  pancha: ['पंचा', 'पंच'],
  japti: ['जप्ती'],
  nasht: ['नष्ट'],
  namuna: ['नमुना'],
  namune: ['नमुने'],
  takrar: ['तक्रार'],
  nivarana: ['निवारण'],
  nivaran: ['निवारण'],
  uttar: ['उत्तर'],
  parvana: ['परवाना'],
  parwana: ['परवाना'],
  kramank: ['क्रमांक'],
  aasthapana: ['आस्थापना'],
  asthapana: ['आस्थापना'],
  vyavasayik: ['व्यावसायिक'],
  malak: ['मालक'],
  dukan: ['दुकान'],
  dukaan: ['दुकान'],
  patta: ['पत्ता'],
  swachhata: ['स्वच्छता'],
  swachh: ['स्वच्छ'],
  swachhataa: ['स्वच्छता'],
  niyojan: ['नियोजन'],
  masik: ['मासिक'],
  masik_swachhata: ['मासिक स्वच्छता'],
  tapman: ['तापमान'],
  nond: ['नोंद'],
  takta: ['तक्ता'],
  suchi: ['सूची'],
  sanlagnak: ['संलग्नक'],
  samiksha: ['समीक्षा'],
  pramanpatra: ['प्रमाणपत्र'],
  karyavahi: ['कार्यवाही'],
  karyalay: ['कार्यालय'],
  swakshari: ['स्वाक्षरी'],
  shikka: ['शिक्का'],
  samaksh: ['समक्ष'],
  upasthit: ['उपस्थित'],
  upasthiti: ['उपस्थिती'],
  kalave: ['कळावे'],
  aapla: ['आपला', 'आपली'],
  aapli: ['आपली', 'आपला'],
  vishwasu: ['विश्वासू'],
  dhanyawad: ['धन्यवाद'],
  dhanyavad: ['धन्यवाद'],
  krupaya: ['कृपया'],
  sadar: ['सदर'],
  khalil: ['खालील'],
  pramane: ['प्रमाणे'],
  anusangane: ['अनुषंगाने'],
  antargat: ['अंतर्गत'],
  karnyat: ['करण्यात'],
  karave: ['करावे', 'करावी'],
  karavi: ['करावी', 'करावे'],
  aahe: ['आहे'],
  aahet: ['आहेत'],
  nahi: ['नाही', 'नाहीत'],
  nahit: ['नाहीत'],
  ani: ['आणि'],
  va: ['व'],
  madhye: ['मध्ये'],
  madhe: ['मध्ये'],
  aale: ['आले', 'आली'],
  aali: ['आली', 'आले'],
  aadhulun: ['आढळून'],
  aadhalun: ['आढळून'],
  hote: ['होते', 'होती'],
  yanchi: ['यांची', 'यांचे'],
  yanche: ['यांचे', 'यांची'],
  tyanchi: ['त्यांची'],
  babat: ['बाबत'],
  dakhil: ['दाखल'],
  bhande: ['भांडे', 'भांडी'],
  bhandi: ['भांडी'],
  tel: ['तेल'],
  tup: ['तूप'],
  dudh: ['दूध'],
  mithai: ['मिठाई'],
  pani: ['पाणी'],
  panyachi: ['पाण्याची'],
  khaddya: ['खाद्य'],
  padarth: ['पदार्थ'],
  mudat: ['मुदत'],
  band: ['बंद'],
  chalu: ['चालू'],
  vikreta: ['विक्रेता'],
  grahak: ['ग्राहक'],
  baki: ['बाकी'],
  purn: ['पूर्ण'],
  purna: ['पूर्ण'],
  kelel: ['केलेल्या'],
  kelea: ['केले'],
  shakyata: ['शक्यता'],
  banava: ['बनवा'],
  dakhva: ['दाखवा'],
  shodha: ['शोधा'],
};

const INDEP_VOWELS: [string, string][] = [
  ['aa', 'आ'],
  ['ai', 'ऐ'],
  ['au', 'औ'],
  ['ee', 'ई'],
  ['oo', 'ऊ'],
  ['ri', 'ऋ'],
  ['ru', 'ऋ'],
  ['a', 'अ'],
  ['i', 'इ'],
  ['u', 'उ'],
  ['e', 'ए'],
  ['o', 'ओ'],
];

const MATRAS: [string, string][] = [
  ['aa', 'ा'],
  ['ai', 'ै'],
  ['au', 'ौ'],
  ['ee', 'ी'],
  ['ii', 'ी'],
  ['oo', 'ू'],
  ['uu', 'ू'],
  ['ri', 'ृ'],
  ['ru', 'ृ'],
  ['a', ''],
  ['i', 'ि'],
  ['u', 'ु'],
  ['e', 'े'],
  ['o', 'ो'],
];

const CONSONANTS: [string, string][] = [
  ['ksh', 'क्ष'],
  ['dny', 'ज्ञ'],
  ['gny', 'ज्ञ'],
  ['shr', 'श्र'],
  ['chh', 'छ'],
  ['shh', 'ष'],
  ['kh', 'ख'],
  ['gh', 'घ'],
  ['ch', 'च'],
  ['jh', 'झ'],
  ['th', 'थ'],
  ['dh', 'ध'],
  ['ph', 'फ'],
  ['bh', 'भ'],
  ['sh', 'श'],
  ['ny', 'ञ'],
  ['tr', 'त्र'],
  ['k', 'क'],
  ['g', 'ग'],
  ['j', 'ज'],
  ['t', 'त'],
  ['d', 'द'],
  ['n', 'न'],
  ['p', 'प'],
  ['f', 'फ'],
  ['b', 'ब'],
  ['m', 'म'],
  ['y', 'य'],
  ['r', 'र'],
  ['l', 'ल'],
  ['L', 'ळ'],
  ['v', 'व'],
  ['w', 'व'],
  ['s', 'स'],
  ['h', 'ह'],
  ['T', 'ट'],
  ['D', 'ड'],
  ['N', 'ण'],
  ['S', 'ष'],
  ['z', 'झ'],
  ['x', 'क्ष'],
  ['c', 'च'],
  ['q', 'क'],
];

function matchPrefix<T extends string>(src: string, idx: number, table: [string, T][]): [string, T] | null {
  const slice = src.slice(idx);
  for (const [pat, out] of table) {
    if (slice.startsWith(pat)) return [pat, out];
  }
  return null;
}

/**
 * Syllabic Roman-to-Devanagari Marathi transliterator for arbitrary words.
 */
export function phoneticSyllableTransliterate(rawWord: string): string {
  if (!rawWord) return '';
  // Preserve existing Devanagari or digits-only tokens untouched
  if (/^[\u0900-\u097F]+$/.test(rawWord) || /^\d+$/.test(rawWord)) {
    return rawWord;
  }

  // Lowercase except explicit retroflex markers (T, D, N, L, S)
  const w = rawWord.replace(/[A-Z]/g, (ch) =>
    ch === 'T' || ch === 'D' || ch === 'N' || ch === 'L' || ch === 'S' ? ch : ch.toLowerCase()
  );

  let out = '';
  let i = 0;

  while (i < w.length) {
    const ch = w[i];

    // Pass through Devanagari or punctuation/digits
    if (!/[a-zA-Z]/.test(ch)) {
      out += ch;
      i++;
      continue;
    }

    // Special trailing anusvara 'n'/'m' right before another consonant (not at word start)
    if (i > 0 && (ch === 'n' || ch === 'm')) {
      const nextCh = w[i + 1];
      if (nextCh && /[bcdfghjklmnpqrstvwxzTDNLS]/i.test(nextCh)) {
        // Only treat 'n'+'y' as न्या unless not ny
        if (!(ch === 'n' && (nextCh === 'y' || nextCh === 'Y'))) {
          out += 'ं';
          i++;
          continue;
        }
      }
    }

    const consMatch = matchPrefix(w, i, CONSONANTS);
    if (consMatch) {
      const [pat, devCons] = consMatch;
      i += pat.length;

      // Handle ending 'm' right after a vowel already appended, vs consonant + vowel
      const matraMatch = i < w.length ? matchPrefix(w, i, MATRAS) : null;
      if (matraMatch) {
        const [mPat, matra] = matraMatch;
        out += devCons + matra;
        i += mPat.length;
      } else {
        // Consonant followed by another consonant (conjunct) -> halant, EXCEPT word-final schwa deletion
        const nextIsCons = i < w.length && Boolean(matchPrefix(w, i, CONSONANTS));
        if (nextIsCons) {
          out += devCons + '\u094D';
        } else {
          out += devCons;
        }
      }
      continue;
    }

    const vowelMatch = matchPrefix(w, i, INDEP_VOWELS);
    if (vowelMatch) {
      const [vPat, devVowel] = vowelMatch;
      out += devVowel;
      i += vPat.length;
      continue;
    }

    out += ch;
    i++;
  }

  return out.normalize('NFC');
}

export function transliterateWordToMarathi(word: string): string {
  const clean = word.trim();
  if (!clean) return word;
  const lower = clean.toLowerCase();
  const dict = MARATHI_FDA_DICT[lower];
  if (dict && dict.length > 0) return dict[0];
  return phoneticSyllableTransliterate(clean);
}

export function getMarathiWordSuggestions(word: string): string[] {
  const clean = word.trim();
  if (!clean || !/[a-zA-Z]/.test(clean)) return [];
  const lower = clean.toLowerCase();
  const list: string[] = [];

  const exact = MARATHI_FDA_DICT[lower];
  if (exact) list.push(...exact);

  const primary = phoneticSyllableTransliterate(clean);
  if (primary && !list.includes(primary)) list.push(primary);

  // Add retroflex/long-vowel variant if helpful (e.g. t->ट, d->ड, l->ळ)
  const retroVariant = phoneticSyllableTransliterate(
    clean.replace(/t/g, 'T').replace(/d/g, 'D')
  );
  if (retroVariant && !list.includes(retroVariant)) list.push(retroVariant);

  const laVariant = clean.includes('l') ? phoneticSyllableTransliterate(clean.replace(/l/g, 'L')) : '';
  if (laVariant && !list.includes(laVariant)) list.push(laVariant);

  // Prefix dictionary suggestions for quick autocomplete while typing
  if (lower.length >= 3) {
    for (const [k, vals] of Object.entries(MARATHI_FDA_DICT)) {
      if (k.startsWith(lower) && k !== lower) {
        for (const v of vals) {
          if (!list.includes(v)) list.push(v);
        }
      }
      if (list.length >= 5) break;
    }
  }

  return list.slice(0, 5);
}

/**
 * Converts an entire English-typed Marathi sentence/paragraph into Devanagari script cleanly.
 */
export function convertRomanTextToMarathi(text: string): string {
  return text.replace(/[a-zA-Z]+/g, (token) => transliterateWordToMarathi(token));
}

/**
 * Converts only the active ASCII word immediately before `cursorPos` (used on Space / Enter in Marathi typing mode).
 */
export function convertWordBeforeCursor(
  text: string,
  cursorPos: number
): { nextText: string; nextCursor: number; activeToken: string; suggestions: string[] } {
  const before = text.slice(0, cursorPos);
  const after = text.slice(cursorPos);
  const match = before.match(/([a-zA-Z]+)$/);
  if (!match) {
    return { nextText: text, nextCursor: cursorPos, activeToken: '', suggestions: [] };
  }
  const token = match[1];
  const converted = transliterateWordToMarathi(token);
  const replacedBefore = before.slice(0, before.length - token.length) + converted;
  return {
    nextText: replacedBefore + after,
    nextCursor: replacedBefore.length,
    activeToken: token,
    suggestions: getMarathiWordSuggestions(token),
  };
}

export function getActiveWordAtCursor(text: string, cursorPos: number): { token: string; start: number; end: number } {
  const before = text.slice(0, cursorPos);
  const match = before.match(/([a-zA-Z]+)$/);
  if (!match) return { token: '', start: cursorPos, end: cursorPos };
  return {
    token: match[1],
    start: cursorPos - match[1].length,
    end: cursorPos,
  };
}

/**
 * Normalizes text for bilingual search:
 * - NFC Unicode normalization
 * - Cleans accidental PDF Devanagari matra/virama spaces
 * - Folds Devanagari numerals ०-९ to 0-9
 */
export function normalizeSearchText(text: string): string {
  const mrDigitMap: Record<string, string> = {
    '०': '0',
    '१': '1',
    '२': '2',
    '३': '3',
    '४': '4',
    '५': '5',
    '६': '6',
    '७': '7',
    '८': '8',
    '९': '9',
  };
  return String(text || '')
    .normalize('NFC')
    .replace(/[०-९]/g, (d) => mrDigitMap[d] ?? d)
    .replace(/[ \t]+([\u0900-\u0903\u093A-\u094F\u0951-\u0957\u0962-\u0963])/g, '$1')
    .replace(/\u094D[ \t]+(?=[\u0915-\u0939\u0958-\u095F])/g, '\u094D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Detects legacy non-Unicode ASCII Marathi fonts (KrutiDev / Shree-Lipi / Shivaji) inside PDFs
 * so OCR runs automatically instead of keeping unreadable gibberish tokens.
 */
export function looksLikeLegacyMarathiAscii(text: string): boolean {
  const sample = (text || '').trim();
  if (sample.length < 20) return false;
  // Common KrutiDev / ShreeLipi tokens in Maharashtra FDA letters (e.g. प्रति=izfr, दिनांक=fnukad, महोदय=egksn;, अन्न=vUu)
  const legacyMarkers =
    /\b(?:izfr|fnukad|egksn;|dk;kZy;|vUu|vkS"k|eqacbZ|egkjk"V|rglhy|yk;lsUl|fu;e)\b|[{}\[\]~][a-zA-Z]{2,}|[a-zA-Z]{2,}[;"][a-zA-Z]{1,}/g;
  const matches = sample.match(legacyMarkers) || [];
  return matches.length >= 3;
}

export const COMMON_MARATHI_FSO_SNIPPETS: { label: string; text: string }[] = [
  { label: 'स्वच्छतेचा अभाव', text: 'परिसरात स्वच्छतेचा अभाव आढळून आला.' },
  { label: 'लेबलिंग त्रुटी', text: 'अन्न पदार्थांवर नियमनुसार लेबल व मुदत (Expiry Date) नमूद नाही.' },
  { label: 'मेडिकल प्रमाणपत्र', text: 'कामगारांचे वार्षिक वैद्यकीय तपासणी प्रमाणपत्र उपलब्ध नाही.' },
  { label: 'परवाना प्रदर्शन', text: 'FSSAI परवाना ग्राहकांना दिसेल अशा दर्शनी भागात लावलेला नाही.' },
  { label: 'पाणी तपासणी', text: 'पिण्याच्या पाण्याचा IS 10500 प्रयोगशाळा तपासणी अहवाल सादर केलेला नाही.' },
  { label: 'कीड नियंत्रण', text: 'पेस्ट कंट्रोल (कीड नियंत्रण) नोंदवही अद्ययावत नाही.' },
  { label: 'रेफ्रिजरेटर तापमान', text: 'रेफ्रिजरेटरचे तापमान विहित मर्यादेत (≤ ५°से.) नोंदविलेले नाही.' },
  { label: 'खुले अन्न झाकलेले नाही', text: 'विक्रीस ठेवलेले अन्न पदार्थ धूळ व कीटकांपासून संरक्षित (झाकलेले) नाहीत.' },
];
