import type { LocalLinter } from 'harper.js';

export type GrammarIssue = {
  section: string;
  line: string;
  original: string;
  replacement: string | null;
  message: string;
  kind: string;
  start: number;
  end: number;
};
export type GrammarReview = {
  engine: 'Harper 3.2.0';
  status: 'checked' | 'unsupported';
  checkedLines: number;
  issues: GrammarIssue[];
  corrections: Array<{ original: string; corrected: string }>;
};

const HEADINGS = new Set(['summary', 'professional summary', 'profile', 'objective', 'experience', 'work experience', 'professional experience', 'employment', 'skills', 'technical skills', 'technologies', 'tooling', 'education', 'academic', 'academic background', 'projects', 'personal projects', 'certifications', 'languages', 'achievements', 'volunteer', 'volunteer experience']);
const PROSE = new Set(['summary', 'professional summary', 'profile', 'objective', 'experience', 'work experience', 'professional experience', 'employment', 'projects', 'personal projects', 'achievements', 'volunteer', 'volunteer experience', 'skills', 'technical skills', 'technologies', 'tooling']);
const ERROR_KINDS = new Set(['Agreement', 'BoundaryError', 'Capitalization', 'Grammar', 'Miscellaneous', 'Nonstandard', 'Punctuation', 'Repetition', 'Spelling', 'Typo', 'Usage', 'WordOrder']);
const TECH_TERMS = ['SQL', 'NoSQL', 'Python', 'Java', 'JavaScript', 'TypeScript', 'React', 'Node.js', 'NodeJS', 'Next.js', 'Vue.js', 'C++', 'C#', '.NET', 'ASP.NET', 'AWS', 'Azure', 'GCP', 'HTML', 'CSS', 'Git', 'GitHub', 'GitLab', 'Docker', 'Kubernetes', 'PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'GraphQL', 'REST', 'API', 'CI/CD', 'Figma', 'Jira', 'CRM', 'ERP', 'SaaS', 'KPI', 'Excel', 'Tableau', 'Power BI', 'Salesforce', 'SAP', 'Workday', 'GAAP', 'IFRS', 'SEO', 'SEM', 'Scrum', 'DevOps', 'B2B', 'B2C'];
let linterPromise: Promise<LocalLinter> | undefined;
let queue: Promise<unknown> = Promise.resolve();
const cache = new Map<string, GrammarReview>();

async function getLinter() {
  linterPromise ??= (async () => {
    const harper = await import('harper.js');
    // Harper's file-URL loader is not portable on Windows Node. The inlined
    // binary is Node-only; browsers load the separate, cacheable WASM asset.
    const nodeBinaryModule = 'harper.js/binaryInlined';
    const binary = typeof process !== 'undefined' && process.versions?.node
      ? (await import(/* @vite-ignore */ nodeBinaryModule) as typeof import('harper.js/binaryInlined')).binaryInlined
      : (await import('harper.js/binary')).binary;
    const runtimeBinary = harper.createBinaryModuleFromUrl(String(binary.url), binary.glueFlavor);
    const linter = new harper.LocalLinter({ binary: runtimeBinary, dialect: harper.Dialect.Indian });
    await linter.setup();
    return linter;
  })().catch((error) => { linterPromise = undefined; throw error; });
  return linterPromise;
}

function collectLines(text: string) {
  let section = '';
  const names = new Set<string>();
  const lines: Array<{ section: string; text: string; spellingOnly: boolean }> = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^Custom section:/i.test(line)) { section = 'custom'; continue; }
    const heading = line.toLowerCase().replace(/:$/, '');
    if (HEADINGS.has(heading)) { section = heading; continue; }
    if (/^(?:Name|Role):/i.test(line)) {
      for (const word of line.replace(/^[^:]+:/, '').match(/[\p{L}][\p{L}'-]+/gu) ?? []) if (/^\p{Lu}/u.test(word)) names.add(word.toLowerCase());
    }
    if (!line || (!PROSE.has(section) && section !== 'custom') || /^(?:Role|Dates):/i.test(line)) continue;
    const experience = /experience|employment/.test(section);
    if (experience && !/^(?:[-*•]|\d+[.)])\s/.test(line) && (!/[.!?]$/.test(line) || /\b(?:19|20)\d{2}\b/.test(line))) continue;
    lines.push({ section, text: line.replace(/^(?:[-*•]\s*|\d+[.)]\s+)/, ''), spellingOnly: /skills|technologies|tooling/.test(section) });
  }
  return { lines, names };
}

