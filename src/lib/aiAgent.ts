import { db, daysDiffFromToday, formatDisplayDate, todayISO } from './db';
import type { DocTemplateType } from './docPreviewModel';
import { markNoticeAnswersReceived } from './fileActions';
import { getDriveStateSnapshot, syncVaultToGoogleDrive } from './googleDriveSync';
import { normalizeSearchText } from './marathiTools';

export interface AgentActionLink {
  label: string;
  href: string;
}

export interface LocalAgentAnswer {
  text: string;
  links: AgentActionLink[];
}

export type AgentToolAction =
  | { id: string; label: string; kind: 'navigate'; href: string }
  | { id: string; label: string; kind: 'open_doc_studio'; shopId: string; docType: DocTemplateType; draftText: string }
  | { id: string; label: string; kind: 'mark_answers_received'; inspectionId: string; shopName: string }
  | { id: string; label: string; kind: 'mark_reinspected'; inspectionId: string; shopName: string; result: 'complied' | 'escalated_do' }
  | { id: string; label: string; kind: 'sync_google_drive' }
  | { id: string; label: string; kind: 'download_structured_zip' }
  | { id: string; label: string; kind: 'export_mis_excel'; monthPrefix: string };

export interface AgentPlanResult {
  summary: string;
  stepsExecuted: string[];
  actions: AgentToolAction[];
}

interface MinSampleEntry {
  food: string;
  quantity: string;
  notes: string;
}

