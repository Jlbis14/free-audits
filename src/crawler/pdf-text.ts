// Reads the visible text of a PDF without any libraries.
// Handles Flate compressed streams, object streams and ToUnicode font maps,
// which covers the PDFs most school websites publish. Returns '' when unsure.

import { encryptionOf, openEncrypted, type Decryptor } from './pdf-crypt';

interface PdfObject {
  id: string;
  gen: number;
  dict: string;
  /** Set on every object of a protected file. */
  crypt?: Decryptor | null;
  data: string | null;
  decoded?: string | null;
}

interface CMap {
  map: Record<number, string>;
  width: number;
}

const CHUNK = 8192;
const MAX_OBJECTS = 4000;
const MAX_STREAM = 4_000_000;
const MAX_TEXT = 20000;

function toBinary(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += CHUNK) s += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return s;
}

const toBytes = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));
const hex = (s: string): string => s.replace(/\s+/g, '');

function utf16(h: string): string {
  let r = '';
  for (let z = 0; z + 4 <= h.length; z += 4) r += String.fromCharCode(parseInt(h.slice(z, z + 4), 16));
  return r;
}

async function inflate(data: Uint8Array): Promise<Uint8Array | null> {
  try {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch {
    return null;
  }
}

function readObjects(bin: string): PdfObject[] {
  const objects: PdfObject[] = [];
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(bin)) && objects.length < MAX_OBJECTS) {
    const start = re.lastIndex;
    const end = bin.indexOf('endobj', start);
    if (end < 0) break;
    const body = bin.slice(start, end);
    const k = body.indexOf('stream');
    let dict = body;
    let data: string | null = null;
    if (k >= 0 && /^\s*<</.test(body)) {
      dict = body.slice(0, k);
      let a = k + 6;
      if (body[a] === '\r') a++;
      if (body[a] === '\n') a++;
      let b = body.lastIndexOf('endstream');
      if (b < a) b = body.length;
      data = body.slice(a, b).replace(/\r?\n$/, '');
    }
    objects.push({ id: m[1], gen: Number(m[2]), dict, data });
    re.lastIndex = end + 6;
  }
  return objects;
}

async function decode(o: PdfObject): Promise<string | null> {
  if (o.decoded !== undefined) return o.decoded;
  if (o.data === null || /\/(Image|FontFile|FontFile2|FontFile3|XRef)\b|\/Length1/.test(o.dict) || o.data.length > MAX_STREAM) return (o.decoded = null);
  let bytes: Uint8Array | null = toBytes(o.data);
  if (o.crypt) bytes = await o.crypt.stream(Number(o.id), o.gen, bytes);
  if (!bytes) return (o.decoded = null);
  if (/FlateDecode/.test(o.dict)) bytes = await inflate(bytes);
  else if (/ASCII85Decode|LZWDecode|DCTDecode/.test(o.dict)) bytes = null;
  return (o.decoded = bytes ? toBinary(bytes) : null);
}

/** Newer PDFs pack font dictionaries inside object streams. */
async function expandObjectStreams(objects: PdfObject[], byId: Map<string, PdfObject>): Promise<void> {
  for (const o of objects.slice()) {
    if (!/\/ObjStm\b/.test(o.dict)) continue;
    const t = await decode(o);
    if (!t) continue;
    const n = Number(/\/N\s+(\d+)/.exec(o.dict)?.[1] ?? 0);
    const first = Number(/\/First\s+(\d+)/.exec(o.dict)?.[1] ?? 0);
    const head = t.slice(0, first).trim().split(/\s+/).map(Number);
    for (let q = 0; q < n && q < 2000; q++) {
      const id = String(head[q * 2]);
      const off = head[q * 2 + 1];
      const next = head[q * 2 + 3];
      const body = t.slice(first + off, next !== undefined && !Number.isNaN(next) ? first + next : t.length);
      if (!byId.has(id)) {
        const inner: PdfObject = { id, gen: 0, dict: body, data: null, decoded: null };
        objects.push(inner);
        byId.set(id, inner);
      }
    }
  }
}

