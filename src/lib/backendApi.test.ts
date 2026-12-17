import { afterEach, describe, expect, it, vi } from 'vitest';
import { __internal, backendApi, isAbortError, mapBackendJobToUiJob, resolveApiBaseUrl } from './backendApi';
import { analyzeAtsScore } from './resumeAts';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('backendApi runtime parsers', () => {
  it('parses valid auth response and defaults credits to 0 for new user', () => {
    const parsed = __internal.parseAuthResponse({
      accessToken: 'token',
      user: { id: 'u1', name: 'Alex', email: 'alex@example.com', role: 'candidate' }
    });
    expect(parsed.user.email).toBe('alex@example.com');
    expect(parsed.user.credits).toBe(0);
  });

  it('preserves existing credits in auth response', () => {
    const parsed = __internal.parseAuthResponse({
      accessToken: 'token',
      user: { id: 'u1', name: 'Alex', email: 'alex@example.com', role: 'candidate', credits: 15 }
    });
    expect(parsed.user.credits).toBe(15);
  });

  it('throws for invalid auth response', () => {
    expect(() => __internal.parseAuthResponse({})).toThrow();
  });

  it('parses valid ATS response', () => {
    const parsed = __internal.parseAtsScore({
      score: 80,
      matchedKeywords: ['sql'],
      missingKeywords: ['python'],
      strengths: ['good'],
      improvements: ['add metrics']
    });
    expect(parsed.score).toBe(80);
  });
  it('rejects invalid ATS score ranges instead of displaying them', () => {
    for (const score of [-1, 101, Infinity, NaN]) {
      expect(() => __internal.parseAtsScore({ score, matchedKeywords: [], missingKeywords: [], strengths: [], improvements: [] })).toThrow();
    }
  });
  it('preserves general readiness mode and its checklist', () => {
    const parsed = __internal.parseAtsScore({ mode: 'resume-check', score: 50, checks: [{ id: 'skills', label: 'Skills present', passed: true }, { id: 'education', label: 'Education present', passed: false }], matchedKeywords: [], missingKeywords: [], strengths: [], improvements: [] });
    expect(parsed.mode).toBe('resume-check');
    expect(parsed.checks?.[1].passed).toBe(false);
  });
  it('rejects readiness results without valid checklist data', () => {
    for (const checks of [undefined, [], [{ id: 'skills', label: 'Skills', passed: 'yes' }]]) {
      expect(() => __internal.parseAtsScore({ mode: 'resume-check', score: 50, checks, matchedKeywords: [], missingKeywords: [], strengths: [], improvements: [] })).toThrow();
    }
  });
  it('preserves independent overall score, keyword coverage, category grades and line feedback', () => {
    const result = analyzeAtsScore('Name: Candidate\nEmail: candidate@example.com\nPhone: 9876543210\nSummary\nSQL engineer\nExperience\nEngineer - Acme\n2022 - Present\n- Responsible for managing SQL reports for 12 teams.\nSkills\nSQL, Python, React\nEducation\nB.Tech - NIT - 2020', 'SQL');
    const parsed = __internal.parseAtsScore(result);
    expect(parsed).toEqual(result);
    expect(parsed.keywordMatchScore).toBe(100);
    expect(parsed.score).toBeLessThan(100);
    expect(parsed.checks?.some((check) => check.affectedLines?.length)).toBe(true);
  });
  it('rejects malformed category and keyword scores instead of showing a misleading grade', () => {
    const result = analyzeAtsScore('Summary\nSQL engineer\nSkills\nSQL', 'SQL');
    for (const response of [
      { ...result, keywordMatchScore: Infinity },
      { ...result, breakdown: result.breakdown.map((item, index) => index === 0 ? { ...item, score: 101 } : item) },
      { ...result, breakdown: result.breakdown.map((item) => ({ ...item, weight: 100 })) },
      { ...result, score: 100 },
      { ...result, checks: result.checks.map((check) => ({ ...check, affectedLines: [null] })) },
    ]) expect(() => __internal.parseAtsScore(response)).toThrow();
  });
});

