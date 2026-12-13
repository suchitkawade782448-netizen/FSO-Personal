import { NextResponse } from 'next/server';

import { DOC_TYPE_DEFINITIONS } from '@/lib/docPreviewModel';

interface ChatRequestBody {
  maskedPrompt: string;
  docType?: string;
  language?: 'en' | 'mr' | 'bilingual';
}

const VALID_DOC_TYPES = new Set<string>(DOC_TYPE_DEFINITIONS.map((d) => d.id));

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as ChatRequestBody;
    const maskedPrompt = (body.maskedPrompt || '').trim();
    if (!maskedPrompt) {
      return NextResponse.json({ error: 'Prompt is required.' }, { status: 400 });
    }
    if (maskedPrompt.length > 12000) {
      return NextResponse.json(
        { error: 'Notes are too long for a single draft (max 12,000 characters).' },
        { status: 400 }
      );
    }
    const safeDocType = body.docType && VALID_DOC_TYPES.has(body.docType) ? body.docType : 'non_compliance';

    const systemInstruction = [
      'You are an assistant helping a Maharashtra FDA Food Safety Officer draft formal legal text under the FSS Act, 2006 and FSS Rules, 2011.',
      'CRITICAL: Preserve all bracketed privacy tokens such as [SHOP_1], [OWNER_1], [ADDRESS_1], [FSSAI_NO_1], [PHONE_1] EXACTLY as written without modifying or inventing names.',
      body.language === 'mr'
        ? 'Write the formal draft in clear official Maharashtra government Marathi (Devanagari).'
        : body.language === 'bilingual'
        ? 'Provide concise official English followed by Marathi (Devanagari) wording.'
        : 'Write in crisp, formal official English suitable for Maharashtra FDA notices and reports.',
      `Target document type: ${safeDocType}.`,
    ].join(' ');

    const geminiKey = process.env.GEMINI_API_KEY;
    const groqKey = process.env.GROQ_API_KEY;

    if (geminiKey) {
      const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents: [{ role: 'user', parts: [{ text: maskedPrompt }] }],
          }),
        }
      );

      if (!resp.ok) {
        const errTxt = await resp.text();
        return NextResponse.json(
          { error: `Gemini API error (${resp.status}): ${errTxt.slice(0, 200)}` },
          { status: 502 }
        );
      }

      const data = await resp.json();
      const text =
        data?.candidates?.[0]?.content?.parts
          ?.map((p: { text?: string }) => p.text || '')
          .join('')
          .trim() || '';

      return NextResponse.json({ provider: 'gemini', draft: text });
    }

    if (groqKey) {
      const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
      const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${groqKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: maskedPrompt },
          ],
          temperature: 0.2,
        }),
      });

      if (!resp.ok) {
        const errTxt = await resp.text();
        return NextResponse.json(
          { error: `Groq API error (${resp.status}): ${errTxt.slice(0, 200)}` },
          { status: 502 }
        );
      }

      const data = await resp.json();
      const text = data?.choices?.[0]?.message?.content?.trim() || '';
      return NextResponse.json({ provider: 'groq', draft: text });
    }

    return NextResponse.json(
      {
        error: 'NO_API_KEY',
        message:
          'No GEMINI_API_KEY or GROQ_API_KEY configured on the server yet. Used offline formatter instead.',
      },
      { status: 503 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unexpected server error.' },
      { status: 500 }
    );
  }
}
