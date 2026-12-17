// Pure, shared ATS content analysis. Used by the API and the browser fallback.
// Overall content quality and optional job keyword coverage are independent.
// Category scores use graded evidence, not a section-presence checklist.
// See docs/ats-scoring-methodology.md for primary sources and limitations.
export type AtsQualityCategory = 'impact' | 'brevity' | 'style' | 'structure';
export type AtsQualityCheck = {
  id: string;
  category: AtsQualityCategory;
  label: string;
  score: number;
  passed: boolean;
  detail: string;
  affectedLines: string[];
};
export type AtsAnalysis = {
  analysisVersion: 'content-v2';
  mode: 'job-match' | 'resume-check';
  score: number;
  keywordMatchScore: number | null;
  checks: AtsQualityCheck[];
  breakdown: Array<{ category: AtsQualityCategory; label: string; score: number; weight: number }>;
  matchedKeywords: string[];
  missingKeywords: string[];
  strengths: string[];
  improvements: string[];
};

export type ResumeImproveResult = {
  improvedSummary: string;
  improvedBullets: string[];
  keywordSuggestions: string[];
  atsTips: string[];
};

const STOP_WORDS = new Set(('a an and are as at be by for from has have in is it of on or that the to was were will with you your our their this these those must should can not looking look seeking hiring need needs required requires requirements preferred experience experienced expertise knowledge skills candidate role job senior junior manager responsibilities qualifications ability strong excellent proficiency proficient including using years year work team us we').split(' '));
const ALIASES: Record<string, string> = {
  js: 'javascript', ts: 'typescript', golang: 'go', reactjs: 'react', 'react.js': 'react',
  nodejs: 'node.js', node: 'node.js', 'node.js': 'node.js', 'c++': 'c++', 'c#': 'c#',
  apis: 'api', kpis: 'kpi', roadmapping: 'roadmap', roadmaps: 'roadmap',
  stakeholders: 'stakeholder', tests: 'testing', test: 'testing',
};
const KNOWN_KEYWORDS = ('SQL|Python|Java|JavaScript|TypeScript|React|Node.js|C++|C#|.NET|R|Go|AWS|Azure|GCP|HTML|CSS|Git|Docker|Kubernetes|PostgreSQL|MySQL|MongoDB|Redis|GraphQL|REST API|API|CI/CD|Figma|Jira|CRM|ERP|SaaS|KPI|Excel|Tableau|Power BI|Salesforce|SAP|Workday|GAAP|IFRS|SEO|SEM|Agile|Scrum|Experimentation|Analytics|Product Analytics|Product Strategy|Product Management|Roadmap Ownership|Stakeholder Management|Project Management|Data Analysis|Data Analytics|Machine Learning|Deep Learning|Natural Language Processing|Customer Service|Customer Support|Financial Reporting|Financial Analysis|Budget Management|Risk Management|Talent Acquisition|Business Analysis|Quality Assurance|Supply Chain|Digital Marketing|Content Marketing|User Research|User Experience|Software Development|Unit Testing|Integration Testing|Communication|Leadership|Accounting|Bookkeeping|Recruitment|Nursing|Patient Care|Inventory Management').split('|');

export const cleanAtsBullet = (line: string): string => line.replace(/^\s*(?:[-*•]\s*|\d+[.)]\s+)/, '').trim();

