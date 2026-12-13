import Docxtemplater from 'docxtemplater';
import PizZip from 'pizzip';
import { db, todayISO, uid } from './db';
import { DOC_TYPE_DEFINITIONS, type DocTemplateType, type RenderedDocModel, type RenderedDocTable } from './docPreviewModel';
export * from './docPreviewModel';

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function xmlParagraph(text: string, options?: { bold?: boolean; sizeHalfPt?: number; center?: boolean; spaceAfter?: number }): string {
  const boldTag = options?.bold ? '<w:b/><w:bCs/>' : '';
  const szTag = options?.sizeHalfPt
    ? `<w:sz w:val="${options.sizeHalfPt}"/><w:szCs w:val="${options.sizeHalfPt}"/>`
    : '<w:sz w:val="22"/><w:szCs w:val="22"/>';
  const jcTag = options?.center ? '<w:jc w:val="center"/>' : '';
  const spacingTag = `<w:spacing w:after="${options?.spaceAfter ?? 120}"/>`;

  const lines = String(text || '').split('\n');
  const runs = lines
    .map(
      (line, idx) =>
        `<w:r><w:rPr><w:rFonts w:ascii="Noto Sans Devanagari" w:hAnsi="Noto Sans Devanagari" w:cs="Nirmala UI"/>${boldTag}${szTag}<w:lang w:val="en-IN" w:eastAsia="en-US" w:bidi="mr-IN"/></w:rPr>${
          idx > 0 ? '<w:br/>' : ''
        }<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`
    )
    .join('');

  return `<w:p><w:pPr>${jcTag}${spacingTag}</w:pPr>${runs}</w:p>`;
}

function xmlTable(rows: { label: string; value: string }[]): string {
  const borders =
    '<w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/><w:left w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/><w:right w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/></w:tblBorders>';

  const trXml = rows
    .map(
      (r) =>
        `<w:tr><w:tc><w:tcPr><w:tcW w:w="3200" w:type="dxa"/></w:tcPr>${xmlParagraph(r.label, {
          bold: true,
          sizeHalfPt: 20,
          spaceAfter: 60,
        })}</w:tc><w:tc><w:tcPr><w:tcW w:w="6100" w:type="dxa"/></w:tcPr>${xmlParagraph(r.value, {
          sizeHalfPt: 20,
          spaceAfter: 60,
        })}</w:tc></w:tr>`
    )
    .join('');

  return `<w:tbl><w:tblPr><w:tblW w:w="9300" w:type="dxa"/>${borders}</w:tblPr>${trXml}</w:tbl>`;
}

function xmlGridTable(table: RenderedDocTable): string {
  const borders =
    '<w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="1E3A5F"/><w:left w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="1E3A5F"/><w:right w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/></w:tblBorders>';
  const colCount = Math.max(1, table.headers.length);
  const colWidth = Math.floor(9300 / colCount);

  const headerRow = `<w:tr>${table.headers
    .map(
      (h) =>
        `<w:tc><w:tcPr><w:tcW w:w="${colWidth}" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="E2E8F0"/></w:tcPr>${xmlParagraph(
          h,
          { bold: true, sizeHalfPt: 18, spaceAfter: 40 }
        )}</w:tc>`
    )
    .join('')}</w:tr>`;

  const bodyRows = table.rows
    .map(
      (row) =>
        `<w:tr>${table.headers
          .map(
            (_, idx) =>
              `<w:tc><w:tcPr><w:tcW w:w="${colWidth}" w:type="dxa"/></w:tcPr>${xmlParagraph(row[idx] || '', {
                sizeHalfPt: 18,
                spaceAfter: 40,
              })}</w:tc>`
          )
          .join('')}</w:tr>`
    )
    .join('');

  return `<w:tbl><w:tblPr><w:tblW w:w="9300" w:type="dxa"/>${borders}</w:tblPr>${headerRow}${bodyRows}</w:tbl>`;
}

