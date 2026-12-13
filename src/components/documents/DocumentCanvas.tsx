'use client';

import React from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Pencil,
  Plus,
  RotateCcw,
  Table2,
  Trash2,
} from 'lucide-react';
import MarathiTextArea from '@/components/field/MarathiTextArea';
import { useAutoResetConfirm } from '@/hooks/useAutoResetConfirm';
import type { RenderedDocModel, RenderedDocTable } from '@/lib/docPreviewModel';

interface DocumentCanvasProps {
  model: RenderedDocModel;
  editMode: boolean;
  hasCustomEdits: boolean;
  onToggleEditMode: () => void;
  onChangeModel: (next: RenderedDocModel) => void;
  onResetToTemplate: () => void;
}

export function cloneDocModel(model: RenderedDocModel): RenderedDocModel {
  return {
    headerLines: [...model.headerLines],
    title: model.title,
    subtitle: model.subtitle,
    refLine: model.refLine,
    metaRows: model.metaRows.map((r) => ({ ...r })),
    bodyParagraphs: [...model.bodyParagraphs],
    tables: (model.tables || []).map((t) => ({
      caption: t.caption,
      headers: [...t.headers],
      rows: t.rows.map((row) => [...row]),
    })),
    signatures: [...model.signatures],
  };
}