export function atsTokens(text: string): string[] {
  return (text.toLowerCase().replace(/[-–—/]/g, ' ').match(/\.?[\p{L}][\p{L}\p{N}]*(?:[.+#][\p{L}\p{N}+#]*)*/gu) ?? [])
    .map((token) => token.replace(/\.+$/, ''))
    .map((token) => ALIASES[token] ?? token);
}

export function hasAtsKeyword(text: string, keyword: string): boolean {
  const target = atsTokens(keyword);
  if (!target.length) return false;
  // Keep phrases together, and do not match Java inside JavaScript or C inside C++.
  return text.split(/[\n,;|]|[.!?](?=\s|$)/).some((part) => {
    const tokens = atsTokens(part);
    return tokens.some((_, index) => target.every((token, offset) => tokens[index + offset] === token));
  });
}

export function extractAtsKeywords(text: string, limit = Infinity): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const add = (value: string) => {
    const key = atsTokens(value).join(' ');
    if (!key || seen.has(key)) return;
    seen.add(key);
    found.push(value.trim());
  };
  KNOWN_KEYWORDS.filter((keyword) => {
    if (keyword === 'Go' && !/\b(?:Go|Golang|golang)\b/.test(text)) return false;
    if (keyword === 'R' && !/(?:^|[\s,;:(])R(?=$|[\s,;.)])/.test(text)) return false;
    return hasAtsKeyword(text, keyword);
  }).forEach(add);
  for (const part of text.split(/[,;\n•:]+|\b(?:and|or|including|using)\b/i)) {
    const cleaned = part.trim().replace(/[.!]+$/, '')
      .replace(/^.*\b(?:experience|expertise|knowledge|proficiency|proficient|skills)\s+(?:in|with|of)\s+/i, '')
      .replace(/^(?:looking|seeking|hiring)\s+(?:for\s+)?/i, '');
    const tokens = atsTokens(cleaned);
    if (!tokens.length || tokens.length > 4 || tokens.some((token) => STOP_WORDS.has(token))) continue;
    if (found.some((keyword) => hasAtsKeyword(cleaned, keyword))) continue;
    add(cleaned);
  }
  // Prefer the complete competency over its component word (Product Analytics / Analytics).
  return found.filter((keyword) => !found.some((other) => other !== keyword && hasAtsKeyword(other, keyword)))
    .slice(0, limit);
}

const SECTION_NAMES: Record<string, string> = {
  summary: 'summary', 'professional summary': 'summary', profile: 'summary', objective: 'summary',
  experience: 'experience', 'work experience': 'experience', 'professional experience': 'experience', employment: 'experience',
  skills: 'skills', 'technical skills': 'skills', technologies: 'skills', tooling: 'skills',
  education: 'education', academic: 'education', 'academic background': 'education',
  projects: 'projects', 'personal projects': 'projects', certifications: 'certifications',
  languages: 'languages', achievements: 'achievements', volunteer: 'volunteer', 'volunteer experience': 'volunteer',
};

export function parseAtsSections(text: string): Record<string, string> {
  const sections: Record<string, string[]> = { header: [] };
  let active = 'header';
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const headingText = line.toLowerCase().replace(/:$/, '');
    const heading = Object.hasOwn(SECTION_NAMES, headingText) ? SECTION_NAMES[headingText] : undefined;
    if (heading) {
      active = heading;
      sections[active] ??= [];
    } else if (line) {
      sections[active].push(line);
    }
  }
  return Object.fromEntries(Object.entries(sections).map(([key, lines]) => [key, lines.join('\n')]));
}

const ACTION_VERB = /^(?:built|build|creat(?:ed|e)|design(?:ed)?|develop(?:ed)?|deliver(?:ed)?|drove|drive|improv(?:ed|e)|implement(?:ed)?|launch(?:ed)?|led|lead|manag(?:ed|e)|optimiz(?:ed|e)|reduc(?:ed|e)|scal(?:ed|e)|streamlin(?:ed|e)|increas(?:ed|e)|collaborat(?:ed|e)|analy[sz](?:ed|e)|support(?:ed)?|coordinat(?:ed|e)|resolv(?:ed|e)|maintain(?:ed)?|automate(?:d)?|mentor(?:ed)?|achiev(?:ed|e)|train(?:ed)?|assist(?:ed)?|organiz(?:ed|e)|wrote|write|test(?:ed)?|spearhead(?:ed)?|conduct(?:ed)?|establish(?:ed)?|generat(?:ed|e)|negotiat(?:ed|e)|won|grew|saved?|cut|negotiat(?:ed|e)|direct(?:ed)?|supervis(?:ed|e)|facilitat(?:ed|e)|research(?:ed)?|plan(?:ned)?|evaluat(?:ed|e))\b/i;
const BULLET_MARKER = /^(?:[-*•]|\d+[.)])\s/;
const WEAK_START = /^(?:responsible for|duties include(?:d)?|tasked with|worked on|helped|involved in|assisted with)\b/i;
const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
const isContribution = (line: string) => !/^(?:Role|Dates):/i.test(line) && (BULLET_MARKER.test(line) || WEAK_START.test(line) || (ACTION_VERB.test(line) && wordCount(line) >= 5));

function achievementLines(sections: Record<string, string>): string[] {
  return ['experience', 'projects', 'achievements', 'volunteer'].flatMap((key) => (sections[key] ?? '').split('\n'))
    .filter(isContribution)
    .map(cleanAtsBullet)
    .filter((line) => atsTokens(line).length >= 2 && !/^(?:\w+\s+)?\d{4}\s*[-–]/.test(line));
}

function metricValues(text: string): string[] {
  return text.match(/(?:[$₹€£]\s*)?\b\d+(?:[,.]\d+)*(?:\s?(?:%|\+|[kKmMbB]\b))?/g) ?? [];
}

function hasAchievementMetric(text: string): boolean {
  const evidence = text
    .replace(/https?:\/\/\S+|\S+@\S+\.\S+/gi, '')
    .replace(/\b(?:React|Node(?:\.js)?|Java|Python|Angular|Vue(?:\.js)?|HTML|CSS|Windows|Ubuntu|SQL Server|\.NET)\s*v?\d+(?:\.\d+)*/gi, '');
  return /(?:[$₹€£]\s*\d|\d[\d,.]*\s*(?:%|percent\b|[kmbx]\b|million\b|billion\b|thousand\b|lakh\b|crore\b)|\d[\d,.]*\+?\s+(?:(?:major|active|daily|monthly|annual|new|technical|concurrent|business|enterprise)\s+){0,2}(?:users?|customers?|clients?|teams?|people|employees?|engineers?|students?|patients?|projects?|features?|offices?|reports?|tickets?|requests?|hours?|minutes?|seconds?|days?|weeks?|months?|transactions?|records?|applications?|countries|locations?|accounts?|attendees|participants|products?|tools?|services?|pipelines?|percent)\b)/i.test(evidence);
}

export function atsWritingEvidence(resumeText: string) {
  const lines = achievementLines(parseAtsSections(resumeText));
  return {
    metricCount: lines.filter(hasAchievementMetric).length,
    actionCount: lines.filter((line) => ACTION_VERB.test(line)).length,
    lineCount: lines.length,
  };
}

// The categories follow published resume-review criteria. These local weights
// and thresholds are explicit estimates, not Resume Worded's private model.
const QUALITY_CATEGORIES = [
  { category: 'impact' as const, label: 'Impact', weight: 40 },
  { category: 'brevity' as const, label: 'Brevity', weight: 25 },
  { category: 'style' as const, label: 'Style', weight: 20 },
  { category: 'structure' as const, label: 'Structure', weight: 15 },
];
const percentage = (part: number, total: number) => total ? Math.max(0, Math.min(100, Math.round(part / total * 100))) : 0;
const rangeScore = (count: number, minimum: number, maximum: number) => !count ? 0 : count < minimum ? percentage(count, minimum) : count > maximum ? percentage(maximum, count) : 100;
const hasContactPhone = (header: string) => {
  const value = /^Phone:[ \t]*(.*)$/im.exec(header)?.[1] ?? header;
  return (value.match(/\+?\d[\d ()-]{5,}\d/g) ?? []).some((candidate) => {
    const digits = candidate.replace(/\D/g, '').length;
    return digits >= 7 && digits <= 15;
  });
};

function experienceEntries(text: string) {
  const entries: Array<{ title: string; dates: string; lines: string[] }> = [];
  let metadata: string[] = [];
  for (const line of text.split('\n').map((value) => value.trim()).filter(Boolean)) {
    if (isContribution(line)) {
      if (metadata.length || !entries.length) {
        entries.push({ title: metadata.filter((value) => !/\b(?:19|20)\d{2}\b/.test(value)).join(' '), dates: metadata.filter((value) => /\b(?:19|20)\d{2}\b/.test(value)).join(' '), lines: [] });
        metadata = [];
      }
      entries[entries.length - 1].lines.push(cleanAtsBullet(line));
    } else {
      metadata.push(line);
    }
  }
  if (metadata.length) entries.push({ title: metadata.filter((line) => !/\b(?:19|20)\d{2}\b/.test(line)).join(' '), dates: metadata.filter((line) => /\b(?:19|20)\d{2}\b/.test(line)).join(' '), lines: [] });
  return entries;
}

function analyzeResumeQuality(resumeText: string, sections: Record<string, string>) {
  const lines = achievementLines(sections);
  const content = Object.entries(sections).filter(([key]) => key !== 'header').map(([, value]) => value).join('\n');
  const hasContent = atsTokens(content).length > 0;
  const entries = experienceEntries(sections.experience ?? '');
  const { actionCount, metricCount } = atsWritingEvidence(resumeText);
  const checks: AtsQualityCheck[] = [];
  const add = (category: AtsQualityCategory, id: string, label: string, score: number, detail: string, affectedLines: string[] = []) => {
    const normalized = Math.max(0, Math.min(100, Math.round(hasContent ? score : 0)));
    checks.push({ id, category, label, score: normalized, passed: normalized >= 80, detail, affectedLines: affectedLines.slice(0, 3) });
  };
  const outcomes = /\b(?:reduc(?:ed|e|ing)|increas(?:ed|e|ing)|improv(?:ed|e|ing)|sav(?:ed|e|ing)|grew|growth|cut|accelerat(?:ed|e)|boost(?:ed)?|rais(?:ed|e)|achiev(?:ed|e)|generat(?:ed|e)|resolv(?:ed|e)|eliminat(?:ed|e)|enabl(?:ed|e|ing)|result(?:ed|ing)?|conversion|retention|adoption|revenue|latency|efficiency)\b/i;
  const unquantified = lines.filter((line) => !hasAchievementMetric(line));
  const weakActions = lines.filter((line) => !ACTION_VERB.test(line));
  const noOutcome = lines.filter((line) => !outcomes.test(line));
  add('impact', 'actions', 'Action-oriented achievements', percentage(actionCount, lines.length), `${actionCount}/${lines.length} contribution statements start with a clear action verb.`, weakActions);
  add('impact', 'metrics', 'Quantified evidence across achievements', percentage(metricCount, Math.max(lines.length * 0.6, 1)), `${metricCount}/${lines.length} contribution statements include meaningful numbers. Aim to quantify most statements where accurate; dates and software versions do not count.`, unquantified);
  add('impact', 'outcomes', 'Results rather than duties', percentage(lines.length - noOutcome.length, lines.length), `${lines.length - noOutcome.length}/${lines.length} statements describe a result or outcome. Explain what changed because of your work.`, noOutcome);
  const sparse = lines.filter((line) => wordCount(line) < 8);
  add('impact', 'specificity', 'Specific contribution details', percentage(lines.length - sparse.length, lines.length), `${sparse.length} statement(s) are too brief to explain your contribution, method, or scope.`, sparse);
  const starters = lines.filter((line) => ACTION_VERB.test(line)).map((line) => atsTokens(line)[0]);
  const uniqueStarters = new Set(starters).size;
  add('impact', 'verb-variety', 'Varied action verbs', percentage(uniqueStarters, starters.length), `${uniqueStarters} distinct opening verbs across ${starters.length} action statements. Repeated openings can hide distinct accomplishments.`, lines.filter((line, index) => starters.includes(atsTokens(line)[0]) && lines.slice(0, index).some((other) => atsTokens(other)[0] === atsTokens(line)[0])));

  const title = /^Title:[ \t]*(.*)$/im.exec(sections.header ?? '')?.[1] ?? '';
  const years = Number(/\b(\d{1,2})\+?\s+years?\b/i.exec(sections.summary ?? '')?.[1] ?? 0);
  const senior = years >= 5 || /\b(?:senior|lead|director|head|principal|chief)\b/i.test(title);
  const student = !entries.some((entry) => entry.lines.length);
  const minimumWords = senior ? 450 : student ? 250 : 350;
  const maximumWords = senior ? 1100 : 900;
  const skillEntries = (sections.skills ?? '').split(/[,;\n]/).map((value) => atsTokens(value).join(' ')).filter(Boolean);
  const skills = [...new Set(skillEntries)];
  const totalWords = wordCount(Object.entries(sections).filter(([key]) => key !== 'header').map(([key, value]) => key === 'skills' ? skills.join(', ') : value).join('\n'));
  add('brevity', 'resume-length', 'Resume depth and length', rangeScore(totalWords, minimumWords, maximumWords), `${totalWords} content words. The local guideline for ${senior ? 'experienced' : student ? 'project-led' : 'early-career'} resumes is ${minimumWords}–${maximumWords}; add relevant evidence instead of filler.`);
  const bulletScores = lines.map((line) => rangeScore(wordCount(line), 10, 30));
  add('brevity', 'bullet-length', 'Concise, informative statements', bulletScores.length ? bulletScores.reduce((sum, value) => sum + value, 0) / bulletScores.length : 0, 'Aim for focused contribution statements around 10–30 words; avoid fragments and dense paragraphs.', lines.filter((line) => wordCount(line) < 10 || wordCount(line) > 30));
  const depthEntries = [...entries.map((entry) => entry.lines), ...(sections.projects ? [achievementLines({ projects: sections.projects })] : [])];
  add('brevity', 'entry-depth', 'Detail for each role or project section', depthEntries.length ? depthEntries.reduce((sum, values) => sum + rangeScore(values.length, 3, 8), 0) / depthEntries.length : 0, 'Give each role or project section enough evidence to assess your work. A local guideline is 3–8 distinct contributions; existing facts are never automatically truncated.');
  if (sections.summary) add('brevity', 'summary-length', 'Focused professional summary', rangeScore(wordCount(sections.summary), 20, 80), `${wordCount(sections.summary)} summary words. Keep it concise and specific about your focus, skills, and evidence.`, wordCount(sections.summary) < 20 || wordCount(sections.summary) > 80 ? [sections.summary] : []);
  const filler = /\b(?:very|really|various|several|successfully|in order to|a variety of|a number of)\b/i;
  const fillerLines = lines.filter((line) => filler.test(line));
  add('brevity', 'filler', 'Useful detail without filler', percentage(lines.length - fillerLines.length, lines.length), `${fillerLines.length} statement(s) contain filler that can be replaced with specific information.`, fillerLines);

  const weak = lines.filter((line) => WEAK_START.test(line));
  add('style', 'active-language', 'Direct, active wording', percentage(lines.length - weak.length, lines.length), `${weak.length} statement(s) lead with duties or vague participation rather than your contribution.`, weak);
  const buzzwords = /\b(?:results[- ]driven|detail[- ]oriented|hard[- ]working|team player|go[- ]getter|dynamic professional|synergy|passionate professional)\b/i;
  const prose = [sections.summary ?? '', ...lines].filter(Boolean);
  const cliches = prose.filter((line) => buzzwords.test(line));
  add('style', 'buzzwords', 'Evidence instead of generic claims', percentage(prose.length - cliches.length, prose.length), `${cliches.length} passage(s) contain generic claims. Replace them with verifiable skills or examples.`, cliches);
  const pronouns = prose.filter((line) => /\b(?:I|me|my|mine|we|our|ours)\b/i.test(line));
  add('style', 'pronouns', 'Professional resume wording', percentage(prose.length - pronouns.length, prose.length), `${pronouns.length} passage(s) use personal pronouns. Direct resume statements are usually clearer.`, pronouns);
  const duplicateLines: string[] = [];
  const seen: Set<string>[] = [];
  for (const line of lines) {
    const tokens = new Set([...atsTokens(line).filter((token) => !STOP_WORDS.has(token)), ...metricValues(line)]);
    const duplicate = seen.some((other) => {
      const overlap = [...tokens].filter((token) => other.has(token)).length;
      return tokens.size > 0 && overlap / new Set([...tokens, ...other]).size >= 0.85;
    });
    if (duplicate) duplicateLines.push(line);
    seen.push(tokens);
  }
  add('style', 'repetition', 'Distinct achievement statements', percentage(lines.length - duplicateLines.length, lines.length), `${duplicateLines.length} statement(s) repeat or closely duplicate another statement.`, duplicateLines);
  add('style', 'skill-repetition', 'Skills without repeated stuffing', percentage(skills.length, skillEntries.length), `${skillEntries.length - skills.length} duplicate skill entries. Repetition earns no extra credit.`);
  const punctuated = lines.filter((line) => /[.!?]$/.test(line)).length;
  add('style', 'punctuation', 'Consistent statement punctuation', percentage(Math.max(punctuated, lines.length - punctuated), lines.length), 'Use a consistent punctuation style across contribution statements.');
  const placeholders = /\b(?:your name|your job title|lorem ipsum|todo|tbd|insert (?:number|metric|text)|add (?:details|experience) here)\b|\[(?:insert|add|metric|number)[^\]]*\]/i;
  const unfinished = [sections.header ?? '', content].filter((value) => placeholders.test(value));
  add('style', 'placeholders', 'No unfinished placeholder content', unfinished.length ? 0 : 100, unfinished.length ? 'Replace unfinished placeholders with your real information.' : 'No common placeholder text was detected.', unfinished.map((value) => value.split('\n').find((line) => placeholders.test(line)) ?? ''));

  const name = /^Name:[ \t]*(.*)$/im.exec(sections.header ?? '')?.[1]?.trim() ?? '';
  const email = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(sections.header ?? '');
  const phone = hasContactPhone(sections.header ?? '');
  add('structure', 'contact', 'Identifiable contact information', percentage(Number(Boolean(name) && !placeholders.test(name)) + Number(email) + Number(phone), 3), 'Include your name, a valid email address, and a phone number.');
  const core = [entries.some((entry) => entry.lines.length) || Boolean(sections.projects && achievementLines({ projects: sections.projects }).length), Boolean(atsTokens(sections.education ?? '').length), Boolean(atsTokens(sections.skills ?? '').length)];
  add('structure', 'sections', 'Populated core resume sections', percentage(core.filter(Boolean).length, core.length), 'Include substantive Experience or Projects, Education, and Skills sections. Empty headings and job titles alone are insufficient.');
  if (entries.length) {
    const month = /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b|\b\d{1,2}[/-](?:19|20)\d{2}\b/i;
    const entryScores = entries.map((entry) => (entry.title ? 50 : 0) + (entry.dates ? month.test(entry.dates) ? 50 : 25 : 0));
    add('structure', 'role-dates', 'Clear role titles and timelines', entryScores.reduce((sum, value) => sum + value, 0) / entryScores.length, 'Give each employer a clear role title and consistent month/year dates. Year-only dates provide less detail.', entries.filter((entry, index) => entryScores[index] < 100).map((entry) => [entry.title, entry.dates].filter(Boolean).join(' | ')));
    const starts = entries.map((entry) => Number(entry.dates.match(/\b(?:19|20)\d{2}\b/)?.[0] ?? 0));
    const invalidRanges = entries.filter((entry, index) => {
      const years = entry.dates.match(/\b(?:19|20)\d{2}\b/g)?.map(Number) ?? [];
      return !years.length || (years.length > 1 && years[0] > years[years.length - 1]) || (index > 0 && starts[index] > starts[index - 1]);
    });
    add('structure', 'date-order', 'Chronological role dates', percentage(entries.length - invalidRanges.length, entries.length), `${invalidRanges.length} role(s) have missing, reversed, or out-of-order year ranges. List recent roles first and keep start dates before end dates.`, invalidRanges.map((entry) => [entry.title, entry.dates].filter(Boolean).join(' | ')));
  }
  add('structure', 'skills', 'Specific skills and tools', percentage(skills.length, 3), `${skills.length} distinct skill entries. Include specific tools and competencies you actually have.`);
  add('structure', 'education', 'Useful education details', rangeScore(wordCount(sections.education ?? ''), 5, 100), 'Include enough education detail to identify the qualification and institution.');

  const breakdown = QUALITY_CATEGORIES.map((category) => {
    const values = checks.filter((check) => check.category === category.category);
    return { ...category, score: values.length ? Math.floor(values.reduce((sum, check) => sum + check.score, 0) / values.length) : 0 };
  });
  const score = Math.floor(breakdown.reduce((sum, category) => sum + category.score * category.weight / 100, 0));
  const priorities = [...checks].filter((check) => check.score < 80).sort((left, right) => {
    const weight = (check: AtsQualityCheck) => QUALITY_CATEGORIES.find((category) => category.category === check.category)!.weight;
    return (100 - right.score) * weight(right) - (100 - left.score) * weight(left);
  });
  return { score, checks, breakdown, strengths: checks.filter((check) => check.passed).slice(0, 5).map((check) => check.label), improvements: priorities.map((check) => check.detail) };
}

