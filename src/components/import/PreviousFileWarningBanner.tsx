'use client';

import React from 'react';
import { History } from 'lucide-react';
import type { ImportBatchRecord } from '@/lib/importEngine/types';

interface PreviousFileWarningBannerProps {
  previousBatch: ImportBatchRecord;
}

export default function PreviousFileWarningBanner({ previousBatch }: PreviousFileWarningBannerProps) {
  const uploadedAtText = new Date(previousBatch.importedAt).toLocaleString();

  return (
    <div className="p-3 rounded-xl bg-info-bg border border-info-border text-info-ink text-xs space-y-1">
      <div className="flex items-start gap-2">
        <History className="w-4 h-4 shrink-0 mt-0.5" />
        <div className="min-w-0 space-y-0.5">
          <div className="font-bold">
            Exact Same File Already Imported Previously (SHA-256 Match)
          </div>
          <p className="text-[11px] leading-relaxed">
            Uploaded on <strong>{uploadedAtText}</strong> by{' '}
            <strong>{previousBatch.importedBy || 'Officer'}</strong> ({previousBatch.fileName} ·{' '}
            {previousBatch.insertedCount} inserted, {previousBatch.approvedUpdatedCount} updated,{' '}
            {previousBatch.skippedUnchangedCount} skipped).
          </p>
          <p className="text-[10px] opacity-90">
            Re-uploading is allowed and safe: record-level business keys &amp; hashes below will prevent any duplicate insertions.
          </p>
        </div>
      </div>
    </div>
  );
}
