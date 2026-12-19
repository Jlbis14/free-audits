// Reads the text of a Word (.docx) file with no libraries: find word/document.xml in the zip, inflate it, strip the tags.

const u16 = (b: Uint8Array, at: number): number => b[at] | (b[at + 1] << 8);
const u32 = (b: Uint8Array, at: number): number => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** One file from a zip archive, found through the central directory. */
async function zipEntry(bytes: Uint8Array, name: string): Promise<Uint8Array | null> {
  // The end of central directory record sits in the last 64 KB.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (u32(bytes, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = u16(bytes, eocd + 10);
  let at = u32(bytes, eocd + 16);
  const dec = new TextDecoder();
  for (let n = 0; n < count && at + 46 <= bytes.length; n++) {
    if (u32(bytes, at) !== 0x02014b50) return null;
    const method = u16(bytes, at + 10);
    const size = u32(bytes, at + 20);
    const nameLen = u16(bytes, at + 28);
    const extraLen = u16(bytes, at + 30);
    const commentLen = u16(bytes, at + 32);
    const local = u32(bytes, at + 42);
    const entry = dec.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    if (entry === name) {
      if (u32(bytes, local) !== 0x04034b50) return null;
      const start = local + 30 + u16(bytes, local + 26) + u16(bytes, local + 28);
      const data = bytes.subarray(start, start + size);
      if (method === 0) return data;
      if (method === 8) return inflateRaw(data);
      return null;
    }
    at += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** The visible text of a .docx file, one paragraph per line. null if the file is not a Word document. */
export async function docxText(bytes: Uint8Array): Promise<string | null> {
  try {
    const xml = await zipEntry(bytes, 'word/document.xml');
    if (!xml) return null;
    const s = new TextDecoder().decode(xml);
    return s
      .replace(/<w:tab\/>/g, '\t')
      .replace(/<\/w:p>/g, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ENTITIES[e])
      .replace(/&#(\d+);/g, (_, d: string) => String.fromCharCode(Number(d)))
      .replace(/[ \t]+/g, ' ')
      .replace(/\n\s*\n+/g, '\n')
      .trim();
  } catch {
    return null;
  }
}

/**
 * The text of an Excel (.xlsx) file: its shared strings, one per line, which hold the words typed into cells (a governors'
 * register with a "Nature of interest" column) (19 Dec 2026, wave 4). null if the file is not a spreadsheet.
 */
export async function xlsxText(bytes: Uint8Array): Promise<string | null> {
  try {
    const xml = await zipEntry(bytes, 'xl/sharedStrings.xml');
    if (!xml) return null;
    const s = new TextDecoder().decode(xml);
    return s
      .replace(/<\/si>/g, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ENTITIES[e])
      .replace(/&#(\d+);/g, (_, d: string) => String.fromCharCode(Number(d)))
      .replace(/[ \t]+/g, ' ')
      .replace(/\n\s*\n+/g, '\n')
      .trim();
  } catch {
    return null;
  }
}
