import { describe, expect, it } from 'vitest';
import { checkAtsResume, buildAtsResumeText, fixResumeGrammar, planCheckedAtsRewrite, type AtsResume } from './resumeAts';
import { proofreadResume } from '../../backend/src/modules/ai/proofreading';
import { __internal } from './backendApi';

const resume: AtsResume = {
  fullName: 'Akash Kumar', jobTitle: 'Software Engineer', email: 'akash@example.com', phone: '9876543210', location: 'Delhi', profileLink: '',
  summary: 'I have experience in project management and I am an experienced developer.',
  experiences: [
    { title: 'Engineer - Zorblet', dates: 'Jan 2022 - Present', bullets: 'Built the SQL pipelines in Python and Node.js for 12 teams.\nReduced support tickets by 30% through improved reporting.' },
    { title: 'Developer - Acme', dates: 'Jan 2020 - Dec 2021', bullets: 'Created an application for customers using React.\nManaged 4 teams and reduced delivery time by 20%.' },
  ],
  skills: ['SQL', 'Python', 'Node.js'], education: 'B.Tech - National Institute of Technology - 2020', projects: ['We were responsible for the project.'],
  achievements: ['Built an application for 20 users.'], volunteer: ['She has five years of experience.'], certifications: [], languages: [],
  customSections: [{ id: 'custom-1', title: 'Additional work', lines: ['I have experience managing the project.'] }],
};

describe('real Harper grammar checking and ATS scoring', () => {
  it('lowers the score when a grammatical error is introduced into otherwise identical text', async () => {
    const good = await checkAtsResume(buildAtsResumeText(resume), 'SQL, Python');
    const bad = await checkAtsResume(buildAtsResumeText({ ...resume, summary: resume.summary.replace('I have', 'I has') }), 'SQL, Python');
    expect(good.grammar.status).toBe('checked');
    expect(bad.grammar.issues.some((issue) => issue.kind === 'Agreement' && issue.original === 'has')).toBe(true);
    expect(bad.score).toBeLessThan(good.score);
    expect(bad.keywordMatchScore).toBe(good.keywordMatchScore);
    expect(bad.checks.find((check) => check.id === 'grammar-spelling')?.passed).toBe(false);
  }, 15000);

  it('detects and corrects grammar and spelling in every employer and prose section', async () => {
    const bad: AtsResume = {
      ...resume, summary: 'I has experience in project managment and I am a experienced developer.',
      experiences: resume.experiences.map((entry) => ({ ...entry, bullets: entry.bullets.replace('Built the SQL', 'Built the the SQL').replace('Created an application', 'Created a application') })),
      projects: ['We was responsible for the the project.'], achievements: ['Built a application for 20 users.'],
      volunteer: ['She have five years of experience.'], customSections: [{ ...resume.customSections[0], lines: ['I has experience managing the project.'] }],
    };
    const before = await checkAtsResume(buildAtsResumeText(bad));
    expect(before.grammar.issues.length).toBeGreaterThan(6);
    const result = await fixResumeGrammar(bad);
    expect(result.changed).toBe(true);
    expect(result.analysis.grammar.issues).toEqual([]);
    expect(result.analysis.score).toBeGreaterThan(before.score);
    expect(result.resume.summary).toBe(resume.summary);
    expect(result.resume.experiences).toEqual(resume.experiences);
    expect(result.resume.projects).toEqual(resume.projects);
    expect(result.resume.achievements).toEqual(resume.achievements);
    expect(result.resume.volunteer).toEqual(resume.volunteer);
    expect(result.resume.customSections).toEqual(resume.customSections);
    expect(await checkAtsResume(buildAtsResumeText(result.resume))).toEqual(result.analysis);
    expect((await fixResumeGrammar(result.resume)).changed).toBe(false);
  }, 15000);

  it('preserves technical terms, names, dates, metrics and all original bullets', async () => {
    const bad = { ...resume, summary: 'Akash has experience at Zorblet. He is a experienced developer using Node.js and PostgreSQL.' };
    const result = await fixResumeGrammar(bad);
    expect(result.resume.summary).toContain('Akash has experience at Zorblet');
    expect(result.resume.summary).toContain('an experienced developer using Node.js and PostgreSQL');
    expect(result.resume.experiences).toEqual(resume.experiences);
    expect(result.resume.skills).toEqual(resume.skills);
    expect(result.resume.education).toBe(resume.education);
    expect(result.resume.fullName).toBe(resume.fullName);
  });

  it('handles Unicode characters before errors without corrupting the correction range', async () => {
    const report = await proofreadResume('Summary\n😀 I has project managment experience.');
    expect(report.issues.length).toBeGreaterThan(0);
    for (const issue of report.issues) expect(issue.line.slice(issue.start, issue.end)).toBe(issue.original);
    expect(report.corrections[0].corrected).toBe('😀 I have project management experience.');
  });

  it('rejects wording suggestions that would reintroduce a grammatical error after correction', async () => {
    const bad = { ...resume, summary: resume.summary.replace('I have', 'I has') };
    const planned = await planCheckedAtsRewrite(bad, '', { improvedSummary: bad.summary, improvedBullets: resume.experiences[0].bullets.split('\n') }, 'full');
    expect(planned.resume.summary).toBe(resume.summary);
    expect(planned.analysis.grammar.issues).toEqual([]);
  });

  it('keeps the empty-resume score at zero and explicitly skips unsupported scripts', async () => {
    expect((await checkAtsResume('')).score).toBe(0);
    const report = await proofreadResume('Summary\nमैं सॉफ्टवेयर विकास और परियोजना प्रबंधन में अनुभवी हूँ।');
    expect(report.status).toBe('unsupported');
    expect(report.corrections).toEqual([]);
  });

  it('parses the complete grammar-aware API result without losing issue details', async () => {
    const result = await checkAtsResume(buildAtsResumeText({ ...resume, summary: 'I has project managment experience.' }));
    expect(__internal.parseAtsScore(result)).toEqual(result);
    expect(() => __internal.parseAtsScore({ ...result, grammar: undefined })).toThrow();
    expect(() => __internal.parseAtsScore({ ...result, grammar: { ...result.grammar, issues: result.grammar.issues.map((issue) => ({ ...issue, start: -1 })) } })).toThrow();
  });
});