function DocumentCanvas({
  model,
  editMode,
  hasCustomEdits,
  onToggleEditMode,
  onChangeModel,
  onResetToTemplate,
}: DocumentCanvasProps) {
  const { armedId: confirmSigIdx, arm: armConfirmSig, reset: resetConfirmSig } = useAutoResetConfirm();
  function updateDoc(patch: Partial<RenderedDocModel>) {
    onChangeModel({ ...cloneDocModel(model), ...patch });
  }

  function updateTable(tableIdx: number, updater: (tbl: RenderedDocTable) => RenderedDocTable) {
    const tables = [...(model.tables || [])].map((t, idx) =>
      idx === tableIdx ? updater(t) : t
    );
    updateDoc({ tables });
  }

  const tables = model.tables || [];

  return (
    <div className="space-y-2.5">
      {/* Sticky Top Document Toolbar */}
      <div className="no-print sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-2xl bg-surface/95 backdrop-blur-md border border-line-subtle shadow-xs text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${
              editMode
                ? 'bg-brand-soft text-brand-ink border-brand-border'
                : hasCustomEdits
                ? 'bg-info-bg text-info-ink border-info-border'
                : 'bg-surface-muted text-ink-secondary border-line-subtle'
            }`}
          >
            {editMode ? 'Editing Content' : hasCustomEdits ? 'Custom Edits Saved' : 'A4 Live Preview'}
          </span>
          <span className="text-[11px] text-ink-muted truncate hidden sm:inline">
            {editMode
              ? 'Add, edit, or delete any heading, paragraph, table row, or signature.'
              : 'Click Edit Content Manually to change or add/remove anything.'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {hasCustomEdits && (
            <button
              type="button"
              onClick={onResetToTemplate}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-surface-muted border border-line text-ink-secondary hover:text-ink hover:border-brand cursor-pointer"
              title="Discard manual edits and restore template defaults"
            >
              <RotateCcw className="w-3 h-3" />
              Reset Default
            </button>
          )}
          <button
            type="button"
            onClick={onToggleEditMode}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold cursor-pointer transition-all ${
              editMode
                ? 'bg-action-dark text-action-dark-fg hover:bg-action-dark-hover'
                : 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-sm'
            }`}
          >
            {editMode ? (
              <>
                <Check className="w-3.5 h-3.5" />
                Done Editing (Preview A4)
              </>
            ) : (
              <>
                <Pencil className="w-3.5 h-3.5" />
                Edit Content Manually
              </>
            )}
          </button>
        </div>
      </div>

      {/* A4 Official Print-Ready Paper */}
      <article className="fso-tab-enter bg-white rounded-2xl border border-slate-300/90 p-5 sm:p-8 space-y-4 text-slate-900 shadow-lg shadow-slate-900/5 print:border-0 print:shadow-none print:p-4">
        {/* Header Lines, Title, Subtitle */}
        <div className="text-center space-y-1.5 border-b border-slate-300 pb-4">
          {editMode ? (
            <div className="space-y-1.5 text-left">
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                <span>Header Lines</span>
                <button
                  type="button"
                  onClick={() => updateDoc({ headerLines: [...model.headerLines, 'New Header Line'] })}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Add Line
                </button>
              </div>
              {model.headerLines.map((line, i) => (
                <div key={i} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={line}
                    onChange={(e) => {
                      const next = [...model.headerLines];
                      next[i] = e.target.value;
                      updateDoc({ headerLines: next });
                    }}
                    className="flex-1 px-2.5 py-1 rounded-lg border border-slate-300 bg-slate-50 text-xs text-slate-900 text-center font-medium focus:bg-white focus:outline-none focus:border-lime-600"
                  />
                  <button
                    type="button"
                    aria-label="Remove header line"
                    onClick={() => updateDoc({ headerLines: model.headerLines.filter((_, idx) => idx !== i) })}
                    className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}

              <div className="pt-2 space-y-1.5">
                <label className="block space-y-0.5">
                  <span className="text-[11px] font-semibold text-slate-600">Document Title</span>
                  <input
                    type="text"
                    value={model.title}
                    onChange={(e) => updateDoc({ title: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-sm font-bold text-slate-900 text-center focus:bg-white focus:outline-none focus:border-lime-600"
                  />
                </label>
                <label className="block space-y-0.5">
                  <span className="text-[11px] font-semibold text-slate-600">Subtitle / Legal Act Reference</span>
                  <input
                    type="text"
                    value={model.subtitle}
                    onChange={(e) => updateDoc({ subtitle: e.target.value })}
                    className="w-full px-2.5 py-1 rounded-lg border border-slate-300 bg-slate-50 text-xs text-slate-700 text-center focus:bg-white focus:outline-none focus:border-lime-600"
                  />
                </label>
              </div>
            </div>
          ) : (
            <>
              {model.headerLines.map((line, i) => (
                <div
                  key={i}
                  className={i === 0 ? 'text-sm font-bold tracking-wide' : 'text-xs font-medium text-slate-700'}
                >
                  {line}
                </div>
              ))}
              <h2 className="text-base font-bold pt-2 underline">{model.title}</h2>
              {model.subtitle && <div className="text-xs text-slate-600">{model.subtitle}</div>}
            </>
          )}
        </div>

        {/* Ref Line */}
        {editMode ? (
          <label className="block space-y-0.5">
            <span className="text-[11px] font-semibold text-slate-600">Reference / Outward Line</span>
            <input
              type="text"
              value={model.refLine}
              onChange={(e) => updateDoc({ refLine: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-900 focus:bg-white focus:outline-none focus:border-lime-600"
            />
          </label>
        ) : (
          <div className="text-xs font-semibold">{model.refLine}</div>
        )}

        {/* Key-Value Info Table (metaRows) */}
        {(model.metaRows.length > 0 || editMode) && (
          <div className="space-y-1.5">
            {editMode && (
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                <span>Info Table Rows</span>
                <button
                  type="button"
                  onClick={() =>
                    updateDoc({ metaRows: [...model.metaRows, { label: 'Field Name', value: 'Details' }] })
                  }
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Add Info Row
                </button>
              </div>
            )}

            {model.metaRows.length > 0 && (
              <table className="w-full border-collapse text-xs">
                <tbody>
                  {model.metaRows.map((row, idx) => (
                    <tr key={idx} className="border border-slate-300">
                      {editMode ? (
                        <>
                          <td className="w-1/3 p-1.5 bg-slate-50 border-r border-slate-300 align-top">
                            <input
                              type="text"
                              value={row.label}
                              onChange={(e) => {
                                const next = [...model.metaRows];
                                next[idx] = { ...row, label: e.target.value };
                                updateDoc({ metaRows: next });
                              }}
                              className="w-full px-2 py-1 rounded border border-slate-300 bg-white font-semibold text-xs text-slate-900"
                            />
                          </td>
                          <td className="p-1.5 align-top">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={row.value}
                                onChange={(e) => {
                                  const next = [...model.metaRows];
                                  next[idx] = { ...row, value: e.target.value };
                                  updateDoc({ metaRows: next });
                                }}
                                className="flex-1 px-2 py-1 rounded border border-slate-300 bg-white text-xs text-slate-900"
                              />
                              <button
                                type="button"
                                aria-label="Remove info row"
                                onClick={() =>
                                  updateDoc({ metaRows: model.metaRows.filter((_, i) => i !== idx) })
                                }
                                className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="w-1/3 p-2 font-semibold bg-slate-50 border-r border-slate-300">{row.label}</td>
                          <td className="p-2">{row.value}</td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* Body Paragraphs */}
        <div className="space-y-2.5 text-xs leading-relaxed">
          {editMode && (
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600 pt-1">
              <span>Document Paragraphs &amp; Points</span>
              <button
                type="button"
                onClick={() => updateDoc({ bodyParagraphs: [...model.bodyParagraphs, ''] })}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Add Paragraph / Point
              </button>
            </div>
          )}

          {editMode ? (
            <div className="space-y-2">
              {model.bodyParagraphs.map((p, idx) => (
                <div key={idx} className="flex items-start gap-1.5">
                  <div className="flex-1 min-w-0">
                    <MarathiTextArea
                      compact
                      rows={Math.max(2, Math.min(6, p.split('\n').length + 1))}
                      value={p}
                      ariaLabel={`Paragraph ${idx + 1}`}
                      placeholder="Type paragraph or point (English or मराठी)..."
                      onChange={(nextVal) => {
                        const next = [...model.bodyParagraphs];
                        next[idx] = nextVal;
                        updateDoc({ bodyParagraphs: next });
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-lime-600"
                    />
                  </div>
                  <div className="flex flex-col gap-0.5 shrink-0">
                    {idx > 0 && (
                      <button
                        type="button"
                        aria-label="Move paragraph up"
                        onClick={() => {
                          const next = [...model.bodyParagraphs];
                          [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                          updateDoc({ bodyParagraphs: next });
                        }}
                        className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                    )}
                    {idx < model.bodyParagraphs.length - 1 && (
                      <button
                        type="button"
                        aria-label="Move paragraph down"
                        onClick={() => {
                          const next = [...model.bodyParagraphs];
                          [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                          updateDoc({ bodyParagraphs: next });
                        }}
                        className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label="Remove paragraph"
                      onClick={() =>
                        updateDoc({ bodyParagraphs: model.bodyParagraphs.filter((_, i) => i !== idx) })
                      }
                      className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-3 whitespace-pre-wrap">
              {model.bodyParagraphs.map((p, idx) => (
                <p key={idx}>{p}</p>
              ))}
            </div>
          )}
        </div>

        {/* Tables Section */}
        {(tables.length > 0 || editMode) && (
          <div className="space-y-4">
            {tables.map((tbl, tIdx) => (
              <div key={tIdx} className="space-y-1.5 overflow-x-auto">
                {editMode ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                    <input
                      type="text"
                      value={tbl.caption || ''}
                      placeholder="Table Title / Caption (optional)"
                      onChange={(e) =>
                        updateTable(tIdx, (prev) => ({ ...prev, caption: e.target.value }))
                      }
                      className="flex-1 min-w-[200px] px-2.5 py-1 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold text-slate-900"
                    />
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          updateTable(tIdx, (prev) => ({
                            ...prev,
                            headers: [...prev.headers, `Column ${prev.headers.length + 1}`],
                            rows: prev.rows.map((r) => [...r, '']),
                          }))
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" /> Col
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateTable(tIdx, (prev) => ({
                            ...prev,
                            rows: [...prev.rows, prev.headers.map((_, i) => (i === 0 ? String(prev.rows.length + 1) : ''))],
                          }))
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-lime-100 hover:bg-lime-200 text-lime-900 border border-lime-400 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" /> Add Row
                      </button>
                      <button
                        type="button"
                        aria-label="Remove entire table"
                        onClick={() => updateDoc({ tables: tables.filter((_, i) => i !== tIdx) })}
                        className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                        title="Remove entire table"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ) : (
                  tbl.caption && <div className="text-xs font-bold text-slate-800">{tbl.caption}</div>
                )}

                <table className="w-full border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-slate-800 text-white">
                      {tbl.headers.map((hdr, hIdx) => (
                        <th key={hIdx} className="p-1.5 text-left font-bold border border-slate-700">
                          {editMode ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                value={hdr}
                                onChange={(e) =>
                                  updateTable(tIdx, (prev) => {
                                    const headers = [...prev.headers];
                                    headers[hIdx] = e.target.value;
                                    return { ...prev, headers };
                                  })
                                }
                                className="w-full min-w-[70px] px-1.5 py-0.5 rounded bg-slate-700 text-white text-[11px] font-bold border border-slate-600"
                              />
                              {tbl.headers.length > 1 && (
                                <button
                                  type="button"
                                  aria-label="Remove column"
                                  onClick={() =>
                                    updateTable(tIdx, (prev) => ({
                                      ...prev,
                                      headers: prev.headers.filter((_, i) => i !== hIdx),
                                      rows: prev.rows.map((r) => r.filter((_, i) => i !== hIdx)),
                                    }))
                                  }
                                  className="text-slate-300 hover:text-rose-300 cursor-pointer"
                                  title="Delete column"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          ) : (
                            hdr
                          )}
                        </th>
                      ))}
                      {editMode && <th className="p-1.5 border border-slate-700 w-8 text-center">Del</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {tbl.rows.map((row, rIdx) => (
                      <tr key={rIdx} className="even:bg-slate-50 border border-slate-300">
                        {tbl.headers.map((_, cIdx) => (
                          <td key={cIdx} className="p-1.5 border border-slate-300 align-top">
                            {editMode ? (
                              <textarea
                                rows={Math.max(1, Math.min(4, (row[cIdx] || '').split('\n').length))}
                                value={row[cIdx] || ''}
                                onChange={(e) =>
                                  updateTable(tIdx, (prev) => {
                                    const rows = prev.rows.map((r, ri) => {
                                      if (ri !== rIdx) return r;
                                      const copy = [...r];
                                      copy[cIdx] = e.target.value;
                                      return copy;
                                    });
                                    return { ...prev, rows };
                                  })
                                }
                                className="w-full min-w-[60px] px-1.5 py-0.5 rounded border border-slate-300 bg-white text-[11px] text-slate-900"
                              />
                            ) : (
                              row[cIdx] || '\u00A0'
                            )}
                          </td>
                        ))}
                        {editMode && (
                          <td className="p-1 border border-slate-300 text-center align-middle">
                            <button
                              type="button"
                              aria-label="Delete table row"
                              onClick={() =>
                                updateTable(tIdx, (prev) => ({
                                  ...prev,
                                  rows: prev.rows.filter((_, ri) => ri !== rIdx),
                                }))
                              }
                              className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}

            {editMode && (
              <button
                type="button"
                onClick={() =>
                  updateDoc({
                    tables: [
                      ...tables,
                      {
                        caption: 'Custom Point-Wise Table',
                        headers: ['Sr. No.', 'Item / Finding', 'Remarks / Action'],
                        rows: [['1', '', '']],
                      },
                    ],
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 cursor-pointer"
              >
                <Table2 className="w-3.5 h-3.5" />
                + Add New Table
              </button>
            )}
          </div>
        )}

        {/* Signatures Section */}
        <div className="space-y-2 pt-6">
          {editMode && (
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
              <span>Signatures</span>
              <button
                type="button"
                onClick={() => updateDoc({ signatures: [...model.signatures, 'Name & Signature\nDate:'] })}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Add Signature Block
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-2 text-xs font-semibold">
            {model.signatures.map((sig, idx) => (
              <div key={idx} className="pt-4 border-t border-slate-400">
                {editMode ? (
                  <div className="flex items-start gap-1.5">
                    <textarea
                      rows={3}
                      value={sig}
                      onChange={(e) => {
                        const next = [...model.signatures];
                        next[idx] = e.target.value;
                        updateDoc({ signatures: next });
                      }}
                      className="flex-1 px-2 py-1 rounded-lg border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-900"
                    />
                    <button
                      type="button"
                      aria-label={confirmSigIdx === String(idx) ? 'Confirm remove signature block' : 'Remove signature block'}
                      onClick={() => {
                        const key = String(idx);
                        if (confirmSigIdx !== key) {
                          armConfirmSig(key);
                          return;
                        }
                        resetConfirmSig();
                        updateDoc({ signatures: model.signatures.filter((_, i) => i !== idx) });
                      }}
                      className={`p-1 rounded transition-colors cursor-pointer ${
                        confirmSigIdx === String(idx)
                          ? 'bg-rose-600 text-white px-2 text-[10px] font-semibold'
                          : 'text-slate-400 hover:text-rose-600'
                      }`}
                    >
                      {confirmSigIdx === String(idx) ? 'Remove?' : <Trash2 className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                ) : (
                  <div className="whitespace-pre-line">{sig}</div>
                )}
              </div>
            ))}
          </div>
        </div>
      </article>
    </div>
  );
}

export default React.memo(DocumentCanvas);