async function readCMap(o: PdfObject): Promise<CMap | null> {
  const t = await decode(o);
  if (!t) return null;
  const map: Record<number, string> = {};
  let width = 1;
  for (const block of t.match(/beginbfchar[\s\S]*?endbfchar/g) ?? []) {
    for (const q of block.matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>/g)) {
      const a = hex(q[1]);
      width = Math.max(width, a.length / 2);
      map[parseInt(a, 16)] = utf16(hex(q[2]));
    }
  }
  for (const block of t.match(/beginbfrange[\s\S]*?endbfrange/g) ?? []) {
    for (const q of block.matchAll(/<([0-9A-Fa-f\s]+)>\s*<([0-9A-Fa-f\s]+)>\s*(\[[^\]]*\]|<[0-9A-Fa-f\s]+>)/g)) {
      const lo = parseInt(hex(q[1]), 16);
      const hi = parseInt(hex(q[2]), 16);
      width = Math.max(width, hex(q[1]).length / 2);
      if (hi - lo > 70000) continue;
      if (q[3][0] === '[') {
        const list = [...q[3].matchAll(/<([0-9A-Fa-f\s]+)>/g)].map((e) => hex(e[1]));
        for (let c = lo; c <= hi && c - lo < list.length; c++) map[c] = utf16(list[c - lo]);
      } else {
        const b = hex(q[3].slice(1, -1));
        const base = parseInt(b.slice(-4), 16);
        const prefix = b.length > 4 ? utf16(b.slice(0, -4)) : '';
        for (let c = lo; c <= hi; c++) map[c] = prefix + String.fromCharCode(base + c - lo);
      }
    }
  }
  return Object.keys(map).length ? { map, width } : null;
}

function unescape(s: string): string {
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3}|\r?\n)/g, (_, c: string) => {
    if (c === 'n') return '\n';
    if (c === 't') return ' ';
    if (c === 'r' || c === 'b' || c === 'f' || /^\r?\n$/.test(c)) return '';
    if (/^[0-7]+$/.test(c)) return String.fromCharCode(parseInt(c, 8));
    return c;
  });
}

function show(token: string, cmap: CMap | null): string {
  let raw = '';
  if (token[0] === '(') raw = unescape(token.slice(1, -1));
  else {
    const h = hex(token.slice(1, -1));
    for (let i = 0; i < h.length; i += 2) raw += String.fromCharCode(parseInt(h.slice(i, i + 2) || '0', 16));
  }
  if (!cmap) return raw;
  let out = '';
  if (cmap.width >= 2) {
    for (let i = 0; i < raw.length; i += 2) out += cmap.map[(raw.charCodeAt(i) << 8) | (raw.charCodeAt(i + 1) || 0)] ?? '';
  } else {
    for (let i = 0; i < raw.length; i++) out += cmap.map[raw.charCodeAt(i)] ?? raw[i];
  }
  return out;
}

/** The dictionary that starts at or after `from` in `s`, with nested dictionaries kept whole. */
function dictAt(s: string, from: number): string | null {
  const start = s.indexOf('<<', from);
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < s.length - 1; i++) {
    if (s[i] === '<' && s[i + 1] === '<') { depth++; i++; }
    else if (s[i] === '>' && s[i + 1] === '>') { depth--; i++; if (!depth) return s.slice(start, i + 1); }
  }
  return null;
}

/** A dictionary entry that is either a reference to another object's dictionary or written inline. */
function entry(dict: string, name: string, byId: Map<string, PdfObject>): string | null {
  const m = new RegExp(String.raw`/${name}\s*(?:(\d+)\s+\d+\s+R|(<<))`).exec(dict);
  if (!m) return null;
  return m[1] ? byId.get(m[1])?.dict ?? null : dictAt(dict, m.index);
}

/**
 * Font names (/F1) are only unique within one page's resources: two pages can use /F1 for different fonts.
 * Maps each content stream, and each form with its own resources, to the fonts its page names.
 */
function fontsByStream(objects: PdfObject[], byId: Map<string, PdfObject>, fontMaps: Map<string, CMap | null>): Map<string, Map<string, CMap>> {
  const out = new Map<string, Map<string, CMap>>();
  const fontsOf = (resources: string | null): Map<string, CMap> | null => {
    const fonts = resources ? entry(resources, 'Font', byId) : null;
    if (!fonts) return null;
    const names = new Map<string, CMap>();
    for (const q of fonts.matchAll(/\/([\w+.-]+)\s+(\d+)\s+\d+\s+R/g)) {
      const cm = fontMaps.get(q[2]);
      if (cm) names.set(q[1], cm);
    }
    return names;
  };
  for (const o of objects) {
    if (/\/Type\s*\/Page\b/.test(o.dict)) {
      let node: PdfObject | undefined = o;
      let resources: string | null = null;
      for (let up = 0; node && !resources && up < 20; up++) {
        resources = entry(node.dict, 'Resources', byId);
        const parent: string | undefined = /\/Parent\s+(\d+)\s+\d+\s+R/.exec(node.dict)?.[1];
        node = parent ? byId.get(parent) : undefined;
      }
      const names = fontsOf(resources);
      if (!names) continue;
      const c = /\/Contents\s*(?:(\d+)\s+\d+\s+R|\[([^\]]*)\])/.exec(o.dict);
      const ids = c ? (c[1] ? [c[1]] : [...(c[2] ?? '').matchAll(/(\d+)\s+\d+\s+R/g)].map((x) => x[1])) : [];
      for (const id of ids) out.set(id, names);
    } else if (o.data !== null && /\/Subtype\s*\/Form\b/.test(o.dict)) {
      const names = fontsOf(entry(o.dict, 'Resources', byId));
      if (names) out.set(o.id, names);
    }
  }
  return out;
}

