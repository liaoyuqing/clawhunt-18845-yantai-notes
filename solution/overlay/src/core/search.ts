import type { SearchField } from './types';

export interface TokenPosition { term: string; pos: number; }
export interface FieldTokens { field: SearchField; tokens: TokenPosition[]; length: number; }

const CJK_RE = /[\u3400-\u9fff]/u;
const LATIN_RE = /[a-z0-9]/;

export function normalizeSearchText(value: string): string {
  return String(value ?? '').normalize('NFKC').toLowerCase();
}

export function tokenizeWithPositions(value: string): TokenPosition[] {
  const chars = Array.from(normalizeSearchText(value));
  const out: TokenPosition[] = [];
  let i = 0;
  while (i < chars.length) {
    const ch = chars[i];
    if (CJK_RE.test(ch)) {
      let j = i;
      while (j < chars.length && CJK_RE.test(chars[j])) j += 1;
      const run = chars.slice(i, j);
      if (run.length === 1) out.push({ term: run[0], pos: i });
      else for (let k = 0; k < run.length - 1; k += 1) out.push({ term: run[k] + run[k + 1], pos: i + k });
      i = j;
    } else if (LATIN_RE.test(ch)) {
      let j = i;
      while (j < chars.length && LATIN_RE.test(chars[j])) j += 1;
      out.push({ term: chars.slice(i, j).join(''), pos: i });
      i = j;
    } else {
      i += 1;
    }
  }
  return out;
}

export function queryTerms(value: string): string[] {
  const seen = new Set<string>();
  for (const token of tokenizeWithPositions(value)) seen.add(token.term);
  return [...seen];
}

// Notes use the same tokenizer as queries; single-character runs stay as unigrams,
// while runs of two or more CJK characters only produce adjacent bigrams.
export function indexTokens(value: string): TokenPosition[] {
  return tokenizeWithPositions(value);
}

export function tokenizeFields(note: { title: string; body: string; tags: string[] }): FieldTokens[] {
  const fields: Array<{ field: SearchField; text: string }> = [
    { field: 'title', text: note.title },
    { field: 'body', text: note.body },
    { field: 'tags', text: note.tags.join(' ') },
  ];
  return fields.map(({ field, text }) => {
    const tokens = indexTokens(text);
    return { field, tokens, length: tokens.length };
  });
}