function indices(text: string, start: number, end: number, original: string) {
  if (text.slice(start, end) === original) return { start, end };
  const scalarOffsets = [0];
  for (const character of text) scalarOffsets.push(scalarOffsets[scalarOffsets.length - 1] + character.length);
  const converted = { start: scalarOffsets[start], end: scalarOffsets[end] };
  return text.slice(converted.start, converted.end) === original ? converted : null;
}

function protectedSpelling(text: string, start: number, end: number, original: string, names: Set<string>) {
  if (names.has(original.toLowerCase()) || /^[A-Z\d+#]{2,}$/.test(original) || /[a-z][A-Z]/.test(original)) return true;
  return TECH_TERMS.some((term) => {
    let offset = text.toLowerCase().indexOf(term.toLowerCase());
    while (offset >= 0) {
      if (offset <= start && offset + term.length >= end) return true;
      offset = text.toLowerCase().indexOf(term.toLowerCase(), offset + 1);
    }
    return false;
  });
}

function sameNumbers(before: string, after: string) {
  return JSON.stringify(before.match(/\d+(?:[.,]\d+)*(?:%|\+)?/g) ?? []) === JSON.stringify(after.match(/\d+(?:[.,]\d+)*(?:%|\+)?/g) ?? []);
}

export async function proofreadResume(text: string): Promise<GrammarReview> {
  const previous = cache.get(text);
  if (previous) return previous;
  const operation = queue.then(async () => {
    const existing = cache.get(text);
    if (existing) return existing;
    const { lines, names } = collectLines(text);
    const prose = lines.map((line) => line.text).join('\n');
    const letters = prose.match(/\p{L}/gu) ?? [];
    const latin = prose.match(/\p{Script=Latin}/gu) ?? [];
    if (letters.length > 10 && latin.length / letters.length < 0.7) return { engine: 'Harper 3.2.0' as const, status: 'unsupported' as const, checkedLines: 0, issues: [], corrections: [] };
    const linter = await getLinter();
    const issues: GrammarIssue[] = [];
    const corrections: GrammarReview['corrections'] = [];
    for (const line of lines) {
      const lints = await linter.lint(line.text, { language: 'plaintext' });
      const edits: Array<{ start: number; end: number; replacement: string }> = [];
      for (const lint of lints) {
        try {
          const kind = lint.lint_kind();
          if (!ERROR_KINDS.has(kind) || (line.spellingOnly && kind !== 'Spelling' && kind !== 'Typo')) continue;
          const original = lint.get_problem_text();
          const span = lint.span();
          const location = indices(line.text, span.start, span.end, original);
          span.free();
          if (!location || (kind === 'Spelling' && protectedSpelling(line.text, location.start, location.end, original, names))) continue;
          const suggestions = lint.suggestions();
          let replacement: string | null = null;
          if (suggestions.length) {
            const suggestion = suggestions[0];
            replacement = suggestion.kind() === 2 ? original + suggestion.get_replacement_text() : suggestion.get_replacement_text();
            if (!sameNumbers(original, replacement)) replacement = null;
          }
          for (const suggestion of suggestions) suggestion.free();
          issues.push({ section: line.section, line: line.text, original, replacement, message: lint.message(), kind, ...location });
          if (replacement !== null && !edits.some((edit) => location.start < edit.end && location.end > edit.start)) edits.push({ ...location, replacement });
        } finally { lint.free(); }
      }
      let corrected = line.text;
      for (const edit of edits.sort((left, right) => right.start - left.start)) corrected = corrected.slice(0, edit.start) + edit.replacement + corrected.slice(edit.end);
      if (corrected !== line.text) corrections.push({ original: line.text, corrected });
    }
    const report: GrammarReview = { engine: 'Harper 3.2.0', status: 'checked', checkedLines: lines.length, issues, corrections };
    if (cache.size >= 20) cache.delete(cache.keys().next().value!);
    cache.set(text, report);
    return report;
  });
  queue = operation.catch(() => undefined);
  return operation;
}
