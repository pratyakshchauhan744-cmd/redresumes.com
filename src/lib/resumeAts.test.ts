import { describe, expect, it } from 'vitest';
import { analyzeAtsScore, buildAtsResumeText, buildFallbackResumeImprovements, planAtsRewrite, sanitizeResumeImprovements, type AtsResume } from './resumeAts';
import { cleanAtsBullet, extractAtsKeywords, hasAtsKeyword, preservesResumeEvidence } from '../../backend/src/modules/ai/ats';

const jd = 'Looking for a Senior Product Manager with experience in product analytics, SQL, roadmap ownership, stakeholder management, and experimentation.';
const resume: AtsResume = {
  fullName: 'Alex Morgan', jobTitle: 'Product Manager', email: 'alex@example.com', phone: '9876543210', location: 'Delhi', profileLink: '',
  summary: 'Product leader with 8+ years building digital products and improving conversion using SQL and product analytics.',
  experiences: [
    { title: 'Product Manager - Acme', dates: 'Jan 2022 - Present', bullets: 'Led product roadmap for 2 B2B tools, improving activation by 21%.\nCollaborated with engineering to launch 6 major features.\nReduced onboarding friction, cutting support tickets by 34%.\nBuilt SQL reports for product analytics.\nManaged stakeholder management workshops.\nDelivered experimentation results for roadmap ownership.' },
    { title: 'Analyst - Other Employer', dates: '2020 - 2022', bullets: 'Built a dashboard for 12 teams.\nReduced reporting time by 40%.' },
  ],
  skills: ['Product Analytics', 'SQL', 'Stakeholder Management'], education: 'B.Tech - NIT - 2020', projects: ['Built a React dashboard for 4 users.'],
  certifications: [], languages: [], achievements: [], volunteer: [], customSections: [],
};
const score = (value: AtsResume) => analyzeAtsScore(buildAtsResumeText(value), jd);
const suggestions = (overrides = {}) => ({ improvedSummary: resume.summary, improvedBullets: resume.experiences[0].bullets.split('\n'), keywordSuggestions: [], atsTips: [], ...overrides });