export async function runLocalAgentQuery(query: string): Promise<LocalAgentAnswer> {
  const q = normalizeSearchText(query);
  if (!q) {
    return {
      text: 'Ask me about pending re-inspections, overdue notices, sample reimbursement, a specific shop name, or minimum sample quantities.',
      links: [],
    };
  }

  const [shops, inspections, samples, cases, files] = await Promise.all([
    db.shops.toArray(),
    db.inspections.toArray(),
    db.samples.toArray(),
    db.cases.toArray(),
    db.files.toArray(),
  ]);

  const shopMap = new Map(shops.map((s) => [s.id, s]));

  // 0. Daily Briefing & Marathi Priority Tasks / Drafts
  if (
    q.includes('आजचे') ||
    q.includes('आज') ||
    q.includes('तपासणी') ||
    q.includes('प्रलंबित') ||
    q.includes('बाकी') ||
    q.includes('today') ||
    q.includes('priority')
  ) {
    const waitingAnswers = inspections.filter(
      (ins) => ins.outcome === 'notice_sec32' && !ins.reinspectionCompletedDate && ins.answersReceivedDate
    );
    const overdueNotices = inspections.filter(
      (ins) =>
        ins.outcome === 'notice_sec32' &&
        !ins.reinspectionCompletedDate &&
        !ins.answersReceivedDate &&
        (daysDiffFromToday(ins.noticeDueDate) ?? 1) <= 0
    );
    const dispatchPending = samples.filter((s) => s.status === 'lifted');
    return {
      text: [
        `आजची प्रमुख कामे / Today's Priority Summary:`,
        `• FBO उत्तर प्राप्त — पुनर्तपासणी बाकी: ${waitingAnswers.length} दुकान(े)`,
        `• कलम ३२ नोटीस मुदत संपलेली (Overdue): ${overdueNotices.length} दुकान(े)`,
        `• नमुने प्रयोगशाळेत पाठवणे बाकी (Dispatch): ${dispatchPending.length}`,
      ].join('\n'),
      links: [
        { label: 'Today Dashboard उघडा', href: '/' },
        { label: 'Shop Folders पहा', href: '/fbos' },
      ],
    };
  }

  if (
    q.includes('पंचनामा') ||
    q.includes('मसुदा') ||
    q.includes('जप्ती') ||
    q.includes('draft') ||
    q.includes('panchnama')
  ) {
    const docType: DocTemplateType = q.includes('पंचनामा') || q.includes('panchnama')
      ? 'panchnama'
      : q.includes('जप्ती')
      ? 'seizure_memo'
      : 'sec32_draft';
    const draft = buildOfflineFormattedDraft(query, docType);
    return {
      text: `तयार मसुदा (${docType}):\n${draft}`,
      links: [{ label: 'Notices मध्ये उघडा (Print / Word)', href: '/documents' }],
    };
  }

  // 1. Re-inspection & Notice Answers query
  if (
    q.includes('answer') ||
    q.includes('re-inspect') ||
    q.includes('reinspect') ||
    q.includes('reply') ||
    q.includes('पूर्तता') ||
    q.includes('उत्तर') ||
    q.includes('पुनर्तपासणी')
  ) {
    const waitingReinspect = inspections.filter(
      (ins) => ins.outcome === 'notice_sec32' && !ins.reinspectionCompletedDate && ins.answersReceivedDate
    );
    if (waitingReinspect.length === 0) {
      return {
        text: 'No shops currently have pending Re-Inspections from uploaded FBO Answers.',
        links: [{ label: 'Open Shops & Files', href: '/fbos' }],
      };
    }
    const lines = waitingReinspect.map((ins, i) => {
      const sh = shopMap.get(ins.shopId);
      return `${i + 1}. ${sh?.shopName || 'Shop'} — Answers on ${formatDisplayDate(ins.answersReceivedDate)}, Re-Inspect by ${formatDisplayDate(ins.reinspectionDueDate)}`;
    });
    return {
      text: `Found ${waitingReinspect.length} shop(s) with Notice Answers awaiting Re-Inspection:\n${lines.join('\n')}`,
      links: waitingReinspect.slice(0, 4).map((ins) => ({
        label: `Open ${shopMap.get(ins.shopId)?.shopName || 'Shop'}`,
        href: `/fbos?shopId=${ins.shopId}`,
      })),
    };
  }

  // 2. Overdue or Notice Sent query
  if (
    q.includes('notice') ||
    q.includes('overdue') ||
    q.includes('sec 32') ||
    q.includes('32') ||
    q.includes('नोटीस') ||
    q.includes('सुधारणा') ||
    q.includes('बाकी')
  ) {
    const activeNotices = inspections.filter(
      (ins) => ins.outcome === 'notice_sec32' && !ins.reinspectionCompletedDate
    );
    if (activeNotices.length === 0) {
      return {
        text: 'There are no open Sec 32 Improvement Notices right now.',
        links: [{ label: 'Open Shop Cabinet', href: '/fbos' }],
      };
    }
    const lines = activeNotices.map((ins, i) => {
      const sh = shopMap.get(ins.shopId);
      const diff = daysDiffFromToday(ins.noticeDueDate);
      const statusNote = ins.answersReceivedDate
        ? `Answers received (${formatDisplayDate(ins.answersReceivedDate)})`
        : diff !== null && diff <= 0
        ? `OVERDUE by ${Math.abs(diff)}d`
        : `Due ${formatDisplayDate(ins.noticeDueDate)}`;
      return `${i + 1}. ${sh?.shopName || 'Shop'} — ${statusNote}`;
    });
    return {
      text: `Active Sec 32 Notices (${activeNotices.length}):\n${lines.join('\n')}`,
      links: [{ label: 'Go to Home Radar', href: '/' }],
    };
  }

  // 3. Samples, Cost Reimbursement, Dispatch, Sec 77
  if (
    q.includes('sample') ||
    q.includes('cost') ||
    q.includes('reimburse') ||
    q.includes('sec 77') ||
    q.includes('lab') ||
    q.includes('quantity') ||
    q.includes('qty') ||
    q.includes('नमुना') ||
    q.includes('नमुने') ||
    q.includes('प्रयोगशाळा')
  ) {
    if (q.includes('quantity') || q.includes('qty') || q.includes('weight') || q.includes('minimum') || q.includes('min')) {
      try {
        const res = await fetch('/data/fssReference.json');
        const data = await res.json();
        const items: MinSampleEntry[] = Array.isArray(data?.minSampleQuantities) ? data.minSampleQuantities : [];
        const matched = items.filter((item) =>
          q.split(/\s+/).some((tok) => tok.length >= 3 && item.food.toLowerCase().includes(tok))
        );
        const list = (matched.length > 0 ? matched : items).map(
          (m) => `• ${m.food}: ${m.quantity} (${m.notes})`
        );
        return {
          text: `Minimum Statutory Sample Quantities:\n${list.join('\n')}`,
          links: [{ label: 'Full Pocket Guide', href: '/reports' }],
        };
      } catch {
        // fall through
      }
    }

    const totalCost = samples.reduce((s, smp) => s + (smp.retailCostRs || 0), 0);
    const pendingDispatch = samples.filter((s) => s.status === 'lifted');
    const pendingLab = samples.filter((s) => s.status === 'dispatched');
    const failed = samples.filter((s) => s.status === 'substandard' || s.status === 'misbranded' || s.status === 'unsafe');

    return {
      text: [
        `Sampling Summary (${samples.length} total):`,
        `• Pending Dispatch (Next-Day): ${pendingDispatch.length}`,
        `• Waiting Food Analyst Report (14-Day): ${pendingLab.length}`,
        `• Failed Samples (Action / Sec 77): ${failed.length}`,
        `• Total Out-of-Pocket Sample Cost: ₹${totalCost}/-`,
      ].join('\n'),
      links: [{ label: 'Open Samples Tracker', href: '/samples' }],
    };
  }

  // 4. Cases / Hearings
  if (
    q.includes('case') ||
    q.includes('hearing') ||
    q.includes('court') ||
    q.includes('ao') ||
    q.includes('खटले') ||
    q.includes('सुनावणी') ||
    q.includes('कोर्ट')
  ) {
    const activeCases = cases.filter((c) => c.status !== 'closed');
    if (activeCases.length === 0) {
      return {
        text: 'There are no open AO / Court cases right now.',
        links: [{ label: 'Open Cases Tracker', href: '/cases' }],
      };
    }
    const lines = activeCases.map((c, i) => {
      const sh = shopMap.get(c.shopId);
      return `${i + 1}. ${sh?.shopName || 'Shop'} (${c.caseType}) — ${c.status}${c.nextHearingDate ? ` · Hearing: ${formatDisplayDate(c.nextHearingDate)}` : ''}`;
    });
    return {
      text: `Open AO / Court Cases (${activeCases.length}):\n${lines.join('\n')}`,
      links: [{ label: 'Open Cases Tracker', href: '/cases' }],
    };
  }

  // 5. Shop-specific Summary or Deep File Search
  const matchedShop = shops.find(
    (s) =>
      q.includes(normalizeSearchText(s.shopName)) ||
      (s.fssaiNo && q.includes(normalizeSearchText(s.fssaiNo)))
  );

  if (matchedShop) {
    const shopFiles = files.filter((f) => f.shopId === matchedShop.id);
    const shopIns = inspections.filter((i) => i.shopId === matchedShop.id);
    const shopSamples = samples.filter((s) => s.shopId === matchedShop.id);

    const recentNotes = shopIns
      .slice(0, 3)
      .map((i) => `  - ${formatDisplayDate(i.visitDate)} (${i.outcome}): ${i.notes || 'No notes'}`);

    return {
      text: [
        `Summary for ${matchedShop.shopName} (FSSAI: ${matchedShop.fssaiNo || 'N/A'}):`,
        `• Notice Status: ${matchedShop.noticeStatus}`,
        `• Total Stored Files/Photos: ${shopFiles.length}`,
        `• Total Samples: ${shopSamples.length}`,
        `• Recent Visits (${shopIns.length}):`,
        ...(recentNotes.length ? recentNotes : ['  - No inspections logged yet']),
      ].join('\n'),
      links: [
        { label: 'Open Shop Case Cabinet', href: `/fbos?shopId=${matchedShop.id}` },
        { label: 'Draft Document for Shop', href: `/documents?shopId=${matchedShop.id}` },
      ],
    };
  }

  // 6. Full-text search inside PDFs / Files / Shops
  const cleanTokens = q
    .replace(/find|search|show|file|pdf|report|for|all|about|summarize|me|the/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 3);

  const searchToken = cleanTokens[0] || q;
  const matchingFiles = files.filter(
    (f) =>
      normalizeSearchText(f.fileName).includes(searchToken) ||
      normalizeSearchText(f.extractedText).includes(searchToken) ||
      (f.notes && normalizeSearchText(f.notes).includes(searchToken))
  );

  if (matchingFiles.length > 0) {
    const lines = matchingFiles.slice(0, 6).map((f, i) => {
      const sh = f.shopId ? shopMap.get(f.shopId) : undefined;
      return `${i + 1}. ${f.fileName} (${sh?.shopName || 'Unfiled Inbox'} · ${f.docCategory})`;
    });
    const links: AgentActionLink[] = [];
    const seenShops = new Set<string>();
    for (const f of matchingFiles) {
      if (f.shopId && !seenShops.has(f.shopId)) {
        seenShops.add(f.shopId);
        links.push({
          label: `Open ${shopMap.get(f.shopId)?.shopName || 'Shop'}`,
          href: `/fbos?shopId=${f.shopId}`,
        });
      }
      if (links.length >= 3) break;
    }
    if (links.length === 0) links.push({ label: 'Search on Home', href: '/' });

    return {
      text: `Found ${matchingFiles.length} file(s) matching "${searchToken}":\n${lines.join('\n')}`,
      links,
    };
  }

  return {
    text: `I searched your local vault (${shops.length} shops, ${files.length} files, ${inspections.length} visits) for "${query}", but didn't find an exact match. Try asking:\n• "Show shops with Notice Answers"\n• "Sample cost reimbursement"\n• "Minimum sample quantity for paneer"\n• Or type a shop name / license number.`,
    links: [{ label: 'Open Shop Cabinet', href: '/fbos' }],
  };
}

