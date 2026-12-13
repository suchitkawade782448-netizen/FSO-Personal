import { analyzeColumnMapping } from '@/lib/importEngine/columnMapper';
import { analyzeWorkbookRowsCore, type CoreAnalysisOutput, type CoreAnalysisProgress } from '@/lib/importEngine/analyzerCore';
import { parseExcelWorkbookForImport } from '@/lib/importEngine/excelParser';
import type {
  ColumnMappingAnalysis,
  ParsedWorkbookAnalysis,
  RegisterColumnMappingProfile,
  RegisterRecordEntity,
  RegisterType,
} from '@/lib/importEngine/types';

export interface WorkerAnalyzeRequest {
  requestId: string;
  batchId: string;
  fileName: string;
  buffer: ArrayBuffer;
  registerType: RegisterType;
  preferredSheetName?: string;
  preferredHeaderRowIndex?: number;
  manualOverrides?: Record<number, string | null>;
  savedProfile?: RegisterColumnMappingProfile | null;
  existingRecords: RegisterRecordEntity[];
  allowClearAllBlanks?: boolean;
}

export type WorkerAnalyzeResponse =
  | {
      requestId: string;
      type: 'progress';
      progress: CoreAnalysisProgress;
    }
  | {
      requestId: string;
      type: 'result';
      workbook: ParsedWorkbookAnalysis;
      mapping: ColumnMappingAnalysis;
      output: CoreAnalysisOutput;
    }
  | {
      requestId: string;
      type: 'error';
      errorMessage: string;
      errorCode?: string;
    };

const ctx = self as unknown as {
  onmessage: ((ev: MessageEvent<WorkerAnalyzeRequest>) => void) | null;
  postMessage: (msg: WorkerAnalyzeResponse) => void;
};

ctx.onmessage = async (ev: MessageEvent<WorkerAnalyzeRequest>) => {
  const req = ev.data;
  try {
    ctx.postMessage({
      requestId: req.requestId,
      type: 'progress',
      progress: { phase: 'parsing', percent: 10, message: 'Reading Excel worksheets in background...' },
    });

    const parsed = await parseExcelWorkbookForImport({
      fileName: req.fileName,
      buffer: req.buffer,
      registerType: req.registerType,
      preferredSheetName: req.preferredSheetName,
      preferredHeaderRowIndex: req.preferredHeaderRowIndex,
    });

    const mapping = analyzeColumnMapping({
      registerType: req.registerType,
      sheetName: parsed.analysis.selectedSheetName,
      headerRowIndex: parsed.analysis.headerRowIndex,
      rawHeaders: parsed.analysis.rawHeaders,
      savedProfile: req.savedProfile,
      manualOverrides: req.manualOverrides,
    });

    const output = analyzeWorkbookRowsCore({
      batchId: req.batchId,
      workbook: parsed.analysis,
      mapping,
      existingRecords: req.existingRecords,
      allowClearAllBlanks: req.allowClearAllBlanks,
      onProgress: (progress) => {
        ctx.postMessage({ requestId: req.requestId, type: 'progress', progress });
      },
    });

    ctx.postMessage({
      requestId: req.requestId,
      type: 'result',
      workbook: parsed.analysis,
      mapping,
      output,
    });
  } catch (err) {
    const code = (err as { code?: string })?.code;
    ctx.postMessage({
      requestId: req.requestId,
      type: 'error',
      errorCode: code,
      errorMessage: err instanceof Error ? err.message : 'Failed to analyze Excel workbook.',
    });
  }
};