describe('shared ATS content scoring', () => {
  it('is deterministic and uses one matched/missing keyword set', () => {
    const result = score(resume);
    expect(score(resume)).toEqual(result);
    expect([...result.matchedKeywords, ...result.missingKeywords].sort()).toEqual(extractAtsKeywords(jd).sort());
    expect(result.score).toBeGreaterThan(70);
    expect(result.keywordMatchScore).toBe(Math.round(100 * result.matchedKeywords.length / (result.matchedKeywords.length + result.missingKeywords.length)));
    expect(result.score).toBeLessThan(100);
  });
  it('keeps writing quality separate from job keyword matching', () => {
    const basic = analyzeAtsScore('Summary\nSQL and Python engineer\nSkills\nSQL, Python', 'Required skills: SQL, Python, Kubernetes.');
    const detailed = analyzeAtsScore('Summary\nSQL and Python engineer\nExperience\n- Built SQL reports for 12 teams.\n- Reduced Python processing latency by 30%.\nSkills\nSQL, Python\nEducation\nB.Tech\nPhone: 9876543210', 'Required skills: SQL, Python, Kubernetes.');
    expect(basic.keywordMatchScore).toBe(67);
    expect(detailed.keywordMatchScore).toBe(67);
    expect(detailed.score).toBeGreaterThan(basic.score);
    expect(detailed.strengths).not.toEqual(basic.strengths);
  });
  it('includes all extracted requirements rather than silently limiting the denominator', () => {
    const result = analyzeAtsScore('Skills\nSQL', 'SQL, Python, Java, JavaScript, TypeScript, React, Node.js, C++, C#, .NET, R, Go, AWS, Azure, GCP, HTML, CSS, Git, Docker, Kubernetes, PostgreSQL, MySQL, MongoDB, Redis, GraphQL, Figma, Jira, CRM, ERP, SaaS, Excel, Tableau');
    expect(result.matchedKeywords.length + result.missingKeywords.length).toBeGreaterThan(24);
    expect(result.keywordMatchScore).toBeLessThan(5);
  });
  it('does not give empty resumes an artificial 48% floor', () => {
    expect(analyzeAtsScore('', jd).score).toBe(0);
    const blank = { ...resume, summary: '', experiences: [], skills: [], education: '', projects: [] };
    expect(score(blank).score).toBe(0);
  });
  it('does not credit empty headings as complete sections', () => {
    const empty = analyzeAtsScore('Summary\nExperience\nEducation\nSkills', jd);
    expect(empty.score).toBe(0);
    expect(empty.strengths).not.toContain('Core sections contain resume content.');
  });
  it('does not match Java inside JavaScript, or SQL inside PostgreSQL', () => {
    expect(hasAtsKeyword('JavaScript PostgreSQL', 'Java')).toBe(false);
    expect(hasAtsKeyword('JavaScript PostgreSQL', 'SQL')).toBe(false);
  });
  it('preserves short and punctuated technology names and normalizes aliases', () => {
    for (const term of ['C++', 'C#', '.NET', 'R', 'Go', 'AWS', 'CSS']) expect(extractAtsKeywords(`Required skills: ${term}`)).toContain(term);
    expect(hasAtsKeyword('NodeJS React.js APIs', 'Node.js')).toBe(true);
    expect(hasAtsKeyword('NodeJS React.js APIs', 'React')).toBe(true);
    expect(hasAtsKeyword('NodeJS React.js APIs', 'API')).toBe(true);
    expect(hasAtsKeyword('C++', 'C#')).toBe(false);
  });
  it('matches complete phrases in context rather than scattered words', () => {
    expect(hasAtsKeyword('Managed product launches. Reviewed analytics reports.', 'Product Analytics')).toBe(false);
    expect(hasAtsKeyword('Used product analytics to improve adoption.', 'Product Analytics')).toBe(true);
    expect(hasAtsKeyword('Built a product. Analytics supported reporting.', 'Product Analytics')).toBe(false);
  });
  it('does not mistake ordinary go or R&D text for programming requirements', () => {
    expect(extractAtsKeywords('We go above and beyond for R&D teams.')).not.toContain('Go');
    expect(extractAtsKeywords('We go above and beyond for R&D teams.')).not.toContain('R');
    expect(hasAtsKeyword('Golang engineer', 'Go')).toBe(true);
  });
  it('preserves decimal metrics when normalizing bullets', () => {
    expect(cleanAtsBullet('1.5 million users')).toBe('1.5 million users');
    expect(cleanAtsBullet('1. Delivered 1.5 million users.')).toBe('Delivered 1.5 million users.');
    expect(buildFallbackResumeImprovements('Experience\n- Delivered 1.5 million users.', jd).improvedBullets).toEqual(['Delivered 1.5 million users.']);
  });
  it('ignores phone numbers and education dates as impact evidence', () => {
    const result = analyzeAtsScore('Name: Alex\nPhone: 9876543210\nExperience\nEngineer\n2020 - 2024\n- Built customer reporting tools.\nEducation\nB.Tech 2018 - 2022', jd);
    expect(result.checks.find((check) => check.id === 'metrics')?.score).toBe(0);
  });
  it('recognizes plain, numbered and Unicode bullet achievements consistently', () => {
    const text = 'Summary\nSQL engineer\nExperience\nMARKERBuilt SQL dashboards for 12 teams.\nSkills\nSQL, Python';
    const values = ['', '- ', '* ', '• ', '1. '].map((marker) => analyzeAtsScore(text.replace('MARKER', marker), jd));
    expect(new Set(values.map((value) => value.score)).size).toBe(1);
    values.forEach((value) => expect(value.checks.find((check) => check.id === 'metrics')?.score).toBe(100));
  });
  it('allows projects to provide experience evidence for students', () => {
    const value = { ...resume, experiences: [] };
    expect(score(value).checks.find((check) => check.id === 'sections')?.passed).toBe(true);
  });
  it('does not punish adding one truthful missing skill to a short resume', () => {
    const value = { ...resume, summary: 'Product leader', experiences: [], projects: [], skills: ['SQL'] };
    expect(score({ ...value, skills: [...value.skills, 'Experimentation'] }).score).toBeGreaterThanOrEqual(score(value).score);
  });
  it('flags excessive repeats without rewarding repeated coverage', () => {
    const text = 'Summary\nSQL engineer\nSkills\nSQL';
    const result = analyzeAtsScore(text + ', SQL'.repeat(30), jd);
    expect(result.keywordMatchScore).toBe(analyzeAtsScore(text, jd).keywordMatchScore);
    expect(result.score).toBeLessThanOrEqual(analyzeAtsScore(text, jd).score);
    expect(result.improvements).toContain('Reduce excessive repetition of the same keywords.');
  });
  it('does not silently use a default job description for an empty target', () => {
    const result = analyzeAtsScore(buildAtsResumeText(resume), '');
    expect(result.matchedKeywords).toEqual([]);
    expect(result.missingKeywords).toEqual([]);
    expect(result.mode).toBe('resume-check');
    expect(result.score).toBeGreaterThan(0);
    expect(result.score).toBeLessThan(100);
    expect(result.keywordMatchScore).toBeNull();
    expect(result.checks.length).toBeGreaterThan(20);
  });
  it('accepts omitted or whitespace-only job descriptions for general resume checks', () => {
    const text = buildAtsResumeText(resume);
    expect(analyzeAtsScore(text)).toEqual(analyzeAtsScore(text, '   \n '));
    expect(analyzeAtsScore(text).mode).toBe('resume-check');
    expect(analyzeAtsScore('').score).toBe(0);
  });
  it('explains the overall score using graded categories and identifies missing information', () => {
    const result = analyzeAtsScore('Summary\nSQL developer\nSkills\nSQL');
    expect(result.score).toBeLessThan(30);
    expect(result.score).toBe(Math.floor(result.breakdown.reduce((sum, item) => sum + item.score * item.weight / 100, 0)));
    expect(result.improvements.join(' ')).toContain('email');
    expect(result.improvements.join(' ')).toContain('Experience or Projects');
    expect(result.improvements.join(' ')).not.toContain('job description');
  });
  it('accepts a short job target without the previous character limit', () => {
    const result = analyzeAtsScore(buildAtsResumeText(resume), 'SQL');
    expect(result.mode).toBe('job-match');
    expect(result.keywordMatchScore).toBe(100);
    expect(result.score).toBeLessThan(100);
  });
  it('counts student projects as contributions without inventing work experience', () => {
    const result = analyzeAtsScore(buildAtsResumeText({ ...resume, experiences: [] }));
    expect(result.checks?.find((check) => check.id === 'sections')?.passed).toBe(true);
    expect(result.checks?.find((check) => check.id === 'metrics')?.passed).toBe(true);
  });
  it('flags repeated achievement statements in a general resume review', () => {
    const result = analyzeAtsScore('Experience\n- Built SQL reports for 12 teams.\n- Built SQL reports for 12 teams.');
    expect(result.checks?.find((check) => check.id === 'repetition')?.passed).toBe(false);
    expect(result.checks.find((check) => check.id === 'repetition')?.affectedLines).toContain('Built SQL reports for 12 teams.');
  });
});