export function buildOfflineFormattedDraft(
  roughNotes: string,
  docType: DocTemplateType
): string {
  const cleaned = roughNotes.trim();
  if (!cleaned) return '';

  if (docType === 'panchnama') {
    return [
      `तपासणी दरम्यान आस्थापनेत खालीलप्रमाणे वस्तुस्थिती आढळून आली:`,
      `• नोंदवलेली निरीक्षणे: ${cleaned}`,
      `• अन्न सुरक्षा व मानदे कायदा, २००६ व नियम २०११ अंतर्गत आवश्यक ती कार्यवाही पंचांसमक्ष नोंदविण्यात आली आहे.`,
    ].join('\n');
  }

  if (docType === 'sec32_draft') {
    return [
      `During inspection under Section 38 of the FSS Act, 2006, the following Schedule 4 non-compliances were observed:`,
      `1. ${cleaned}`,
      `You are required to rectify the above deficiencies within the stipulated notice period and submit written compliance proof.`,
    ].join('\n');
  }

  return [
    `Spot Inspection Observations:`,
    `• ${cleaned}`,
    `Action initiated as per Food Safety and Standards Act, 2006 and Rules/Regulations thereunder.`,
  ].join('\n');
}

export async function runAgenticCommand(query: string, currentPath = '/'): Promise<AgentPlanResult> {
  const q = normalizeSearchText(query);
  const [shops, inspections, samples, cases, files] = await Promise.all([
    db.shops.toArray(),
    db.inspections.toArray(),
    db.samples.toArray(),
    db.cases.toArray(),
    db.files.toArray(),
  ]);
  const shopMap = new Map(shops.map((s) => [s.id, s]));
  const drive = getDriveStateSnapshot();
  const today = todayISO();

  // 1. Daily Priority Briefing / Tasks command
  if (
    q.includes('brief') ||
    q.includes('today') ||
    q.includes('priority') ||
    q.includes('task') ||
    q.includes('radar') ||
    q.includes('due') ||
    q.includes('आजचे') ||
    q.includes('तपासणी')
  ) {
    const waitingAnswers = inspections.filter(
      (ins) => ins.outcome === 'notice_sec32' && !ins.reinspectionCompletedDate && ins.answersReceivedDate
    );
    const overdueNotices = inspections.filter(
      (ins) =>
        ins.outcome === 'notice_sec32' &&
        !ins.reinspectionCompletedDate &&
        !ins.answersReceivedDate &&
        (daysDiffFromToday(ins.noticeDueDate) ?? 1) <= 0
    );
    const dispatchPending = samples.filter((s) => s.status === 'lifted');
    const sec77Urgent = cases.filter(
      (c) => c.status === 'do_sanction_pending' && (daysDiffFromToday(c.sec77LimitDate) ?? 999) <= 60
    );
    const inboxCount = files.filter((f) => f.linkedEntityType === 'inbox' || (!f.shopId && f.linkedEntityType !== 'general')).length;

    const stepsExecuted = [
      `Scanned ${shops.length} shops, ${inspections.length} visits & ${files.length} files`,
      `Evaluated ${samples.length} samples, ${cases.length} legal cases & Drive sync status`,
    ];

    const lines = [
      `Daily FSO Briefing (${formatDisplayDate(today)}):`,
      `• Re-Inspections after FBO Answers: ${waitingAnswers.length}`,
      `• Overdue 14d Sec 32 Notices (no reply): ${overdueNotices.length}`,
      `• Samples Pending Next-Day Dispatch: ${dispatchPending.length}`,
      `• Urgent Sec 77 1-Year Bars (<60d): ${sec77Urgent.length}`,
      `• Unfiled Inbox Files: ${inboxCount}`,
      `• Google Drive Auto-Sync: ${drive.hasValidToken ? (drive.pendingChanges ? 'Pending Sync' : 'Up-to-date') : 'Not connected'}`,
    ];

    const actions: AgentToolAction[] = [];
    if (waitingAnswers[0]) {
      const sh = shopMap.get(waitingAnswers[0].shopId);
      if (sh) {
        actions.push({
          id: `reinspect_${waitingAnswers[0].id}`,
          label: `Mark Complied: ${sh.shopName}`,
          kind: 'mark_reinspected',
          inspectionId: waitingAnswers[0].id,
          shopName: sh.shopName,
          result: 'complied',
        });
      }
    }
    if (drive.hasValidToken) {
      actions.push({ id: 'sync_drive', label: 'Sync Folders to Google Drive', kind: 'sync_google_drive' });
    } else {
      actions.push({ id: 'open_backup', label: 'Setup Google Drive Auto-Sync', kind: 'navigate', href: '/reports' });
    }
    actions.push({
      id: 'mis_export',
      label: `Export ${today.slice(0, 7)} MIS (.xlsx)`,
      kind: 'export_mis_excel',
      monthPrefix: today.slice(0, 7),
    });

    return { summary: lines.join('\n'), stepsExecuted, actions };
  }

  // 2. Google Drive / Systematic Backup command
  if (q.includes('backup') || q.includes('drive') || q.includes('sync') || q.includes('folder')) {
    const stepsExecuted = [
      `Checked Google Drive session (${drive.hasValidToken ? drive.connectedEmail || 'Active' : 'Offline/Disconnected'})`,
      `Prepared systematic folder plan (${shops.length} shop cabinets, ${files.length} files)`,
    ];
    const actions: AgentToolAction[] = [];
    if (drive.hasValidToken) {
      actions.push({ id: 'sync_drive_now', label: 'Run Google Drive Sync Now', kind: 'sync_google_drive' });
    } else {
      actions.push({ id: 'goto_drive', label: 'Connect Google Drive in Backup', kind: 'navigate', href: '/reports' });
    }
    actions.push({
      id: 'zip_folders',
      label: 'Download Structured Folders (.zip)',
      kind: 'download_structured_zip',
    });

    return {
      summary: [
        `Systematic Folder Backup Plan (${drive.rootFolderName}/):`,
        `• 00-Full-Vault-Snapshots/ (.zip full restore pack)`,
        `• 01-Monthly-MIS-and-Handover/ (.xlsx registers)`,
        `• 02-Shop-Case-Cabinets/ (${shops.length} shop folders with PDFs & stamped photos)`,
        `• Drive Auto-Sync Status: ${drive.hasValidToken ? `Connected (${drive.connectedEmail || 'Ready'})` : 'Tap Connect in Backup tab (1-time Client ID)'}`,
      ].join('\n'),
      stepsExecuted,
      actions,
    };
  }

  // 3. Monthly MIS Excel command
  if (q.includes('mis') || q.includes('excel') || q.includes('register') || q.includes('handover')) {
    const monthPrefix = today.slice(0, 7);
    return {
      summary: `Ready to generate your formatted 4-sheet Maharashtra FSO Monthly MIS Excel workbook for ${monthPrefix} (${inspections.length} visits, ${samples.length} samples).`,
      stepsExecuted: [`Compiled ${monthPrefix} inspection, notice, sample & case metrics`],
      actions: [
        { id: 'dl_mis', label: `Download ${monthPrefix} MIS (.xlsx)`, kind: 'export_mis_excel', monthPrefix },
        { id: 'open_reports', label: 'Open MIS & Backup Tab', kind: 'navigate', href: '/reports' },
      ],
    };
  }

  // 4. Mark Answers Received for a Shop
  const matchedShop = shops.find(
    (s) =>
      q.includes(normalizeSearchText(s.shopName)) ||
      (s.fssaiNo && q.includes(normalizeSearchText(s.fssaiNo)))
  );

  if (matchedShop && (q.includes('log answer') || q.includes('mark answer') || q.includes('received reply') || q.includes('fbo answered'))) {
    const openNotice = inspections.find(
      (ins) => ins.shopId === matchedShop.id && ins.outcome === 'notice_sec32' && !ins.reinspectionCompletedDate
    );
    if (openNotice) {
      return {
        summary: `Found open Sec 32 Notice (${formatDisplayDate(openNotice.visitDate)}) for ${matchedShop.shopName}. Confirm below to mark FBO Answers Received and schedule the 5-day Re-Inspection alert.`,
        stepsExecuted: [`Matched shop "${matchedShop.shopName}"`, `Located active Sec 32 notice`],
        actions: [
          {
            id: `confirm_ans_${openNotice.id}`,
            label: `Confirm: Answers Received (${matchedShop.shopName})`,
            kind: 'mark_answers_received',
            inspectionId: openNotice.id,
            shopName: matchedShop.shopName,
          },
          { id: 'open_shop', label: 'Open Shop Cabinet', kind: 'navigate', href: `/fbos?shopId=${matchedShop.id}` },
        ],
      };
    }
  }

  // 5. Auto-Draft Inspection Notice / Panchnama / Form V-A
  if (
    q.includes('draft') ||
    q.includes('panchnama') ||
    q.includes('seizure') ||
    q.includes('non-compliance') ||
    q.includes('पंचनामा') ||
    q.includes('मसुदा') ||
    q.includes('नोटीस') ||
    q.includes('जप्ती')
  ) {
    const docType: DocTemplateType =
      q.includes('panchnama') || q.includes('पंचनामा')
        ? 'panchnama'
        : q.includes('seizure') || q.includes('जप्ती')
        ? 'seizure_memo'
        : q.includes('32') || q.includes('notice') || q.includes('नोटीस')
        ? 'sec32_draft'
        : 'non_compliance';
    const targetShop = matchedShop || shops[0];
    const draftText = buildOfflineFormattedDraft(query, docType);
    const actions: AgentToolAction[] = [];
    if (targetShop) {
      actions.push({
        id: 'open_doc_fill',
        label: `Open & Auto-Fill (${targetShop.shopName})`,
        kind: 'open_doc_studio',
        shopId: targetShop.id,
        docType,
        draftText,
      });
    } else {
      actions.push({ id: 'goto_docs', label: 'Open Document Studio', kind: 'navigate', href: '/documents' });
    }
    return {
      summary: `Prepared a draft (${docType.replace('_', ' ')})${targetShop ? ` linked to ${targetShop.shopName}` : ''}:\n\n${draftText}`,
      stepsExecuted: [`Classified document type: ${docType}`, `Generated FSS Act wording`],
      actions,
    };
  }

  // Fallback to fast local vault query
  const local = await runLocalAgentQuery(query);
  return {
    summary: local.text,
    stepsExecuted: [`Searched local vault from ${currentPath || '/'} (${shops.length} shops, ${files.length} files)`],
    actions: local.links.map((lk, i) => ({
      id: `nav_${i}_${lk.href}`,
      label: lk.label,
      kind: 'navigate',
      href: lk.href,
    })),
  };
}