export function analyzeAtsScore(resumeText: string, jobDescription = ''): AtsAnalysis {
  const sections = parseAtsSections(resumeText);
  const keywords = extractAtsKeywords(jobDescription);
  const content = Object.entries(sections).filter(([key]) => key !== 'header').map(([, value]) => value).join('\n');
  const searchable = Object.keys(sections).length > 1 || /^(?:Name|Title|Email):/m.test(resumeText) ? content : resumeText;
  const matchedKeywords = keywords.filter((keyword) => hasAtsKeyword(searchable, keyword));
  const missingKeywords = keywords.filter((keyword) => !hasAtsKeyword(searchable, keyword));
  const quality = analyzeResumeQuality(resumeText, sections);
  const improvements = [...quality.improvements];
  if (missingKeywords.length) improvements.unshift('Review missing role keywords: ' + missingKeywords.slice(0, 8).join(', ') + '. Include only skills you actually have.');
  const tokens = atsTokens(searchable);
  const excessive = keywords.some((keyword) => {
    const target = atsTokens(keyword);
    return tokens.filter((_, index) => target.every((word, offset) => tokens[index + offset] === word)).length > 5;
  });
  if (excessive) improvements.push('Reduce excessive repetition of the same keywords.');
  return {
    analysisVersion: 'content-v2',
    mode: keywords.length ? 'job-match' : 'resume-check',
    ...quality,
    keywordMatchScore: keywords.length ? percentage(matchedKeywords.length, keywords.length) : null,
    matchedKeywords,
    missingKeywords,
    improvements,
  };
}