describe('overall resume quality regression cases', () => {
  it('shows an independent overall score even when every job keyword matches', () => {
    const text = buildAtsResumeText(resume);
    const general = analyzeAtsScore(text);
    const matched = analyzeAtsScore(text, 'SQL');
    const unrelated = analyzeAtsScore(text, 'Nursing, Patient Care');
    expect(matched.keywordMatchScore).toBe(100);
    expect(unrelated.keywordMatchScore).toBe(0);
    expect(matched.score).toBe(general.score);
    expect(unrelated.score).toBe(general.score);
    expect(matched.score).toBeLessThan(100);
    expect(matched.breakdown.map((item) => item.category)).toEqual(['impact', 'brevity', 'style', 'structure']);
  });
  it('does not give a sparse resume 100 simply because the basic fields exist', () => {
    const sparse = { ...resume, summary: 'Experienced professional.', experiences: [{ title: 'Engineer - Acme', dates: '2022 - Present', bullets: 'Built tools for 2 teams.' }], skills: ['SQL', 'Python', 'React'], projects: [], achievements: [] };
    const result = analyzeAtsScore(buildAtsResumeText(sparse));
    expect(result.score).toBeLessThan(80);
    expect(result.checks.find((check) => check.id === 'resume-length')?.score).toBeLessThan(50);
    expect(result.checks.find((check) => check.id === 'entry-depth')?.score).toBeLessThan(50);
    expect(result.checks.find((check) => check.id === 'bullet-length')?.affectedLines).toContain('Built tools for 2 teams.');
  });
  it('grades measurable evidence across all bullets rather than passing on one number', () => {
    const oneMetric = analyzeAtsScore('Experience\n- Reduced ticket volume by 20% using a redesigned help center.\n- Built customer reporting dashboards using SQL and Python for stakeholders.\n- Created event processing pipelines and documented the operational support workflow.');
    const allMetrics = analyzeAtsScore('Experience\n- Reduced ticket volume by 20% using a redesigned help center.\n- Built customer reporting dashboards using SQL and Python for 12 teams.\n- Created event processing pipelines and reduced operational support time by 40%.');
    expect(oneMetric.checks.find((check) => check.id === 'metrics')?.score).toBeLessThan(100);
    expect(allMetrics.checks.find((check) => check.id === 'metrics')?.score).toBe(100);
    expect(allMetrics.score).toBeGreaterThan(oneMetric.score);
  });
  it('does not treat software versions, dates or contact details as achievement metrics', () => {
    const result = analyzeAtsScore('Name: Test Candidate\nPhone: 9876543210\nExperience\nEngineer\n2022 - 2025\n- Built a React 18 application using Node.js 20 in 2024.\n- Developed Python 3.12 scripts for internal reporting.');
    expect(result.checks.find((check) => check.id === 'metrics')?.score).toBe(0);
    expect(analyzeAtsScore('Experience\n- Generated $2024 in additional revenue.').checks.find((check) => check.id === 'metrics')?.score).toBe(100);
  });
  it('counts weak unmarked statements instead of silently excluding them', () => {
    const result = analyzeAtsScore('Experience\nEngineer - Acme\n2022 - Present\nResponsible for managing reporting processes for the internal operations team.');
    expect(result.checks.find((check) => check.id === 'actions')?.score).toBe(0);
    expect(result.checks.find((check) => check.id === 'active-language')?.affectedLines).toContain('Responsible for managing reporting processes for the internal operations team.');
  });
  it('does not mistake a role title beginning with Lead for an accomplishment', () => {
    const value = { ...resume, experiences: [{ title: 'Lead Software Engineer - Acme Inc', dates: '2022 - Present', bullets: '' }], projects: [], achievements: [] };
    expect(analyzeAtsScore(buildAtsResumeText(value)).checks.find((check) => check.id === 'actions')?.score).toBe(0);
  });
  it('finds generic claims, personal pronouns, duplicates and unfinished placeholders on their lines', () => {
    const result = analyzeAtsScore('Name: Your Name\nSummary\nI am a results-driven team player and a dynamic professional.\nExperience\n- Responsible for managing SQL reports for 12 teams.\n- Responsible for managing SQL reports for 12 teams.\nSkills\nSQL, Python, React');
    for (const id of ['buzzwords', 'pronouns', 'repetition', 'placeholders']) {
      const check = result.checks.find((check) => check.id === id)!;
      expect(check.score).toBeLessThan(80);
      expect(check.affectedLines.length).toBeGreaterThan(0);
    }
  });
  it('does not award extra score for stuffing the same skill repeatedly', () => {
    const original = analyzeAtsScore(buildAtsResumeText(resume), 'SQL');
    const stuffed = analyzeAtsScore(buildAtsResumeText({ ...resume, skills: [...resume.skills, ...Array(40).fill('SQL')] }), 'SQL');
    expect(stuffed.keywordMatchScore).toBe(original.keywordMatchScore);
    expect(stuffed.score).toBeLessThanOrEqual(original.score);
    expect(stuffed.checks.find((check) => check.id === 'skill-repetition')?.score).toBeLessThan(80);
  });
  it('does not credit the next header field as a missing candidate name', () => {
    const text = buildAtsResumeText({ ...resume, fullName: '' });
    expect(analyzeAtsScore(text).checks.find((check) => check.id === 'contact')?.score).toBeLessThan(100);
  });
  it('flags reversed or out-of-order work dates', () => {
    const result = analyzeAtsScore(buildAtsResumeText({ ...resume, experiences: [{ ...resume.experiences[0], dates: 'Jan 2024 - Dec 2022' }, { ...resume.experiences[1], dates: 'Jan 2025 - Present' }] }));
    expect(result.checks.find((check) => check.id === 'date-order')?.score).toBeLessThan(100);
    expect(result.checks.find((check) => check.id === 'date-order')?.affectedLines.length).toBeGreaterThan(0);
  });
  it('does not credit spaces between two digits as a valid phone number', () => {
    const result = analyzeAtsScore(buildAtsResumeText({ ...resume, phone: '1        2' }));
    expect(result.checks.find((check) => check.id === 'contact')?.score).toBeLessThan(100);
  });
  it('reports a reproducible weighted breakdown without arbitrary score caps', () => {
    const result = analyzeAtsScore(buildAtsResumeText(resume));
    expect(result.breakdown.reduce((sum, item) => sum + item.weight, 0)).toBe(100);
    expect(result.score).toBe(Math.floor(result.breakdown.reduce((sum, item) => sum + item.score * item.weight / 100, 0)));
    expect(result.checks.some((check) => check.score > 0 && check.score < 100)).toBe(true);
  });
});

