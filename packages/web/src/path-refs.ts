// Local file paths named in free text, used by work-images.ts to extract images referenced in
// tool calls and progress notes without invoking Markdown parsing.

export type PathRef = {
  /** Where it is in the text: [start, end) covers the `file:` label if there was one, the path and its line. */
  start: number;
  end: number;
  /** The path as written, without the label and without the line: what the daemon is asked about and opens. */
  path: string;
  /** The words shown for it: the path and its line, as written. */
  text: string;
  line?: number;
  /** Set for a web address a plain text carries, which needs no daemon to be followed. */
  url?: string;
};

const SEG = "(?:[A-Za-z0-9_.@+%\\-]|(?<!\\.[A-Za-z][A-Za-z0-9]{0,7})(?![A-Za-z0-9])[\\p{L}\\p{M}\\p{N}])+";
const LINE = String.raw`(?::(\d{1,7})(?::(\d{1,5}))?(?:[-–]\d{1,7})?|#L(\d{1,7})(?:-L?\d{1,7})?)?`;
const PATH = String.raw`((?:file://[ \t\n]*|file:[ \t\n]*)?)(~(?:/${SEG})+/?|/${SEG}(?:/${SEG})+/?|[A-Za-z0-9_.@\-]+(?:/${SEG})+\.[A-Za-z][A-Za-z0-9]{0,7})${LINE}`;
const TEXT = new RegExp(String.raw`(?<![A-Za-z0-9_/:.\-~])${PATH}(?![A-Za-z0-9_/\-])`, 'gu');

/** The paths in a text, in order, at most `limit`. */
export function findPathRefs(text: string, limit = 40): PathRef[] {
  const out: PathRef[] = [];
  for (const m of text.matchAll(TEXT)) {
    const label = m[1] ?? '';
    const ref = fromMatch(m, m.index! + label.length, label);
    if (ref) out.push(ref);
  }
  return out.slice(0, limit);
}

function fromMatch(m: RegExpMatchArray, at: number, label: string): PathRef | undefined {
  let path = m[2]!;
  const hasLine = m[0].length !== label.length + path.length;
  if (!hasLine) path = path.replace(/(?<=[^./])\.+$/, '');
  if (!path || path === '~' || path === '/' || /^~?\/+$/.test(path)) return undefined;
  const end = at + (hasLine ? m[0].length - label.length : path.length);
  if (label.startsWith('file://')) {
    try { path = decodeURIComponent(path); } catch { /* not encoded after all */ }
  }
  const num = (s?: string) => (s ? Number(s) : undefined);
  const line = num(m[3] ?? m[5]);
  return { start: at - label.length, end, path, text: m[0].slice(label.length, label.length + (end - at)), line: line || undefined };
}