export function buildFallbackResumeImprovements(resumeText: string, jobDescription = ''): ResumeImproveResult {
  const sections = parseAtsSections(resumeText);
  // The builder sends only the first experience to the writing assistant.
  // Preserve every existing bullet; do not create accomplishments or skills.
  const firstBullets: string[] = [];
  for (const line of (sections.experience ?? '').split('\n').map((line) => line.trim()).filter(Boolean)) {
    if (/^(?:[-*•]|\d+[.)])\s*/.test(line)) firstBullets.push(line);
    else if (firstBullets.length) break;
  }
  const improvedBullets = firstBullets.map(cleanAtsBullet)
    .map((line) => line.replace(/^responsible for\s+(managing|developing|supporting|maintaining|coordinating|testing)\b/i,
      (_, verb: string) => ({ managing: 'Managed', developing: 'Developed', supporting: 'Supported', maintaining: 'Maintained', coordinating: 'Coordinated', testing: 'Tested' })[verb.toLowerCase()]!));
  return {
    improvedSummary: sections.summary ?? '',
    improvedBullets,
    keywordSuggestions: analyzeAtsScore(resumeText, jobDescription).missingKeywords,
    atsTips: ['Review suggested wording against your actual experience.', 'Add verified outcomes and metrics where available.', 'Include target job skills only when they accurately describe your qualifications.'],
  };
}

