export interface HighlightSegment { text: string; hit: boolean; }

const CJK_RE = /[\u3400-\u9fff]/u;
const LATIN_RE = /[a-z0-9]/;

function escapeRegExp(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function queryUnits(query: string): string[] {
  const chars = Array.from(String(query ?? '').normalize('NFKC').toLowerCase());
  const units: string[] = [];
  const seen = new Set<string>();
  let i = 0;
  while (i < chars.length) {
    const ch = chars[i];
    if (CJK_RE.test(ch)) {
      let j = i; while (j < chars.length && CJK_RE.test(chars[j])) j += 1;
      const unit = chars.slice(i, j).join(''); if (!seen.has(unit)) { seen.add(unit); units.push(unit); }
      i = j;
    } else if (LATIN_RE.test(ch)) {
      let j = i; while (j < chars.length && LATIN_RE.test(chars[j])) j += 1;
      const unit = chars.slice(i, j).join(''); if (!seen.has(unit)) { seen.add(unit); units.push(unit); }
      i = j;
    } else i += 1;
  }
  return units;
}

export function highlightUnits(query: string, text: string): string[] {
  const haystack = String(text ?? '').normalize('NFKC').toLowerCase();
  const chosen: string[] = [];
  for (const unit of queryUnits(query)) {
    if (haystack.includes(unit)) { chosen.push(unit); continue; }
    if (CJK_RE.test(unit[0]) && Array.from(unit).length > 2) {
      const chars = Array.from(unit);
      for (let i = 0; i < chars.length - 1; i += 1) {
        const bigram = chars[i] + chars[i + 1];
        if (haystack.includes(bigram) && !chosen.includes(bigram)) chosen.push(bigram);
      }
    }
  }
  return chosen.sort((a, b) => b.length - a.length);
}

export function highlightSegments(text: string, query: string): HighlightSegment[] {
  const source = String(text ?? '');
  const units = highlightUnits(query, source);
  if (units.length === 0 || !source) return source ? [{ text: source, hit: false }] : [];
  const re = new RegExp(units.map(escapeRegExp).join('|'), 'giu');
  const segments: HighlightSegment[] = [];
  let last = 0;
  for (const match of source.matchAll(re)) {
    const index = match.index ?? 0;
    if (index > last) segments.push({ text: source.slice(last, index), hit: false });
    if (match[0]) segments.push({ text: match[0], hit: true });
    last = index + match[0].length;
  }
  if (last < source.length) segments.push({ text: source.slice(last), hit: false });
  return segments.length ? segments : [{ text: source, hit: false }];
}
