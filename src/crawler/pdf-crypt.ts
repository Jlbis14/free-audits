// Opens PDFs protected with the standard security handler when the user password is empty:
// the "permissions only" protection many converters add. RC4 (40 and 128 bit), AES-128 and AES-256.
// The file is readable by anyone, so this only reads what any PDF viewer shows without a password.

const PAD = Uint8Array.from([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a
]);

// ---------- MD5 (WebCrypto has none) ----------

const S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);

export function md5(data: Uint8Array): Uint8Array {
  const len = data.length;
  const total = (((len + 8) >> 6) + 1) << 6;
  const buf = new Uint8Array(total);
  buf.set(data);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(total - 8, (len * 8) >>> 0, true);
  view.setUint32(total - 4, Math.floor((len * 8) / 2 ** 32), true);
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let off = 0; off < total; off += 64) {
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number, g: number;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * i) % 16; }
      const m = view.getUint32(off + g * 4, true);
      const t = d;
      d = c;
      c = b;
      const x = (a + f + K[i] + m) >>> 0;
      b = (b + ((x << S[i]) | (x >>> (32 - S[i])))) >>> 0;
      a = t;
    }
    a0 = (a0 + a) >>> 0; b0 = (b0 + b) >>> 0; c0 = (c0 + c) >>> 0; d0 = (d0 + d) >>> 0;
  }
  const out = new Uint8Array(16);
  const ov = new DataView(out.buffer);
  [a0, b0, c0, d0].forEach((v, i) => ov.setUint32(i * 4, v, true));
  return out;
}

export function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = new Uint8Array(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n++) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    out[n] = data[n] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

const cat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

// ---------- AES through WebCrypto ----------

const aesKey = (raw: Uint8Array, use: ('encrypt' | 'decrypt')[]): Promise<CryptoKey> => crypto.subtle.importKey('raw', raw, 'AES-CBC', false, use);

/** AES-CBC decrypt of data that carries PKCS#7 padding (PDF streams and strings). */
async function aesDecryptPadded(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, await aesKey(key, ['decrypt']), data));
}

/** AES-CBC encrypt with no padding (length a multiple of 16). */
async function aesEncryptRaw(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const out = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, await aesKey(key, ['encrypt']), data));
  return out.subarray(0, data.length);
}

/** AES-CBC decrypt with no padding: add a block that decrypts to valid padding, then drop it. */
async function aesDecryptRaw(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const last = data.subarray(data.length - 16);
  const padBlock = await aesEncryptRaw(key, last, new Uint8Array(16).fill(16));
  const plain = await aesDecryptPadded(key, iv, cat(data, padBlock));
  return plain.subarray(0, data.length);
}

const sha = async (alg: 'SHA-256' | 'SHA-384' | 'SHA-512', data: Uint8Array): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest(alg, data));

/** PDF 2.0 hash (algorithm 2.B) for revision 6, with an empty password and no user key data. */
async function hash6(input: Uint8Array): Promise<Uint8Array> {
  let k = await sha('SHA-256', input);
  for (let round = 0; ; round++) {
    const k1 = new Uint8Array(k.length * 64);
    for (let r = 0; r < 64; r++) k1.set(k, r * k.length);
    const e = await aesEncryptRaw(k.subarray(0, 16), k.subarray(16, 32), k1);
    let sum = 0;
    for (let i = 0; i < 16; i++) sum += e[i];
    k = await sha((['SHA-256', 'SHA-384', 'SHA-512'] as const)[sum % 3], e);
    if (round >= 63 && e[e.length - 1] <= round - 32) break;
    if (round > 2000) break;
  }
  return k.subarray(0, 32);
}

// ---------- Reading the encryption dictionary ----------

/** A PDF string, literal or hex, as bytes. */
function pdfString(s: string | undefined): Uint8Array {
  if (!s) return new Uint8Array();
  if (s[0] === '<') {
    const h = s.slice(1, -1).replace(/\s+/g, '');
    return Uint8Array.from({ length: h.length >> 1 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16));
  }
  const body = s.slice(1, -1);
  const out: number[] = [];
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== '\\') { out.push(c.charCodeAt(0) & 255); continue; }
    const n = body[++i];
    if (n === undefined) break;
    if (/[0-7]/.test(n)) {
      let oct = n;
      while (oct.length < 3 && /[0-7]/.test(body[i + 1] ?? '')) oct += body[++i];
      out.push(parseInt(oct, 8) & 255);
    } else if (n === '\r') { if (body[i + 1] === '\n') i++; }
    else if (n !== '\n') out.push(({ n: 10, r: 13, t: 9, b: 8, f: 12 } as Record<string, number>)[n] ?? n.charCodeAt(0));
  }
  return Uint8Array.from(out);
}

