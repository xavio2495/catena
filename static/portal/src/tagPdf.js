import QRCode from 'qrcode';

export const SIZES = { a6: [298, 420], a7: [210, 298] };

// The built-in PDF fonts cover Latin-1 only; anything else prints as "?".
const escape = (s) => String(s).replace(/[^\x20-\x7e\xa0-\xff]/g, '?').replace(/[\\()]/g, '\\$&');

function wrap(line, width) {
  const out = [''];
  for (const word of String(line).split(/\s+/)) {
    const last = out[out.length - 1];
    if (!last) out[out.length - 1] = word.slice(0, width);
    else if (last.length + word.length < width) out[out.length - 1] = `${last} ${word}`;
    else out.push(word.slice(0, width));
  }
  return out;
}

// A one-page PDF: the QR drawn as squares, the text under it. Returns the file as bytes.
export function tagPdf(url, lines, size = 'a6') {
  const [w, h] = SIZES[size];
  const { modules } = QRCode.create(url, { errorCorrectionLevel: 'H' });
  const side = w * 0.8;
  const cell = side / (modules.size + 8); // four quiet modules on each side
  const left = (w - side) / 2 + 4 * cell;
  const top = h - w * 0.04 - 4 * cell;
  let page = '0 g\n';
  for (let y = 0; y < modules.size; y++) {
    for (let x = 0; x < modules.size; x++) {
      if (modules.get(y, x)) page += `${(left + x * cell).toFixed(2)} ${(top - (y + 1) * cell).toFixed(2)} ${cell.toFixed(2)} ${cell.toFixed(2)} re\n`;
    }
  }
  page += 'f\n';
  const fontSize = w / 24;
  let at = h - side - w * 0.08;
  for (const line of lines.flatMap((l) => wrap(l, 40))) {
    page += `BT /F1 ${fontSize.toFixed(1)} Tf ${(w * 0.08).toFixed(1)} ${at.toFixed(1)} Td (${escape(line)}) Tj ET\n`;
    at -= fontSize * 1.3;
  }

  return pdfFile(page, w, h);
}

// A one-page A6 PDF holding only lines of text.
export function textPdf(lines) {
  const [w, h] = SIZES.a6;
  const page = lines.map((line, i) => `BT /F1 11 Tf 24 ${h - 40 - i * 18} Td (${escape(line)}) Tj ET\n`).join('');
  return pdfFile(page, w, h);
}

function pdfFile(page, w, h) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    `<< /Length ${page.length} >>\nstream\n${page}endstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // Every character is below 256, so one character is one byte.
  return Uint8Array.from(pdf, (c) => c.charCodeAt(0));
}
