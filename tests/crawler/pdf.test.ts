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