const STRING = String.raw`(\((?:\\[\s\S]|[^\\)])*\)|<[0-9A-Fa-f\s]*>)`;
const field = (dict: string, name: string): string | undefined => new RegExp(String.raw`/${name}\s*` + STRING).exec(dict)?.[1];
const num = (dict: string, name: string): number | undefined => {
  const v = new RegExp(String.raw`/${name}\s+(-?\d+)`).exec(dict)?.[1];
  return v === undefined ? undefined : Number(v);
};

export interface Decryptor {
  /** Decrypts one stream of object `id` generation `gen`. Returns null when it cannot. */
  stream(id: number, gen: number, data: Uint8Array): Promise<Uint8Array | null>;
}

/**
 * The decryptor for a protected PDF, given its encryption dictionary and the first part of its /ID.
 * Null when the file needs a real password or uses a handler other than the standard one.
 */
export async function openEncrypted(dict: string, id0: Uint8Array): Promise<Decryptor | null> {
  if (!/\/Filter\s*\/Standard\b/.test(dict)) return null;
  const v = num(dict, 'V') ?? 0;
  const r = num(dict, 'R') ?? 2;
  const o = pdfString(field(dict, 'O'));
  const u = pdfString(field(dict, 'U'));
  const cfm = /\/CFM\s*\/(\w+)/.exec(dict)?.[1] ?? (v === 5 ? 'AESV3' : v === 4 ? 'V2' : 'V2');
  const aes = cfm === 'AESV2' || cfm === 'AESV3';

  if (r >= 5) {
    // AES-256: the file key is wrapped in /UE with a key made from the user key salt.
    const ue = pdfString(field(dict, 'UE'));
    if (u.length < 48 || ue.length < 32) return null;
    const validate = u.subarray(32, 40);
    const keySalt = u.subarray(40, 48);
    const check = r === 5 ? await sha('SHA-256', validate) : await hash6(validate);
    if (!check.every((b, i) => b === u[i])) return null; // The user password is not empty.
    const kek = r === 5 ? await sha('SHA-256', keySalt) : await hash6(keySalt);
    const fileKey = await aesDecryptRaw(kek, new Uint8Array(16), ue.subarray(0, 32));
    return {
      async stream(_id, _gen, data) {
        if (data.length < 32) return null;
        try { return await aesDecryptPadded(fileKey, data.subarray(0, 16), data.subarray(16)); } catch { return null; }
      }
    };
  }

  // Revisions 2 to 4: algorithm 2 with the empty password.
  const length = r === 2 ? 5 : Math.min(16, Math.max(5, (num(dict, 'Length') ?? 40) / 8));
  const p = num(dict, 'P') ?? 0;
  const pBytes = new Uint8Array(4);
  new DataView(pBytes.buffer).setInt32(0, p, true);
  const noMeta = r >= 4 && /\/EncryptMetadata\s+false/.test(dict) ? Uint8Array.from([255, 255, 255, 255]) : new Uint8Array();
  let key = md5(cat(PAD, o.subarray(0, 32), pBytes, id0, noMeta)).subarray(0, length);
  if (r >= 3) for (let i = 0; i < 50; i++) key = md5(key).subarray(0, length);
  // Check it against /U so a real password is reported as unreadable, not as garbage.
  const ok = r === 2
    ? rc4(key, PAD).every((b, i) => b === u[i])
    : (() => {
        let x = rc4(key, md5(cat(PAD, id0)));
        for (let i = 1; i <= 19; i++) x = rc4(key.map((b) => b ^ i), x);
        return x.every((b, i) => b === u[i]);
      })();
  if (!ok) return null;
  return {
    async stream(id, gen, data) {
      const extra = Uint8Array.from([id & 255, (id >> 8) & 255, (id >> 16) & 255, gen & 255, (gen >> 8) & 255]);
      const objKey = md5(cat(key, extra, aes ? Uint8Array.from([0x73, 0x41, 0x6c, 0x54]) : new Uint8Array())).subarray(0, Math.min(16, length + 5));
      if (!aes) return rc4(objKey, data);
      if (data.length < 32) return null;
      try { return await aesDecryptPadded(objKey, data.subarray(0, 16), data.subarray(16)); } catch { return null; }
    }
  };
}

/** Finds the encryption dictionary and the file /ID in a PDF read as a binary string. */
export function encryptionOf(bin: string, objectDict: (id: string) => string | undefined): { dict: string; id0: Uint8Array } | null {
  const ref = /\/Encrypt\s+(\d+)\s+\d+\s+R/.exec(bin);
  const inline = ref ? undefined : /\/Encrypt\s*(<<[\s\S]*?>>)/.exec(bin)?.[1];
  const dict = ref ? objectDict(ref[1]) : inline;
  if (!dict) return null;
  const id = /\/ID\s*\[\s*(<[0-9A-Fa-f\s]*>|\((?:\\[\s\S]|[^\\)])*\))/.exec(bin)?.[1];
  return { dict, id0: pdfString(id) };
}
