import { typeDef, type Specs } from './itemTypes.ts';

/** Lowercase alphanumeric words: "Core i7-11700F" -> core, i7, 11700f. */
export function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/**
 * The words a comp can be found by: description, manufacturer, model, text/select specs, plus
 * synthetic words for numbers with units ("8gb", "3200mhz") and true booleans (their label words).
 */
export function searchWords(c: { kind: string; description: string; manufacturer: string; model: string; specs: Specs }): Set<string> {
  const out = new Set<string>(words(`${c.description} ${c.manufacturer} ${c.model}`));
  const def = typeDef(c.kind);
  for (const [key, v] of Object.entries(c.specs)) {
    const f = def?.fields.find((x) => x.key === key);
    if (typeof v === 'string') words(v).forEach((w) => out.add(w));
    else if (typeof v === 'number') {
      out.add(String(v));
      if (f?.unit) out.add(`${v}${f.unit.toLowerCase()}`);
    } else if (v === true && f) words(f.label).forEach((w) => out.add(w));
  }
  return out;
}

export interface TextQuery { include: string[][]; exclude: string[] }

/**
 * "RTX 4060 Ti -oem" -> must contain rtx, 4060, ti and must not contain oem.
 * A term like "i7-11700F" is several words that must all be present. Whole words only, so
 * "4060" does not match "4060ti" and "ti" does not match "edition".
 */
export function parseTextQuery(q: string): TextQuery {
  const include: string[][] = [];
  const exclude: string[] = [];
  for (const term of q.trim().split(/\s+/).filter(Boolean)) {
    if (term.length > 1 && term.startsWith('-')) exclude.push(...words(term.slice(1)));
    else { const w = words(term); if (w.length) include.push(w); }
  }
  return { include, exclude };
}

export function matchesText(wordSet: Set<string>, q: TextQuery): boolean {
  return q.include.every((term) => term.every((w) => wordSet.has(w))) && !q.exclude.some((w) => wordSet.has(w));
}