describe('ATS suggestion generation and safe application', () => {
  it('serializes only the target employer for suggestions, retaining all six bullets', () => {
    const text = buildAtsResumeText(resume, true);
    expect(text).toContain('Acme');
    expect(text).not.toContain('Other Employer');
    expect(buildFallbackResumeImprovements(text, jd).improvedBullets).toHaveLength(6);
  });
  it('isolates the first employer even when a full resume is sent to the fallback', () => {
    expect(buildFallbackResumeImprovements(buildAtsResumeText(resume), jd).improvedBullets).toHaveLength(6);
  });
  it('does not fabricate experience, skills or a summary when source content is empty', () => {
    const result = buildFallbackResumeImprovements('Name: Student\nSkills\nSQL', jd);
    expect(result.improvedSummary).toBe('');
    expect(result.improvedBullets).toEqual([]);
  });
  it('rejects lost metrics, invented metrics, changed units and lost source details', () => {
    expect(preservesResumeEvidence('Reduced support tickets by 34%.', 'Reduced support tickets.')).toBe(false);
    expect(preservesResumeEvidence('Reduced support tickets.', 'Reduced support tickets by 50%.')).toBe(false);
    expect(preservesResumeEvidence('Trained 20 users.', 'Trained 20% of users.')).toBe(false);
    expect(preservesResumeEvidence('Built SQL dashboards and Python ingestion pipelines.', 'Built dashboards.')).toBe(false);
  });
  it('rejects AI output that truncates existing accomplishments', () => {
    const result = sanitizeResumeImprovements(buildAtsResumeText(resume, true), suggestions({ improvedBullets: ['Led initiatives.'] }), jd);
    expect(result.improvedBullets).toHaveLength(6);
    expect(result.improvedBullets[0]).toContain('21%');
  });
  it('rejects fabricated job-description skills in AI suggestions', () => {
    const result = sanitizeResumeImprovements(buildAtsResumeText(resume, true), suggestions({ improvedSummary: resume.summary + ' Expert in Kubernetes.' }), jd);
    expect(result.improvedSummary).toBe(resume.summary);
  });
  it('preserves the real score when an unsafe summary and short bullets are proposed', () => {
    const planned = planAtsRewrite(resume, jd, suggestions({ improvedSummary: 'Results-driven professional delivering impact.', improvedBullets: ['Led cross-functional initiatives.'] }), 'full');
    expect(planned.resume).toBe(resume);
    expect(planned.analysis).toEqual(score(resume));
  });
  it('keeps other employers and all original metrics unchanged', () => {
    const result = buildFallbackResumeImprovements(buildAtsResumeText(resume, true), jd);
    const planned = planAtsRewrite(resume, jd, result, 'full');
    expect(planned.resume.experiences[1]).toEqual(resume.experiences[1]);
    expect(planned.resume.experiences[0].bullets).toContain('34%');
    expect(planned.analysis.score).toBeGreaterThanOrEqual(score(resume).score);
  });
  it('rejects a factual rewrite that weakens existing action statements', () => {
    const proposed = resume.experiences[0].bullets.split('\n').map((line) => `Responsible for the work: ${line}`);
    const planned = planAtsRewrite(resume, jd, suggestions({ improvedBullets: proposed }), 'bullets');
    expect(planned.changed).toBe(false);
    expect(planned.analysis.score).toBe(score(resume).score);
  });
  it('is idempotent when applying the same fallback and checking again', () => {
    const suggestion = buildFallbackResumeImprovements(buildAtsResumeText(resume, true), jd);
    const once = planAtsRewrite(resume, jd, suggestion, 'full');
    const twice = planAtsRewrite(once.resume, jd, suggestion, 'full');
    expect(once.changed).toBe(false);
    expect(twice.changed).toBe(false);
    expect(twice.analysis).toEqual(score(resume));
  });
  it('improves a supported weak action phrase without adding claims or losing facts', () => {
    const value = { ...resume, experiences: [{ ...resume.experiences[0], bullets: 'Responsible for managing SQL reports for 12 teams.' }] };
    const suggestion = buildFallbackResumeImprovements(buildAtsResumeText(value, true), jd);
    expect(suggestion.improvedBullets).toEqual(['Managed SQL reports for 12 teams.']);
    const planned = planAtsRewrite(value, jd, suggestion, 'bullets');
    expect(planned.changed).toBe(true);
    expect(planned.analysis.score).toBeGreaterThanOrEqual(score(value).score);
    expect(planned.analysis.keywordMatchScore).toBe(score(value).keywordMatchScore);
    expect(analyzeAtsScore(buildAtsResumeText(planned.resume), jd)).toEqual(planned.analysis);
  });
  it('applies fixes without a job description and recalculates readiness consistently', () => {
    const value = { ...resume, experiences: [{ ...resume.experiences[0], bullets: 'Responsible for managing SQL reports for 12 teams.' }] };
    const before = analyzeAtsScore(buildAtsResumeText(value));
    const suggestion = buildFallbackResumeImprovements(buildAtsResumeText(value, true));
    const planned = planAtsRewrite(value, '', suggestion, 'full');
    expect(planned.changed).toBe(true);
    expect(planned.analysis.mode).toBe('resume-check');
    expect(planned.analysis.score).toBeGreaterThan(before.score);
    expect(planned.resume.experiences[0].bullets).toContain('12 teams');
    expect(analyzeAtsScore(buildAtsResumeText(planned.resume))).toEqual(planned.analysis);
  });
});
