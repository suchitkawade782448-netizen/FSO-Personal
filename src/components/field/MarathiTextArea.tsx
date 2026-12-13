'use client';

import React, { useLayoutEffect, useRef, useState } from 'react';
import { Languages, Sparkles } from 'lucide-react';
import {
  COMMON_MARATHI_FSO_SNIPPETS,
  convertRomanTextToMarathi,
  convertWordBeforeCursor,
  getActiveWordAtCursor,
  getMarathiWordSuggestions,
} from '@/lib/marathiTools';

interface MarathiTextAreaProps {
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  placeholder?: string;
  className?: string;
  showSnippets?: boolean;
  defaultMarathiMode?: boolean;
  compact?: boolean;
  ariaLabel?: string;
}

export default function MarathiTextArea({
  value,
  onChange,
  rows = 3,
  placeholder,
  className = '',
  showSnippets = false,
  defaultMarathiMode = false,
  compact = false,
  ariaLabel,
}: MarathiTextAreaProps) {
  const [marathiMode, setMarathiMode] = useState(defaultMarathiMode);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [activeRange, setActiveRange] = useState<{ start: number; end: number }>({ start: 0, end: 0 });
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pendingCursorRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (pendingCursorRef.current !== null && textareaRef.current) {
      const pos = pendingCursorRef.current;
      pendingCursorRef.current = null;
      textareaRef.current.setSelectionRange(pos, pos);
    }
  }, [value]);

  function refreshSuggestions(nextVal: string, cursorPos: number) {
    if (!marathiMode) {
      setSuggestions([]);
      return;
    }
    const active = getActiveWordAtCursor(nextVal, cursorPos);
    setActiveRange({ start: active.start, end: active.end });
    setSuggestions(active.token ? getMarathiWordSuggestions(active.token) : []);
  }

  function handleChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    const rawVal = e.target.value;
    const cursorPos = e.target.selectionStart ?? rawVal.length;

    if (
      marathiMode &&
      rawVal.length > value.length &&
      cursorPos >= 2 &&
      (rawVal[cursorPos - 1] === ' ' || rawVal[cursorPos - 1] === '\n')
    ) {
      const conv = convertWordBeforeCursor(rawVal, cursorPos - 1);
      if (conv.nextText !== rawVal) {
        pendingCursorRef.current = conv.nextCursor + 1;
        onChange(conv.nextText);
        setSuggestions([]);
        return;
      }
    }

    onChange(rawVal);
    refreshSuggestions(rawVal, cursorPos);
  }

  function applySuggestion(choice: string) {
    const before = value.slice(0, activeRange.start);
    const after = value.slice(activeRange.end);
    const nextVal = `${before}${choice} ${after.replace(/^\s+/, '')}`;
    const nextCursor = before.length + choice.length + 1;
    pendingCursorRef.current = nextCursor;
    onChange(nextVal);
    setSuggestions([]);
    textareaRef.current?.focus();
  }

  function handleConvertExistingText() {
    if (!value.trim()) return;
    onChange(convertRomanTextToMarathi(value));
    setSuggestions([]);
  }

  function appendSnippet(snippetText: string) {
    const next = value.trim() ? `${value.trim()}\n• ${snippetText}` : `• ${snippetText}`;
    onChange(next);
  }

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              const next = !marathiMode;
              setMarathiMode(next);
              if (!next) setSuggestions([]);
            }}
            title="Toggle Roman-to-Marathi phonetic typing (e.g. tapasani -> तपासणी on Space)"
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border transition-colors cursor-pointer ${
              marathiMode
                ? 'bg-brand text-brand-fg border-brand shadow-xs'
                : 'bg-surface-muted text-ink-secondary border-line-subtle hover:border-brand hover:text-ink'
            }`}
          >
            <Languages className="w-3 h-3" />
            {marathiMode ? 'अ मराठी Typing: ON (Space to convert)' : 'अ मराठी Typing'}
          </button>

          {value.trim() && /[a-zA-Z]{2,}/.test(value) && (
            <button
              type="button"
              onClick={handleConvertExistingText}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-surface-muted text-brand-ink border border-brand-border hover:bg-brand-soft cursor-pointer"
              title="Convert typed English-Marathi words in this box to Devanagari script"
            >
              <Sparkles className="w-2.5 h-2.5" />
              Convert to मराठी
            </button>
          )}
        </div>

        {showSnippets && (
          <button
            type="button"
            onClick={() => setSnippetsOpen((v) => !v)}
            className="text-[10px] font-semibold text-brand-ink hover:underline cursor-pointer"
          >
            {snippetsOpen ? 'Hide मराठी Phrases' : '+ मराठी Quick Lines'}
          </button>
        )}
      </div>

      {marathiMode && suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 px-2 py-1 rounded-lg bg-brand-soft/80 border border-brand-border text-[11px]">
          <span className="text-[10px] font-semibold text-ink-muted mr-1">Pick:</span>
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => applySuggestion(s)}
              className="px-2 py-0.5 rounded-md bg-surface border border-brand-border font-semibold text-ink hover:bg-brand hover:text-brand-fg cursor-pointer"
            >
              {s}
            </button>
          ))}
        </div>
      )}

      {showSnippets && snippetsOpen && (
        <div className="flex flex-wrap gap-1 p-2 rounded-xl bg-surface-muted/80 border border-line-subtle">
          {COMMON_MARATHI_FSO_SNIPPETS.map((sn) => (
            <button
              key={sn.label}
              type="button"
              onClick={() => appendSnippet(sn.text)}
              className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-surface border border-line text-ink hover:border-brand cursor-pointer"
            >
              + {sn.label}
            </button>
          ))}
        </div>
      )}

      <textarea
        ref={textareaRef}
        rows={rows}
        value={value}
        aria-label={ariaLabel}
        onChange={handleChange}
        onClick={(e) => refreshSuggestions(value, e.currentTarget.selectionStart ?? value.length)}
        placeholder={
          marathiMode && !compact
            ? 'Type in English (e.g. "tapasani madhye truti aadhulun aali") + press Space -> तपासणी...'
            : placeholder
        }
        className={className}
      />
    </div>
  );
}
