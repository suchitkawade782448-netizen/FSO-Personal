'use client';

import React, { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Mic,
  MicOff,
  Play,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import {
  executeAgentAction,
  runAgenticCommand,
  type AgentToolAction,
} from '@/lib/aiAgent';
import { db, daysDiffFromToday, uid } from '@/lib/db';

interface WidgetTurn {
  id: string;
  role: 'user' | 'agent';
  text: string;
  steps?: string[];
  actions?: AgentToolAction[];
  actionResult?: string;
}

interface SpeechRec {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

const QUICK_PROMPTS = [
  'Who needs visit today?',
  'Back up to Google Drive',
  'Download Monthly Excel',
  'Sample weights guide',
];

export default function BottomAgentWidget() {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [messages, setMessages] = useState<WidgetTurn[]>([
    {
      id: 'init_agent_bot',
      role: 'agent',
      text: 'Hello Officer! Tap any quick question below or type a shop name to check visits, PDFs, or start a Google Drive backup.',
      steps: ['Ready offline — understands your shops & PDFs'],
      actions: [],
    },
  ]);

  const endRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<SpeechRec | null>(null);

  const urgentCount = useLiveQuery(async () => {
    const ins = await db.inspections.toArray();
    return ins.filter(
      (i) =>
        i.outcome === 'notice_sec32' &&
        !i.reinspectionCompletedDate &&
        (Boolean(i.answersReceivedDate) || (daysDiffFromToday(i.noticeDueDate) ?? 1) <= 0)
    ).length;
  }, [], 0);

  useEffect(() => {
    if (open) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, open]);

  async function handleAsk(customText?: string) {
    const query = (customText ?? input).trim();
    if (!query || busy) return;
    if (!customText) setInput('');
    setBusy(true);

    const userTurn: WidgetTurn = { id: uid('botu'), role: 'user', text: query };
    setMessages((prev) => [...prev, userTurn]);

    try {
      const res = await runAgenticCommand(query, pathname);
      const agentTurn: WidgetTurn = {
        id: uid('bota'),
        role: 'agent',
        text: res.summary,
        steps: res.stepsExecuted,
        actions: res.actions,
      };
      setMessages((prev) => [...prev, agentTurn]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: uid('bota_err'),
          role: 'agent',
          text: err instanceof Error ? err.message : 'Unable to process agent request.',
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  async function handleRunAction(turnId: string, act: AgentToolAction) {
    try {
      const res = await executeAgentAction(act);
      setMessages((prev) =>
        prev.map((m) => (m.id === turnId ? { ...m, actionResult: res.message } : m))
      );
      if (res.navigateTo) {
        setOpen(false);
        router.push(res.navigateTo);
      }
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === turnId
            ? { ...m, actionResult: err instanceof Error ? err.message : 'Action failed.' }
            : m
        )
      );
    }
  }

  function toggleVoice() {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => SpeechRec;
      webkitSpeechRecognition?: new () => SpeechRec;
    };
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) {
      setMessages((prev) => [
        ...prev,
        { id: uid('botv'), role: 'agent', text: 'Voice input requires Chrome/Edge on Android or Desktop.' },
      ]);
      return;
    }
    const rec = new SR();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.continuous = false;
    rec.onresult = (ev) => {
      const said = ev.results?.[0]?.[0]?.transcript || '';
      if (said.trim()) {
        setInput(said.trim());
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  }

  if (!open) {
    return (
      <div className="no-print fixed z-40 right-3 sm:right-5 bottom-[calc(4.65rem+env(safe-area-inset-bottom))] md:bottom-4">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open FSO Agentic AI Chatbot"
          className="group inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-gradient-to-r from-action-dark to-slate-800 text-action-dark-fg border border-brand-border/80 shadow-xl shadow-brand/20 ring-1 ring-brand/20 hover:-translate-y-0.5 hover:shadow-2xl transition-all duration-200 cursor-pointer"
        >
          <span className="relative inline-flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-brand to-brand-accent text-brand-fg shadow-xs">
            <Bot className="w-3.5 h-3.5" />
            {urgentCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 h-4 min-w-[16px] px-1 rounded-full bg-amber-400 text-slate-950 text-[9px] font-bold flex items-center justify-center shadow-xs">
                {urgentCount}
              </span>
            )}
          </span>
          <span className="text-xs font-semibold">FSO Helper</span>
          <ChevronUp className="w-3.5 h-3.5 text-brand-ink group-hover:-translate-y-0.5 transition-transform" />
        </button>
      </div>
    );
  }

  return (
    <section
      aria-label="FSO Smart Helper Drawer"
      className="fso-tab-enter no-print fixed z-50 right-2 sm:right-5 bottom-[calc(4.65rem+env(safe-area-inset-bottom))] md:bottom-4 w-[calc(100vw-1rem)] sm:w-[400px] h-[min(70dvh,500px)] flex flex-col bg-surface rounded-2xl border border-line shadow-2xl overflow-hidden"
    >
      {/* Header */}
      <div className="shrink-0 bg-sidebar text-sidebar-ink px-3.5 py-2.5 flex items-center justify-between gap-2 border-b border-line-sidebar">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-brand text-brand-fg shrink-0">
            <Sparkles className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <div className="text-xs font-bold truncate">FSO Smart Helper</div>
            <div className="text-[10px] text-sidebar-muted truncate">
              Tap a question or ask anything about shops &amp; PDFs
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              router.push('/agent');
            }}
            title="Open Full AI Workspace"
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold bg-sidebar-hover text-sidebar-ink hover:opacity-90 cursor-pointer"
          >
            Full View
            <ExternalLink className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Minimize AI Chatbot"
            className="p-1 rounded-lg text-sidebar-muted hover:text-sidebar-ink hover:bg-sidebar-hover cursor-pointer"
          >
            <ChevronDown className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close AI Chatbot"
            className="p-1 rounded-lg text-sidebar-muted hover:text-sidebar-ink hover:bg-sidebar-hover cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Quick Action Chips */}
      <div className="shrink-0 px-3 py-2 bg-surface-muted border-b border-line-subtle flex items-center gap-1.5 overflow-x-auto pane-scroll">
        {QUICK_PROMPTS.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => handleAsk(q)}
            className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-surface border border-line-subtle text-ink-secondary hover:border-brand hover:text-ink whitespace-nowrap cursor-pointer shrink-0"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Chat Stream */}
      <div className="flex-1 min-h-0 overflow-y-auto pane-scroll p-3 space-y-2.5 bg-canvas/50">
        {messages.map((m) => (
          <div
            key={m.id}
            className={`rounded-xl p-2.5 text-xs space-y-2 ${
              m.role === 'user'
                ? 'bg-brand text-brand-fg ml-8'
                : 'bg-surface border border-line-subtle text-ink mr-4'
            }`}
          >
            {m.steps && m.steps.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {m.steps.map((st) => (
                  <span
                    key={st}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-surface-muted text-ink-muted"
                  >
                    <CheckCircle2 className="w-2.5 h-2.5 text-success-solid shrink-0" />
                    {st}
                  </span>
                ))}
              </div>
            )}

            <div className="whitespace-pre-wrap leading-relaxed">{m.text}</div>

            {m.actions && m.actions.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1 border-t border-line-subtle">
                {m.actions.map((act) => {
                  const isExec = act.kind !== 'navigate';
                  return (
                    <button
                      key={act.id}
                      type="button"
                      onClick={() => handleRunAction(m.id, act)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                        isExec
                          ? 'bg-brand text-brand-fg hover:bg-brand-hover'
                          : 'bg-brand-soft text-brand-ink border border-brand-border hover:opacity-85'
                      }`}
                    >
                      {isExec && <Play className="w-2.5 h-2.5" />}
                      {act.label}
                    </button>
                  );
                })}
              </div>
            )}

            {m.actionResult && (
              <div className="p-2 rounded-lg bg-success-bg border border-success-border text-[11px] text-success-ink font-medium">
                {m.actionResult}
              </div>
            )}
          </div>
        ))}
        <div ref={endRef} />
      </div>

      {/* Input Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleAsk();
        }}
        className="shrink-0 p-2.5 bg-surface border-t border-line-subtle flex items-center gap-1.5"
      >
        <button
          type="button"
          onClick={toggleVoice}
          title={listening ? 'Stop Mic' : 'Voice Command'}
          className={`p-2 rounded-xl border cursor-pointer shrink-0 ${
            listening
              ? 'bg-danger-solid text-white border-danger-solid'
              : 'bg-surface-muted text-ink border-line hover:opacity-85'
          }`}
        >
          {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
        </button>

        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask or command (e.g. 'Brief me' or 'Drive')..."
          className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-line bg-surface-muted text-xs text-ink focus:bg-surface focus:outline-none focus:border-brand"
        />

        <button
          type="submit"
          disabled={!input.trim() || busy}
          aria-label="Send message to AI Agent"
          className="p-2 rounded-xl bg-brand text-brand-fg hover:bg-brand-hover disabled:opacity-45 cursor-pointer shrink-0"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </section>
  );
}
