'use client';

import React from 'react';
import SmartRegisterImportModal from '@/components/import/SmartRegisterImportModal';
import type { ParsedImprovementRegisterResult } from '@/lib/registerParser';
import type { RegisterImportSummary } from '@/lib/registerSync';

interface RegisterImportModalProps {
  file?: File;
  parsed?: ParsedImprovementRegisterResult;
  fileName: string;
  initialOfficerName?: string;
  onClose: () => void;
  onImported: (summary: RegisterImportSummary) => void;
}

export default function RegisterImportModal(props: RegisterImportModalProps) {
  return <SmartRegisterImportModal {...props} />;
}