export function buildStandardDocxBlob(model: RenderedDocModel): Blob {
  const bodyParts: string[] = [];

  model.headerLines.forEach((line, idx) => {
    bodyParts.push(xmlParagraph(line, { bold: idx < 2, sizeHalfPt: idx === 0 ? 24 : 20, center: true, spaceAfter: 60 }));
  });

  bodyParts.push(xmlParagraph(model.title, { bold: true, sizeHalfPt: 26, center: true, spaceAfter: 60 }));
  bodyParts.push(xmlParagraph(model.subtitle, { sizeHalfPt: 20, center: true, spaceAfter: 120 }));
  bodyParts.push(xmlParagraph(model.refLine, { bold: true, sizeHalfPt: 20, spaceAfter: 140 }));

  if (model.metaRows.length > 0) {
    bodyParts.push(xmlTable(model.metaRows));
    bodyParts.push(xmlParagraph('', { spaceAfter: 100 }));
  }

  for (const para of model.bodyParagraphs) {
    bodyParts.push(xmlParagraph(para, { sizeHalfPt: 22, spaceAfter: 140 }));
  }

  if (model.tables && model.tables.length > 0) {
    for (const tbl of model.tables) {
      if (tbl.caption) {
        bodyParts.push(xmlParagraph(tbl.caption, { bold: true, sizeHalfPt: 20, spaceAfter: 60 }));
      }
      bodyParts.push(xmlGridTable(tbl));
      bodyParts.push(xmlParagraph('', { spaceAfter: 100 }));
    }
  }

  bodyParts.push(xmlParagraph('', { spaceAfter: 200 }));
  for (const sig of model.signatures) {
    bodyParts.push(xmlParagraph(sig, { bold: true, sizeHalfPt: 20, spaceAfter: 160 }));
  }

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${bodyParts.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr></w:body>` +
    '</w:document>';

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '</Types>';

  const relsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  const docRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>';

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    '<w:docDefaults><w:rPrDefault><w:rPr>' +
    '<w:rFonts w:ascii="Noto Sans Devanagari" w:hAnsi="Noto Sans Devanagari" w:cs="Nirmala UI"/>' +
    '<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-IN" w:bidi="mr-IN"/>' +
    '</w:rPr></w:rPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
    '</w:styles>';

  const zip = new PizZip();
  zip.file('[Content_Types].xml', contentTypesXml);
  zip.file('_rels/.rels', relsXml);
  zip.file('word/_rels/document.xml.rels', docRelsXml);
  zip.file('word/styles.xml', stylesXml);
  zip.file('word/document.xml', documentXml);

  return zip.generate({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

export async function fillCustomDocxTemplate(
  templateBlob: Blob,
  data: Record<string, string>
): Promise<Blob> {
  const buf = await templateBlob.arrayBuffer();
  const zip = new PizZip(buf);
  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: () => '',
  });
  doc.render(data);
  return doc.toBlob({
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

export async function fillOfficialTemplateFromUrl(
  templateUrl: string,
  data: Record<string, string>
): Promise<Blob | null> {
  try {
    const res = await fetch(templateUrl);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await fillCustomDocxTemplate(blob, data);
  } catch {
    return null;
  }
}

export async function saveDocxToShopVault(
  shopId: string,
  docType: DocTemplateType,
  fileName: string,
  blob: Blob,
  model: RenderedDocModel
): Promise<void> {
  const def = DOC_TYPE_DEFINITIONS.find((d) => d.id === docType);
  const extractedText = [
    model.title,
    model.subtitle,
    model.refLine,
    ...model.metaRows.map((m) => `${m.label}: ${m.value}`),
    ...model.bodyParagraphs,
    ...(model.tables || []).flatMap((t) => [
      t.caption || '',
      t.headers.join(' | '),
      ...t.rows.map((r) => r.join(' | ')),
    ]),
  ]
    .filter(Boolean)
    .join('\n');

  await db.files.put({
    id: uid('file'),
    shopId,
    linkedEntityType: 'shop',
    fileName,
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    fileExt: 'docx',
    sizeBytes: blob.size,
    docCategory: def?.vaultCategory || 'other',
    extractedText,
    extractedMeta: {
      detectedDate: todayISO(),
      guessedCategory: def?.vaultCategory || 'other',
    },
    notes: 'Generated in Document Studio',
    blob,
    createdAt: Date.now(),
  });
}
