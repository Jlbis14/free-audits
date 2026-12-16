import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { md5, rc4 } from '../../src/crawler/pdf-crypt';
import { pdfText } from '../../src/crawler/pdf-text';

const pdf = (name: string): Uint8Array => new Uint8Array(readFileSync(join(__dirname, '..', 'fixtures', 'pdf', name)));
const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

describe('PDF text', () => {
  it('reads files protected with an empty user password (permissions only)', async () => {
    for (const f of ['protected-rc4-40.pdf', 'protected-rc4-128.pdf', 'protected-aes-128.pdf', 'protected-aes-256-r5.pdf', 'protected-aes-256.pdf']) {
      const t = await pdfText(pdf(f));
      expect(t, f).toMatch(/Allergy Safety Policy/);
      expect(t, f).toMatch(/anaphylaxis/);
    }
  });
  it('returns nothing for a file that needs a real password', async () => {
    expect(await pdfText(pdf('password.pdf'))).toBe('');
  });
  it('reads each page with its own fonts when two pages use the same font names', async () => {
    const t = await pdfText(pdf('two-sources.pdf'));
    expect(t).toMatch(/Allergy Safety Policy/);
    expect(t).toMatch(/pupil premium funding/);
    expect(t).not.toMatch(/[\u0000-\u0008\u000b-\u001f]/);
  });
  it('md5 and rc4 match known values', () => {
    expect(hex(md5(new TextEncoder().encode('abc')))).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(hex(md5(new Uint8Array()))).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(hex(rc4(new TextEncoder().encode('Key'), new TextEncoder().encode('Plaintext')))).toBe('bbf316e8d940af0ad3');
  });
});

/** A one-page PDF with an uncompressed content stream and one font, enough for the reader. */
function tinyPdf(content: string, font: string): Uint8Array {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    font
  ];
  return new TextEncoder().encode('%PDF-1.4\n' + objs.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join('') + 'trailer << /Root 1 0 R >>\n%%EOF');
}

describe('PDF layout and encodings', () => {
  const body = 'This policy explains how we keep pupils with allergies safe in school every day.';
  it('joins letters placed one at a time, and spaces words placed one at a time', async () => {
    let x = 72;
    let ops = '';
    for (const word of ['Allergy', 'safety', 'policy']) {
      for (const ch of word) {
        ops += `BT /F1 12 Tf 1 0 0 1 ${x.toFixed(2)} 700 Tm (${ch}) Tj ET\n`;
        x += 6.5;
      }
      x += 4;
    }
    ops += `BT /F1 12 Tf 72 680 Td (${body}) Tj ET\n`;
    const t = await pdfText(tinyPdf(ops, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'));
    expect(t).toMatch(/^Allergy safety policy\n/);
  });
  it('reads fonts whose codes are named in a /Differences encoding', async () => {
    const names = ' Aacefghilnoprsty.'.split('');
    const glyph = (c: string): string => (c === ' ' ? 'space' : c === '.' ? 'period' : c);
    const code = (c: string): string => '\\' + (names.indexOf(c) + 1).toString(8).padStart(3, '0');
    const text = 'Allergy safety policy. ' + 'Allergy safety policy. '.repeat(3);
    const ops = `BT /F1 12 Tf 72 700 Td (${[...text].map(code).join('')}) Tj ET`;
    const font = `<< /Type /Font /Subtype /TrueType /BaseFont /ABCDEF+Calibri /Encoding << /Type /Encoding /Differences [1 ${names.map((c) => '/' + glyph(c)).join(' ')}] >> >>`;
    expect(await pdfText(tinyPdf(ops, font))).toMatch(/^Allergy safety policy\./);
  });
});

describe('PDF words set in wide letters (national sample, 15 Dec 2026)', () => {
  const body = 'This register lists the business interests of every governor at the school.';
  it('does not split "Name" and "interest" when kerned pieces are placed one by one', async () => {
    // Helvetica advances: N .722, a .556, m .833, e .556, i .222, n .556, t .278, r .333, s .5
    const pieces: [string, number][] = [['N', 0.722], ['am', 1.389], ['e', 0.556]];
    let x = 72;
    let ops = '';
    for (const [str, w] of pieces) {
      ops += `BT /F1 12 Tf 1 0 0 1 ${x.toFixed(2)} 700 Tm (${str}) Tj ET\n`;
      x += w * 12;
    }
    x += 3.3;
    for (const [str, w] of [['in', 0.778], ['terest', 2.501]] as [string, number][]) {
      ops += `BT /F1 12 Tf 1 0 0 1 ${x.toFixed(2)} 700 Tm (${str}) Tj ET\n`;
      x += w * 12;
    }
    ops += `BT /F1 12 Tf 72 680 Td (${body}) Tj ET\n`;
    const pdf = tinyPdf(ops, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    expect(await pdfText(pdf)).toMatch(/^Name interest\n/);
  });
});