const TEXT_OPS = /\/([\w+.-]+)\s+[\d.]+\s+Tf|(\[(?:\((?:\\.|[^\\)])*\)|<[0-9A-Fa-f\s]*>|[^\]()<])*\])\s*TJ|(\((?:\\.|[^\\)])*\)|<[0-9A-Fa-f\s]*>)\s*(?:Tj|'|")|T\*|[-\d.]+\s+[-\d.]+\s+T[dD]|(?:[-\d.]+\s+){6}Tm/g;

export async function pdfText(bytes: Uint8Array): Promise<string> {
  try {
    const bin = toBinary(bytes);
    const objects = readObjects(bin);
    const byId = new Map(objects.map((o) => [o.id, o]));
    // Protected with an empty user password ("permissions only"): open it as any viewer would.
    const enc = encryptionOf(bin, (id) => byId.get(id)?.dict);
    if (enc) {
      const crypt = await openEncrypted(enc.dict, enc.id0);
      if (!crypt) return '';
      for (const o of objects) o.crypt = crypt;
    }
    await expandObjectStreams(objects, byId);

    const fontMaps = new Map<string, CMap | null>();
    const cache = new Map<string, CMap | null>();
    for (const o of objects) {
      const ref = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(o.dict)?.[1];
      const target = ref ? byId.get(ref) : undefined;
      if (!ref || !target) continue;
      if (!cache.has(ref)) cache.set(ref, await readCMap(target));
      fontMaps.set(o.id, cache.get(ref) ?? null);
    }
    const byName = new Map<string, CMap>();
    for (const o of objects) {
      for (const q of o.dict.matchAll(/\/([\w+.-]+)\s+(\d+)\s+\d+\s+R/g)) {
        const cm = fontMaps.get(q[2]);
        if (cm && !byName.has(q[1])) byName.set(q[1], cm);
      }
    }

    const perStream = fontsByStream(objects, byId, fontMaps);

    const lines: string[] = [];
    for (const o of objects) {
      if (lines.length > 6000 || o.data === null) continue;
      const t = await decode(o);
      if (!t || !t.includes('BT')) continue;
      const names = perStream.get(o.id);
      for (const block of t.match(/BT[\s\S]*?ET/g) ?? []) {
        let line = '';
        let cmap: CMap | null = null;
        for (const q of block.matchAll(TEXT_OPS)) {
          if (q[1]) cmap = names?.get(q[1]) ?? byName.get(q[1]) ?? null;
          else if (q[2]) {
            for (const e of q[2].matchAll(/\((?:\\.|[^\\)])*\)|<[0-9A-Fa-f\s]*>|-?\d+(?:\.\d+)?/g)) {
              line += /^[(<]/.test(e[0]) ? show(e[0], cmap) : parseFloat(e[0]) < -200 ? ' ' : '';
            }
          } else if (q[3]) line += show(q[3], cmap) + ' ';
          else line += '\n';
        }
        // A line in a font we could not map comes out as control characters: leave it out rather than guess.
        const junk = (line.match(/[\u0000-\u0008\u000b-\u001f\ufffd]/g) ?? []).length;
        if (junk <= line.length * 0.05) lines.push(line);
      }
    }
    const text = lines.join('\n').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    // Letters, numbers, spaces and punctuation in any language. Garbage from unmapped fonts is mostly other symbols.
    const readable = (text.match(/[\p{L}\p{N}\p{P}\s£$€]/gu) ?? []).length / Math.max(text.length, 1);
    return text.length > 60 && readable > 0.85 ? text.slice(0, MAX_TEXT) : '';
  } catch {
    return '';
  }
}
