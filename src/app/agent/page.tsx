'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Bot,
  FileText,
  Mic,
  MicOff,
  Send,
  ShieldCheck,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import MarathiTextArea from '@/components/field/MarathiTextArea';
import ModalPortal from '@/components/ui/ModalPortal';
import ThemeSelect from '@/components/ui/ThemeSelect';
import { useFsoData } from '@/context/FsoDataContext';
import { useWorkspaceSection, type AgentChatTurn } from '@/context/WorkspaceContext';
import { uid } from '@/lib/db';
import {
  buildOfflineFormattedDraft,
  runLocalAgentQuery,
} from '@/lib/aiAgent';
import type { DocTemplateType } from '@/lib/docxEngine';
import { maskSensitiveText, unmaskSensitiveText, type MaskedResult } from '@/lib/piiMasker';

type ChatTurn = AgentChatTurn;

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const SUGGESTIONS = [
  'Which shops replied — need visit?',
  'Which notices are overdue?',
  'Total money spent on samples',
  'Minimum sample quantity for paneer',
  'Open Court / AO cases',
];

export default function AgentPage() {
  const router = useRouter();
  const { draft: agentDraft, update: updateAgentDraft } = useWorkspaceSection('agent');
  const { shops } = useFsoData();

  const {
    chatInput,
    messages,
    draftShopId,
    draftDocType,
    draftLang,
    roughNotes,
    voiceLang,
    finalDraft,
  } = agentDraft;

  const setChatInput = useCallback((val: string) => updateAgentDraft({ chatInput: val }), [updateAgentDraft]);
  const setMessages = useCallback(
    (updater: ChatTurn[] | ((prev: ChatTurn[]) => ChatTurn[])) =>
      updateAgentDraft((prev) => ({
        ...prev,
        messages: typeof updater === 'function' ? updater(prev.messages) : updater,
      })),
    [updateAgentDraft]
  );
  const setDraftShopId = useCallback((val: string) => updateAgentDraft({ draftShopId: val }), [updateAgentDraft]);
  const setDraftDocType = useCallback(
    (val: DocTemplateType) => updateAgentDraft({ draftDocType: val }),
    [updateAgentDraft]
  );
  const setDraftLang = useCallback(
    (val: 'en' | 'mr' | 'bilingual') => updateAgentDraft({ draftLang: val }),
    [updateAgentDraft]
  );
  const setRoughNotes = useCallback(
    (updater: string | ((prev: string) => string)) =>
      updateAgentDraft((prev) => ({
        ...prev,
        roughNotes: typeof updater === 'function' ? updater(prev.roughNotes) : updater,
      })),
    [updateAgentDraft]
  );
  const setVoiceLang = useCallback(
    (val: 'mr-IN' | 'en-IN') => updateAgentDraft({ voiceLang: val }),
    [updateAgentDraft]
  );
  const setFinalDraft = useCallback((val: string) => updateAgentDraft({ finalDraft: val }), [updateAgentDraft]);

  const shopSelectOptions = useMemo(
    () =>
      shops.length === 0
        ? [{ value: '', label: 'No shops saved yet' }]
        : shops.map((s) => ({
            value: s.id,
            label: s.shopName,
            description: s.fssaiNo ? `FSSAI: ${s.fssaiNo}` : s.wardArea || undefined,
          })),
    [shops]
  );

  const [mobilePane, setMobilePane] = useState<'chat' | 'draft'>('chat');
  const [listening, setListening] = useState(false);
  const [maskedPreview, setMaskedPreview] = useState<MaskedResult | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiNotice, setAiNotice] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore if already stopped
      }
      recognitionRef.current = null;
    };
  }, []);

  async function handleAskVault(textToAsk?: string) {
    const query = (textToAsk ?? chatInput).trim();
    if (!query) return;
    if (!textToAsk) setChatInput('');

    const userMsg: ChatTurn = { id: uid('u'), role: 'user', text: query };
    const result = await runLocalAgentQuery(query);
    const botMsg: ChatTurn = {
      id: uid('a'),
      role: 'agent',
      text: result.text,
      links: result.links,
    };
    setMessages((prev) => [...prev, userMsg, botMsg]);
  }

  function toggleVoiceDictation() {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      setAiNotice('Voice dictation is not supported on this browser (try Chrome on Android/Desktop). You can still type notes.');
      return;
    }

    setAiNotice(null);
    const rec = new SpeechRec();
    rec.lang = voiceLang;
    rec.interimResults = false;
    rec.continuous = false;
    rec.onresult = (ev) => {
      const parts: string[] = [];
      for (let i = 0; i < ev.results.length; i++) {
        parts.push(ev.results[i][0]?.transcript || '');
      }
      const spoken = parts.join(' ').trim();
      if (spoken) {
        setRoughNotes((prev) => (prev.trim() ? `${prev.trim()} ${spoken}` : spoken));
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
      setAiNotice('Could not start microphone dictation. Check browser mic permissions and try again.');
    }
  }

  function handleOpenMaskPreview() {
    if (!roughNotes.trim()) return;
    setAiNotice(null);
    const res = maskSensitiveText(roughNotes, shops);
    setMaskedPreview(res);
  }

  function handleDraftOffline() {
    if (!roughNotes.trim()) return;
    const formatted = buildOfflineFormattedDraft(roughNotes, draftDocType);
    setFinalDraft(formatted);
    setMaskedPreview(null);
    setAiNotice('Draft generated 100% offline on your mobile.');
  }

  async function handleSendMaskedToCloudAi() {
    if (!maskedPreview) return;
    setAiBusy(true);
    setAiNotice(null);
    try {
      const resp = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          maskedPrompt: maskedPreview.maskedText,
          docType: draftDocType,
          language: draftLang,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.draft) {
        const offline = buildOfflineFormattedDraft(roughNotes, draftDocType);
        setFinalDraft(offline);
        setAiNotice(
          data?.error === 'NO_API_KEY'
            ? 'No Gemini/Groq API key set on server yet — generated formatted draft offline instead!'
            : `Online AI unavailable (${data?.error || 'Offline'}) — generated draft offline instead.`
        );
      } else {
        const restored = unmaskSensitiveText(data.draft, maskedPreview.replacements);
        setFinalDraft(restored);
        setAiNotice(`Drafted via ${data.provider || 'AI'} and restored local shop details cleanly.`);
      }
      setMaskedPreview(null);
    } catch {
      const offline = buildOfflineFormattedDraft(roughNotes, draftDocType);
      setFinalDraft(offline);
      setMaskedPreview(null);
      setAiNotice('Device appears offline — generated formatted draft locally.');
    } finally {
      setAiBusy(false);
    }
  }

  function handleOpenInStudio() {
    if (!finalDraft.trim()) return;
    const targetShopId = draftShopId || shops[0]?.id || '';
    try {
      sessionStorage.setItem(
        'fso_agent_draft',
        JSON.stringify({
          shopId: targetShopId,
          docType: draftDocType,
          defectsText: finalDraft,
        })
      );
    } catch {
      // ignore storage quota errors
    }
    router.push('/documents?fromAgent=1');
  }

  return (
    <div className="space-y-3 lg:space-y-0 lg:h-full lg:grid lg:grid-cols-2 lg:gap-4 lg:min-h-0">
      {/* Sticky Mobile Switcher: Ask Helper | Voice Drafter */}
      <div className="lg:hidden sticky top-[49px] md:top-0 z-20 -mx-1 px-1 py-1.5 bg-canvas">
        <div
          className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-surface border border-line-subtle shadow-xs"
          role="tablist"
          aria-label="Smart Assistant Views"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobilePane === 'chat'}
            onClick={() => setMobilePane('chat')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              mobilePane === 'chat'
                ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            Ask Helper
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobilePane === 'draft'}
            onClick={() => setMobilePane('draft')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              mobilePane === 'draft'
                ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg shadow-xs'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            Voice Drafter
          </button>
        </div>
      </div>

      <section
        className={`${mobilePane === 'chat' ? 'block' : 'hidden'} min-w-0 lg:h-full lg:flex lg:flex-col lg:min-h-0 fso-card rounded-2xl p-3.5 sm:p-4 space-y-2.5 sm:space-y-3`}
      >
        <div className="shrink-0 flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="p-2 rounded-xl bg-brand-soft text-brand ring-1 ring-brand-border shrink-0">
              <Bot className="w-4 h-4 sm:w-5 sm:h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-ink truncate">
                <span className="sm:hidden">Smart Assistant</span>
                <span className="hidden sm:inline">Smart Assistant — Ask Shops &amp; PDFs</span>
              </h1>
              <p className="text-[11px] sm:text-xs text-ink-muted line-clamp-1">
                Tap a question or type a shop name — searches offline safely.
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-full text-[10px] sm:text-[11px] font-semibold bg-success-bg text-success-ink border border-success-border shrink-0">
            <ShieldCheck className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
            <span className="xl:hidden">Offline</span>
            <span className="hidden xl:inline">Zero Data Leaves Phone</span>
          </span>
        </div>

        <div className="shrink-0 flex overflow-x-auto no-scrollbar sm:flex-wrap gap-1.5 pb-0.5">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => handleAskVault(s)}
              className="fso-row-card whitespace-nowrap shrink-0 sm:whitespace-normal px-2.5 py-1 rounded-full text-[11px] font-semibold bg-surface-muted text-ink-secondary border border-line-subtle hover:border-brand hover:text-brand-ink cursor-pointer"
            >
              {s}
            </button>
          ))}
        </div>

        <div className="lg:flex-1 space-y-2 min-h-[250px] max-h-[52dvh] lg:min-h-0 lg:max-h-none overflow-y-auto pane-scroll p-3 rounded-xl bg-surface-muted/85 border border-line-subtle fso-stagger">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`p-2.5 rounded-xl text-xs whitespace-pre-wrap transition-all ${
                m.role === 'user'
                  ? 'bg-gradient-to-r from-brand to-brand-accent text-brand-fg ml-8 shadow-xs'
                  : 'bg-surface border border-line-subtle text-ink mr-6 shadow-xs'
              }`}
            >
              <div>{m.text}</div>
              {m.links && m.links.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-2 pt-2 border-t border-line-subtle">
                  {m.links.map((lk) => (
                    <Link
                      key={lk.href + lk.label}
                      href={lk.href}
                      className="fso-row-card px-2.5 py-1 rounded-lg bg-brand-soft text-brand-ink border border-brand-border font-semibold hover:opacity-90"
                    >
                      {lk.label} &rarr;
                    </Link>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleAskVault();
          }}
          className="shrink-0 flex gap-2"
        >
          <input
            type="text"
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            placeholder="Ask e.g. 'Show shops with Notice Answers' or type a shop/food name..."
            className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-line bg-surface-muted text-xs text-ink focus:bg-surface focus:outline-none focus:border-brand"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-action-dark text-action-dark-fg hover:bg-action-dark-hover hover:-translate-y-0.5 transition-all cursor-pointer shadow-xs shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            Ask
          </button>
        </form>
      </section>

      <section
        className={`${mobilePane === 'draft' ? 'block' : 'hidden'} min-w-0 lg:block lg:h-full lg:overflow-y-auto pane-scroll fso-card rounded-2xl p-3.5 sm:p-4 space-y-3 relative`}
      >
        <div className="flex items-start gap-2.5">
          <div className="p-2 rounded-xl bg-amber-500/10 text-amber-600 ring-1 ring-amber-500/20 shrink-0">
            <Sparkles className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-ink">
              <span className="sm:hidden">Voice &rarr; Formal Notice / Panchnama</span>
              <span className="hidden sm:inline">Rough Notes / Voice &rarr; Formal Notice or Panchnama</span>
            </h2>
            <p className="text-[11px] sm:text-xs text-ink-muted">
              Speak in Marathi/English or type rough bullet notes. Sensitive details stay masked before any AI call.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          <div className="space-y-1 sm:col-span-2">
            <span className="font-semibold text-ink-secondary block">Shop (Optional)</span>
            <ThemeSelect
              size="md"
              ariaLabel="Shop (Optional)"
              menuTitle="Select Shop (Optional)"
              searchable
              searchPlaceholder="Search shop name..."
              value={draftShopId || shops[0]?.id || ''}
              onChange={(val) => setDraftShopId(val)}
              options={shopSelectOptions}
            />
          </div>
          <div className="space-y-1">
            <span className="font-semibold text-ink-secondary block">Target Document</span>
            <ThemeSelect
              size="md"
              ariaLabel="Target Document"
              menuTitle="Target Document Type"
              value={draftDocType}
              onChange={(val) => setDraftDocType(val as DocTemplateType)}
              options={[
                { value: 'panchnama', label: 'Marathi / Bilingual Panchnama' },
                { value: 'non_compliance', label: 'Non-Compliance Report' },
                { value: 'sec32_draft', label: 'Sec 32 Improvement Notice Draft' },
                { value: 'seizure_memo', label: 'Seizure / Destruction Memo' },
              ]}
            />
          </div>
          <div className="space-y-1">
            <span className="font-semibold text-ink-secondary block">Draft Language</span>
            <ThemeSelect
              size="md"
              ariaLabel="Draft Language"
              menuTitle="Draft Language"
              value={draftLang}
              onChange={(val) => setDraftLang(val as typeof draftLang)}
              options={[
                { value: 'bilingual', label: 'English + Marathi' },
                { value: 'mr', label: 'Marathi (मराठी)' },
                { value: 'en', label: 'English' },
              ]}
            />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-ink-secondary">Rough Field Notes</span>
            <div className="flex items-center gap-1.5">
              <ThemeSelect
                size="xs"
                align="right"
                ariaLabel="Voice dictation language"
                menuTitle="Voice Input Language"
                value={voiceLang}
                onChange={(val) => setVoiceLang(val as 'mr-IN' | 'en-IN')}
                className="min-w-[120px]"
                options={[
                  { value: 'mr-IN', label: 'Voice: मराठी' },
                  { value: 'en-IN', label: 'Voice: English' },
                ]}
              />
              <button
                type="button"
                onClick={toggleVoiceDictation}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                  listening ? 'bg-danger-solid text-white' : 'bg-brand-soft text-brand-ink border border-brand-border'
                }`}
              >
                {listening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                {listening ? 'Stop Mic' : 'Speak Notes'}
              </button>
            </div>
          </div>

          <MarathiTextArea
            showSnippets
            rows={3}
            value={roughNotes}
            onChange={(val) => setRoughNotes(val)}
            ariaLabel="Rough Field Notes"
            placeholder="e.g., Found 15 kg expired paneer without label in dirty fridge, kitchen floor dirty, no license displayed..."
            className="w-full px-3 py-2 rounded-xl border border-line bg-surface-muted text-ink text-xs"
          />

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!roughNotes.trim()}
              onClick={handleOpenMaskPreview}
              className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-40 cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span className="sm:hidden truncate">Prepare AI Draft</span>
              <span className="hidden sm:inline">Prepare Draft (Masked Preview)</span>
            </button>
            <button
              type="button"
              disabled={!roughNotes.trim()}
              onClick={handleDraftOffline}
              className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-xl text-xs font-semibold bg-surface-muted text-ink border border-line hover:opacity-85 disabled:opacity-40 cursor-pointer"
            >
              <WifiOff className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden truncate">Format Offline</span>
              <span className="hidden sm:inline">Format Offline Directly</span>
            </button>
          </div>
        </div>

        {aiNotice && (
          <div className="p-2.5 rounded-xl bg-warning-bg border border-warning-border text-xs text-warning-ink">
            {aiNotice}
          </div>
        )}

        {finalDraft && (
          <div className="p-3.5 rounded-xl bg-surface-muted border border-line-subtle space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-ink">Generated Formal Wording (Editable)</span>
              <button
                type="button"
                onClick={handleOpenInStudio}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-success-solid text-brand-fg hover:opacity-90 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                Open in Document Studio &rarr;
              </button>
            </div>
            <textarea
              rows={5}
              value={finalDraft}
              onChange={(e) => setFinalDraft(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-line bg-surface text-ink text-xs"
            />
          </div>
        )}
      </section>

      {maskedPreview && (
        <ModalPortal onClose={() => setMaskedPreview(null)} zIndexClass="z-50" ariaLabel="Privacy Check Masked Prompt Preview">
          <div className="w-full sm:max-w-lg bg-surface rounded-t-2xl sm:rounded-2xl border border-line p-4 sm:p-5 space-y-3 max-h-[90dvh] overflow-y-auto pane-scroll overscroll-contain shadow-2xl">
            <div className="flex items-center justify-between border-b border-line-subtle pb-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-success-solid" />
                <h3 className="text-sm font-bold text-ink">Privacy Check — Masked Prompt Preview</h3>
              </div>
              <button type="button" onClick={() => setMaskedPreview(null)} className="p-1.5 rounded-lg text-ink-muted cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-ink-muted">
              Review the exact text below before sending to Gemini/Groq. All detected shop names, owner names, phones, and FSSAI numbers are replaced with tokens ({maskedPreview.replacements.length} masked) and restored only on your phone.
            </p>

            <pre className="p-3 rounded-xl bg-surface-muted border border-line-subtle text-xs text-ink whitespace-pre-wrap max-h-48 overflow-y-auto font-mono">
              {maskedPreview.maskedText}
            </pre>

            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={handleDraftOffline}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold border border-line text-ink-secondary hover:bg-surface-muted cursor-pointer"
              >
                Use Offline Formatter Instead
              </button>
              <button
                type="button"
                disabled={aiBusy}
                onClick={handleSendMaskedToCloudAi}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-50 cursor-pointer"
              >
                {aiBusy ? 'Drafting...' : 'Approve & Send Masked to AI'}
              </button>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
}