// Rewrites must retain source facts. Keep a conservative fallback if an AI
// response drops evidence, changes metrics, or invents new numerical claims.
export function preservesResumeEvidence(original: string, candidate: string): boolean {
  const originalMetrics = metricValues(original);
  const candidateMetrics = metricValues(candidate);
  if (originalMetrics.some((value) => !candidateMetrics.includes(value)) || candidateMetrics.some((value) => !originalMetrics.includes(value))) return false;
  const words = new Set(atsTokens(candidate));
  const evidence = original.replace(/^responsible for\s+/i, '')
    .replace(/^(?:managing|developing|supporting|maintaining|coordinating|testing)\s+/i, '');
  const facts = atsTokens(evidence).filter((word) => !STOP_WORDS.has(word) && word.length > 1 && !ACTION_VERB.test(word));
  return !facts.length || facts.filter((word) => words.has(word)).length / facts.length >= 0.8;
}

export function sanitizeResumeImprovements(resumeText: string, suggestion: ResumeImproveResult, jobDescription = ''): ResumeImproveResult {
  const fallback = buildFallbackResumeImprovements(resumeText, jobDescription);
  const source = fallback.improvedBullets;
  const proposed = suggestion.improvedBullets.map(cleanAtsBullet).filter(Boolean);
  // Require a one-to-one rewrite. Never mix another employer's bullets or truncate.
  const improvedBullets = proposed.length === source.length
    ? source.map((line, index) => preservesResumeEvidence(line, proposed[index]) ? proposed[index] : line)
    : source;
  const improvedSummary = suggestion.improvedSummary.trim();
  const sourceSkills = extractAtsKeywords(resumeText);
  const addedSkills = extractAtsKeywords([improvedSummary, ...proposed].join('\n')).filter((keyword) => !sourceSkills.some((sourceKeyword) => hasAtsKeyword(sourceKeyword, keyword)) && !hasAtsKeyword(resumeText, keyword));
  return {
    ...suggestion,
    improvedSummary: improvedSummary && fallback.improvedSummary && !addedSkills.length && preservesResumeEvidence(fallback.improvedSummary, improvedSummary) ? improvedSummary : fallback.improvedSummary,
    improvedBullets: addedSkills.length ? source : improvedBullets,
  };
}