export async function executeAgentAction(action: AgentToolAction): Promise<{
  ok: boolean;
  message: string;
  navigateTo?: string;
}> {
  if (action.kind === 'navigate') {
    return { ok: true, message: `Opening ${action.label}...`, navigateTo: action.href };
  }

  if (action.kind === 'open_doc_studio') {
    try {
      sessionStorage.setItem(
        'fso_agent_draft',
        JSON.stringify({
          shopId: action.shopId,
          docType: action.docType,
          defectsText: action.draftText,
        })
      );
    } catch {
      // ignore sessionStorage error
    }
    return { ok: true, message: 'Loaded draft into Document Studio.', navigateTo: '/documents?fromAgent=1' };
  }

  if (action.kind === 'mark_answers_received') {
    const ins = await db.inspections.get(action.inspectionId);
    if (!ins) return { ok: false, message: 'Inspection record no longer exists.' };
    await markNoticeAnswersReceived(ins);
    return { ok: true, message: `Marked FBO Answers Received for ${action.shopName} & scheduled Re-Inspection radar.` };
  }

  if (action.kind === 'mark_reinspected') {
    const now = Date.now();
    const today = todayISO();
    const ins = await db.inspections.get(action.inspectionId);
    if (!ins) return { ok: false, message: 'Inspection record not found.' };
    await db.transaction('rw', [db.inspections, db.shops], async () => {
      await db.inspections.update(ins.id, {
        reinspectionCompletedDate: today,
        reinspectionResult: action.result,
        updatedAt: now,
      });
      await db.shops.update(ins.shopId, {
        noticeStatus: action.result === 'complied' ? 'closed' : 'escalated',
        lastInspectedDate: today,
        updatedAt: now,
      });
    });
    return { ok: true, message: `Marked ${action.shopName} as Complied & Closed.` };
  }

  if (action.kind === 'sync_google_drive') {
    const res = await syncVaultToGoogleDrive();
    return {
      ok: true,
      message: `Google Drive synced cleanly (${res.uploaded} uploaded, ${res.skipped} unchanged across ${res.total} systematic items).`,
    };
  }

  if (action.kind === 'download_structured_zip') {
    const { exportSystematicFolderZip } = await import('./backupEngine');
    const res = await exportSystematicFolderZip();
    return {
      ok: true,
      message: `Prepared systematic folder archive (${res.entryCount} files across ${res.shopCount} shop folders).`,
    };
  }

  if (action.kind === 'export_mis_excel') {
    const { exportMonthlyMisWorkbook } = await import('./excelEngine');
    await exportMonthlyMisWorkbook(action.monthPrefix);
    return { ok: true, message: `Exported Monthly MIS Excel (${action.monthPrefix}).` };
  }

  return { ok: false, message: 'Unknown action.' };
}
