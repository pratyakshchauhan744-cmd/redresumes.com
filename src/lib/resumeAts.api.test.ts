import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyzeAtsScore, buildFallbackResumeImprovements } from './resumeAts';

vi.mock('../../backend/src/config/env.js', () => ({ env: { OPENAI_API_KEY: 'test-key', GEMINI_API_KEY: '' } }));
vi.mock('../../backend/src/middleware/auth.js', () => ({ requireAuth: (_req: unknown, _res: unknown, next: () => void) => next() }));
import { analyzeAtsScore as apiAnalyze, improveResumeWithGemini } from '../../backend/src/modules/ai/service';
import aiRoutes from '../../backend/src/modules/ai/routes';
import { checkAtsResume } from '../../backend/src/modules/ai/atsLanguage';

const resumeText = 'Name: Candidate\nSummary\nEngineer building SQL reporting tools.\nExperience\nEngineer - Acme\n2022 - Present\n- Responsible for managing SQL reports for 12 teams.\n- Reduced processing time by 30%.\nSkills\nSQL, Python\nEducation\nB.Tech 2020';
const jobDescription = 'We need SQL, Python and Kubernetes for data analytics and software development.';
const response = (value: unknown) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(value) } }] }), { status: 200 });
afterEach(() => { vi.unstubAllGlobals(); });

describe('ATS API and browser parity', () => {
  it('exports the exact same scorer on the backend and frontend', () => {
    expect(apiAnalyze).toBe(analyzeAtsScore);
    expect(apiAnalyze(resumeText, jobDescription)).toEqual(analyzeAtsScore(resumeText, jobDescription));
  });
  it('accepts an omitted or short JD through the actual ATS route', async () => {
    const handler = (aiRoutes as any).stack.find((layer: any) => layer.route?.path === '/ats-score').route.stack[0].handle;
    for (const body of [{ resumeText }, { resumeText, jobDescription: '  ' }, { resumeText, jobDescription: 'SQL' }]) {
      const json = vi.fn();
      const next = vi.fn();
      await handler({ body }, { json }, next);
      expect(next).not.toHaveBeenCalled();
      expect(json).toHaveBeenCalledWith(await checkAtsResume(resumeText, body.jobDescription));
    }
  }, 15000);
  it('uses identical readiness rules in the backend and browser without a JD', () => {
    const result = apiAnalyze(resumeText);
    expect(result.mode).toBe('resume-check');
    expect(result).toEqual(analyzeAtsScore(resumeText));
    expect(result.score).toBeGreaterThan(0);
  });
  it('retains original content when the model invents skills or truncates bullets', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ improvedSummary: 'Kubernetes expert with 10+ years of experience.', improvedBullets: ['Delivered 50% improvement.'], keywordSuggestions: ['Kubernetes'], atsTips: [] })));
    const result = await improveResumeWithGemini({ resumeText, jobDescription });
    expect(result.improvedSummary).toBe('Engineer building SQL reporting tools.');
    expect(result.improvedBullets).toEqual(['Managed SQL reports for 12 teams.', 'Reduced processing time by 30%.']);
  });
  it('uses the same conservative fallback on malformed model JSON', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: 'not json' } }] }), { status: 200 })));
    expect(await improveResumeWithGemini({ resumeText, jobDescription })).toEqual(buildFallbackResumeImprovements(resumeText, jobDescription));
  });
  it('accepts a faithful rewrite and instructs the model to preserve all bullets', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ improvedSummary: 'Engineer building SQL reporting tools.', improvedBullets: ['Managed SQL reports for 12 teams.', 'Reduced processing time by 30%.'], keywordSuggestions: [], atsTips: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await improveResumeWithGemini({ resumeText, jobDescription });
    expect(result.improvedBullets[0]).toBe('Managed SQL reports for 12 teams.');
    const prompt = JSON.parse(fetchMock.mock.calls[0][1].body).messages[0].content;
    expect(prompt).toContain('exactly one bullet per existing bullet');
    expect(prompt).toContain('Never invent experience');
  });
});
