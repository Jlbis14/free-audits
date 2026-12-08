const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export const esc = (v: unknown): string => String(v ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

export class Raw {
  constructor(readonly value: string) {}
}

export const raw = (s: string): Raw => new Raw(s);

/** Tagged template that escapes every value unless it is wrapped with raw() or is a list of Raw values. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): Raw {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < values.length) {
      const v = values[i];
      out += Array.isArray(v) ? v.map((x) => (x instanceof Raw ? x.value : esc(x))).join('') : v instanceof Raw ? v.value : esc(v);
    }
  });
  return new Raw(out);
}
