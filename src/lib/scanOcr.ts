'use client';

import { cleanDevanagariSpacing, extractMetadataAndMatchShop } from './fileExtractor';
import type { ExtractedMeta, FboShop } from './types';

export interface OcrScanResult {
  text: string;
  meta: ExtractedMeta;
  matchedShopId: string | null;
}

async function renderPdfPagesToCanvases(
  blob: Blob,
  maxPages = 8,
  scale = 2.2
): Promise<{ canvases: HTMLCanvasElement[]; totalPages: number }> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

  const buf = await blob.arrayBuffer();
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buf) });
  const pdf = await loadingTask.promise;
  const canvases: HTMLCanvasElement[] = [];
  try {
    const count = Math.min(pdf.numPages, maxPages);
    for (let p = 1; p <= count; p++) {
      const page = await pdf.getPage(p);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      canvases.push(canvas);
    }
    return { canvases, totalPages: pdf.numPages };
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}

function releaseCanvases(canvases: HTMLCanvasElement[]) {
  for (const c of canvases) {
    c.width = 0;
    c.height = 0;
  }
}

/**
 * Renders PDF pages to PNG data URLs for universal offline mobile (Android/iOS) and desktop previewing
 * without relying on <iframe src="blob:..."> which mobile browsers commonly block or crop.
 */
export async function renderPdfPreviewPages(
  blob: Blob,
  options?: { maxPages?: number; scale?: number }
): Promise<{ pageUrls: string[]; totalPages: number; truncated: boolean }> {
  const maxPages = options?.maxPages ?? 12;
  const scale = options?.scale ?? 1.65;
  const { canvases, totalPages } = await renderPdfPagesToCanvases(blob, maxPages, scale);
  try {
    const pageUrls = canvases.map((c) => c.toDataURL('image/png'));
    return {
      pageUrls,
      totalPages,
      truncated: totalPages > maxPages,
    };
  } finally {
    releaseCanvases(canvases);
  }
}

/**
 * Runs client-side Tesseract OCR (English + Marathi Devanagari by default) on an uploaded image
 * or PDF pages, then extracts FSSAI numbers, dates, sample codes, and best shop match.
 */
export async function runScanOcrOnFile(
  blob: Blob,
  fileName: string,
  mimeType: string,
  shops: FboShop[],
  lang: 'eng' | 'mar' | 'eng+mar' = 'eng+mar',
  onProgress?: (pct: number) => void
): Promise<OcrScanResult> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker(lang, 1, {
    langPath: '/tessdata',
    workerPath: '/tessdata/worker.min.js',
    corePath: '/tessdata',
    logger: (m: { status?: string; progress?: number }) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        onProgress?.(Math.round(m.progress * 100));
      }
    },
  });

  const collected: string[] = [];
  try {
    const isPdf = mimeType === 'application/pdf' || fileName.toLowerCase().endsWith('.pdf');
    if (isPdf) {
      const { canvases } = await renderPdfPagesToCanvases(blob, 8, 2.2);
      try {
        for (const c of canvases) {
          const res = await worker.recognize(c);
          if (res?.data?.text?.trim()) collected.push(res.data.text.trim());
        }
      } finally {
        releaseCanvases(canvases);
      }
    } else {
      const res = await worker.recognize(blob);
      if (res?.data?.text?.trim()) collected.push(res.data.text.trim());
    }
  } finally {
    await worker.terminate();
  }

  const text = cleanDevanagariSpacing(collected.join('\n')).trim();
  const { meta, matchedShopId } = extractMetadataAndMatchShop(text, fileName, mimeType, shops);
  return { text, meta, matchedShopId };
}
