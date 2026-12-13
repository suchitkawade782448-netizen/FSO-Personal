# Maharashtra FDA FSO Assistant (Offline-First PWA)

A mobile-first, offline-capable digital assistant for Maharashtra Food Safety Officers (FSS Act, 2006 & FSS Rules, 2011). Stores Shops, Inspections, Sec 32 Improvement Notices, FBO Replies, Sec 47 Food Samples, AO/Court Cases, and Watermarked/SHA-256 Evidence Photos on-device in IndexedDB (`Dexie.js`).

## Key Capabilities

- **Today's Work & Upload (`/`)**: 3-step onboarding/workflow checklist, instant full-text search across shops and inside uploaded PDFs, Re-Inspection Radar, Sample Dispatch / 14d Lab / 30d RFL Appeal / Sec 77 1-Year deadlines, and interactive Chart.js analytics.
- **Shop Folders (`/fbos`)**: Bulk import FoSCoS `.xlsx`/`.csv` lists, Edit/Delete shops & visits, 4-step shop status progress strip, and 1-click Case ZIP export.
- **Make Notice / Form (`/documents`)**: 8 bilingual (English / Marathi) templates (`Non-Compliance Report`, `Sec 32 Draft`, `Form V-A`, `Form VI`, `Specimen Seal`, `Panchnama`, `Seizure/Destruction Memo`, `BSA Sec 63 Photo Certificate`) with live A4 preview, `.docx` export, starter `.docx` downloads, and custom `.docx` template upload.
- **Scan OCR & Photo Evidence**: Client-side GPS + timestamp + SHA-256 photo stamping, plus offline `tesseract.js` OCR for scanned PDFs/images and legacy `.doc`/`.xls` text scanning.
- **Food Samples (`/samples`) & Court/AO Cases (`/cases`)**: Add, edit, delete, cost reimbursement tracking, and `.ics` phone calendar reminders.
- **Smart Assistant & FSO Helper (`/agent` + bottom drawer)**: Local offline vault chat, voice dictation, PII masking preview before optional Gemini/Groq drafting, and executable in-app quick actions.
- **Excel, Print MIS & Google Drive (`/reports`)**: Monthly MIS Excel (`.xlsx`), Charge Handover workbook, Printable A4 Monthly MIS PDF, FSS Act Penalty & Min Sample Qty cheat-sheets, systematic Google Drive folder auto-sync, `.zip` structured folder export, and AES-256-GCM password-encrypted `.fsobackup` archives.

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. Optional environment variables (see `.env.example`) can be added to `.env.local` for Gemini/Groq drafting and Google Drive OAuth sync.

## Verification Scripts

```bash
npm test          # Vitest unit tests
npx tsc --noEmit  # TypeScript check
npm run lint      # ESLint
npm run build     # Production build
```