describe('mapBackendJobToUiJob', () => {
  it('maps INR salary to lakhs format', () => {
    const mapped = mapBackendJobToUiJob({
      id: 'j1',
      title: 'Engineer',
      description: 'Job desc',
      remoteType: 'remote',
      employmentType: 'full_time',
      experienceLevel: 'mid',
      salaryMin: 800000,
      salaryMax: 1200000,
      currency: 'INR',
      company: { id: 'c1', name: 'Acme', website: 'https://acme.com' }
    });
    expect(mapped.salary).toContain('Rs');
    expect(mapped.companyUrl).toBe('https://acme.com');
  });
});

describe('resolveApiBaseUrl', () => {
  it('uses same-origin API on hosted sites when env accidentally points to localhost', () => {
    expect(resolveApiBaseUrl('http://localhost:4001', 'redresumescom.vercel.app')).toBe('');
  });

  it('keeps localhost API during local development', () => {
    expect(resolveApiBaseUrl('http://localhost:4001', 'localhost')).toBe('http://localhost:4001');
    expect(resolveApiBaseUrl('http://localhost:4000', '10.88.215.182')).toBe('http://localhost:4000');
    expect(resolveApiBaseUrl('http://localhost:4000', '192.168.1.50')).toBe('http://localhost:4000');
  });
});

describe('local access tokens', () => {
  it('does not try to refresh or clear auth when a local token hits a protected endpoint', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ message: 'Invalid or expired token' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }));

    await expect(backendApi.getMe('local-demo-token')).rejects.toThrow('live backend session');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('enterprise metrics request cancellation', () => {
  it('forwards cancellation to stats, filters, and cohort summaries', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ success: true })));
    const controller = new AbortController();
    await backendApi.enterprise.getStats('server-token', controller.signal);
    await backendApi.enterprise.getFilterOptions('server-token', controller.signal);
    await backendApi.enterprise.getReportSummary({ course: 'CS' }, 'server-token', controller.signal);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [, options] of fetchMock.mock.calls) {
      expect(options?.signal).toBe(controller.signal);
    }
  });
});

describe('enterprise search request cancellation', () => {
  it('forwards AbortSignals for student, report, and audit searches', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ students: [], total: 0, page: 1, limit: 10, totalPages: 0 })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ reports: [], total: 0, page: 1, limit: 10, totalPages: 0 })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ logs: [], pagination: { total: 0, page: 1, totalPages: 0 } })));
    const controller = new AbortController();

    await backendApi.enterprise.listStudents({ search: 'john' }, 'server-token', controller.signal);
    await backendApi.enterprise.getReports({ search: 'john' }, 'server-token', controller.signal);
    await backendApi.enterprise.getAuditLogs({ search: 'john' }, 'server-token', controller.signal);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [, options] of fetchMock.mock.calls) {
      expect(options?.signal).toBe(controller.signal);
    }
  });

  it('preserves AbortError so intentional cancellation is distinguishable from a network failure', async () => {
    const abortError = new DOMException('The operation was aborted.', 'AbortError');
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(abortError);

    const request = backendApi.enterprise.listStudents({}, 'server-token', new AbortController().signal);

    await expect(request).rejects.toBe(abortError);
    expect(isAbortError(abortError)).toBe(true);
  });
});

describe('error handling and edge response sanitization', () => {
  it('sanitizes Vercel edge 404 NOT_FOUND error pages into a clean message', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('The page could not be found NOT_FOUND bom1::xdnv9-1789713847420-f0403dc5b0de', {
        status: 404,
        headers: { 'Content-Type': 'text/plain' },
      })
    );

    await expect(
      backendApi.register({ name: 'Test User', email: 'test@example.com', password: 'Password@123' })
    ).rejects.toThrow('Requested endpoint was not found or backend is offline.');
  });

  it('rejects invalid HTML API response format with a clean message', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('<!DOCTYPE html><html><body>Error</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      })
    );

    await expect(
      backendApi.register({ name: 'Test User', email: 'test@example.com', password: 'Password@123' })
    ).rejects.toThrow('Cannot reach backend service. Invalid API response format.');
  });
});
