import { expect, test, type Page } from '@playwright/test';
import { buildFallbackResumeImprovements } from '../../backend/src/modules/ai/ats';
import { checkAtsResume } from '../../backend/src/modules/ai/atsLanguage';

const jd = 'Required skills: SQL, Python, Kubernetes, data analytics, stakeholder management and roadmap ownership.';
const draft = {
  fullName: 'ATS Candidate', jobTitle: 'Data Analyst', email: 'ats@example.com', phone: '9876543210', location: 'Delhi', profileLink: '',
  importantDate: '', importantPlace: '', educationDegree: 'B.Tech', educationSchool: 'NIT', educationYear: '2020',
  summary: 'Data analyst building SQL reporting tools and supporting data analytics.',
  experiences: [
    { title: 'Analyst - First Company', dates: '2022 - Present', bullets: 'Responsible for managing SQL reports for 12 teams.\nReduced processing time by 30%.\nBuilt dashboards for 6 teams.\nDelivered Python reporting tools.\nManaged data analytics workshops.\nCreated stakeholder management reports.' },
    { title: 'Analyst - Second Company', dates: '2020 - 2022', bullets: 'Built inventory reports for 4 offices.\nReduced manual effort by 20%.' },
  ],
  skillsInput: 'SQL, Python, Data Analytics', educationItems: [{ degree: 'B.Tech', school: 'NIT', year: '2020' }],
  projectsInput: '', certificationsInput: '', languagesInput: '', hobbiesInput: '', achievementsInput: '', volunteerInput: '', customColumns: [],
  jobDescriptionInput: jd, selectedTemplateId: 'professional', selectedTemplateName: 'Professional', listStyle: 'bullet',
};

async function openBuilder(page: Page, signedIn = false) {
  await page.addInitScript(({ draft, signedIn }) => {
    const id = signedIn ? 'ats-test-user' : 'guest';
    window.localStorage.setItem(`redresumes_resume_draft_v1:${id}`, JSON.stringify(draft));
    if (signedIn) {
      window.localStorage.setItem('redresumes_user', JSON.stringify({ id, name: 'ATS Candidate', email: 'ats@example.com', role: 'user' }));
      window.sessionStorage.setItem('redresumes_access_token', 'ats-e2e-token');
    }
  }, { draft, signedIn });
  await page.goto('/builder');
  await expect(page.getByPlaceholder('Full name')).toHaveValue(draft.fullName, { timeout: 30_000 });
}

const scoreLabel = (page: Page) => page.getByText(/^Resume score \d+\/100$/);
async function readScore(page: Page) {
  await expect(scoreLabel(page)).toBeVisible({ timeout: 30_000 });
  return Number((await scoreLabel(page).innerText()).match(/\d+/)![0]);
}
async function readDraft(page: Page, signedIn = false) {
  return page.evaluate((id) => JSON.parse(window.localStorage.getItem(`redresumes_resume_draft_v1:${id}`)!), signedIn ? 'ats-test-user' : 'guest');
}

test('check, apply all, apply suggested text and check again preserve or improve the real score', async ({ page }) => {
  await openBuilder(page);
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  const before = await readScore(page);
  await page.getByRole('button', { name: 'Apply all ATS fixes', exact: true }).click();
  await expect(page.getByText(/Updated resume score:/)).toBeVisible({ timeout: 30_000 });
  expect(await readScore(page)).toBeGreaterThanOrEqual(before);
  await page.getByRole('button', { name: 'Apply to summary', exact: true }).click();
  await page.getByRole('button', { name: 'Apply to first experience', exact: true }).click();
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  expect(await readScore(page)).toBeGreaterThanOrEqual(before);
  const saved = await readDraft(page);
  expect(saved.experiences[0].bullets.split('\n')).toHaveLength(6);
  expect(saved.experiences[0].bullets).toContain('30%');
  expect(saved.experiences[1]).toEqual(draft.experiences[1]);
  expect(saved.skillsInput).toBe(draft.skillsInput);
  expect(saved.summary).toBe(draft.summary);
});

test('rejects model suggestions that invent claims or discard existing bullets', async ({ page }) => {
  await page.route('**/api/ai/ats-score', async (route) => {
    const body = route.request().postDataJSON();
    await route.fulfill({ json: await checkAtsResume(body.resumeText, body.jobDescription) });
  });
  await page.route('**/api/ai/improve-resume', async (route) => route.fulfill({ json: {
    improvedSummary: 'Kubernetes expert with 10+ years of experience.', improvedBullets: ['Delivered 50% business growth.'], keywordSuggestions: ['Kubernetes'], atsTips: [],
  } }));
  await openBuilder(page, true);
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  const before = await readScore(page);
  await page.getByRole('button', { name: 'Apply all ATS fixes', exact: true }).click();
  await expect(page.getByText(/Updated resume score:/)).toBeVisible({ timeout: 30_000 });
  const saved = await readDraft(page, true);
  expect(saved.summary).toBe(draft.summary);
  expect(saved.experiences[0].bullets.split('\n')).toHaveLength(6);
  expect(saved.experiences[0].bullets).toContain('30%');
  expect(saved.experiences[0].bullets).not.toContain('50%');
  expect(saved.experiences[1]).toEqual(draft.experiences[1]);
  expect(await readScore(page)).toBeGreaterThanOrEqual(before);
});

test('API scoring and browser fallback produce the same result', async ({ page }) => {
  let fallback = false;
  await page.route('**/api/ai/ats-score', async (route) => {
    if (fallback) return route.fulfill({ status: 503, json: { message: 'Unavailable' } });
    const input = route.request().postDataJSON();
    return route.fulfill({ json: await checkAtsResume(input.resumeText, input.jobDescription) });
  });
  await openBuilder(page, true);
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  const onlineScore = await readScore(page);
  fallback = true;
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  await expect(page.getByText(/generated locally using the same scoring rules/)).toBeVisible();
  expect(await readScore(page)).toBe(onlineScore);
});

test('missing skills are added only after selecting them', async ({ page }) => {
  await openBuilder(page);
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  const before = await readScore(page);
  await page.getByRole('button', { name: 'Review missing keywords', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add selected skills', exact: true })).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Kubernetes', exact: true }).check();
  await page.getByRole('button', { name: 'Add selected skills', exact: true }).click();
  await expect(page.getByPlaceholder('Comma-separated skills')).toHaveValue(draft.skillsInput + ', Kubernetes');
  expect(await readScore(page)).toBeGreaterThanOrEqual(before);
  expect((await readDraft(page)).skillsInput).not.toContain('roadmap ownership');
});

test('editing a resume invalidates its previous score and recommendations', async ({ page }) => {
  await openBuilder(page);
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  await readScore(page);
  await page.getByPlaceholder('Write a short summary about your experience and impact.').fill('Updated profile with SQL and Python.');
  await expect(page.getByText(/Resume or job description changed/)).toBeVisible();
  await expect(scoreLabel(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Apply all ATS fixes', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  await readScore(page);
});

test('discards an ATS response when the job description changes during the request', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/ai/ats-score', async (route) => {
    await gate;
    const body = route.request().postDataJSON();
    await route.fulfill({ json: await checkAtsResume(body.resumeText, body.jobDescription) });
  });
  await openBuilder(page, true);
  const requested = page.waitForRequest('**/api/ai/ats-score');
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  await requested;
  await page.getByLabel('Target job description').fill('Required skills: Java and software development with Docker and Kubernetes.');
  release();
  await expect(page.getByRole('button', { name: 'Run ATS check', exact: true })).toBeEnabled();
  await expect(scoreLabel(page)).toHaveCount(0);
});

test('late generated fixes cannot overwrite edits made during generation', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/ai/ats-score', async (route) => {
    const body = route.request().postDataJSON();
    await route.fulfill({ json: await checkAtsResume(body.resumeText, body.jobDescription) });
  });
  await page.route('**/api/ai/improve-resume', async (route) => {
    const body = route.request().postDataJSON();
    expect(body.resumeText).not.toContain('Second Company');
    await gate;
    await route.fulfill({ json: buildFallbackResumeImprovements(body.resumeText, body.jobDescription) });
  });
  await openBuilder(page, true);
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  await readScore(page);
  const requested = page.waitForRequest('**/api/ai/improve-resume');
  await page.getByRole('button', { name: 'Apply all ATS fixes', exact: true }).click();
  await requested;
  const summary = page.getByPlaceholder('Write a short summary about your experience and impact.');
  await summary.fill('My new profile must survive a late AI response.');
  release();
  await expect(page.getByText(/Resume changed while fixes were generated/)).toBeVisible();
  await expect(summary).toHaveValue('My new profile must survive a late AI response.');
});

test('checks a resume without a job description and applies fixes safely', async ({ page }) => {
  await openBuilder(page);
  await page.getByLabel('Target job description').fill('  ');
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  const readiness = scoreLabel(page);
  await expect(readiness).toBeVisible();
  const before = Number((await readiness.innerText()).match(/\d+/)![0]);
  expect(before).toBeGreaterThan(0);
  await expect(page.getByText(/Resume checks passed: \d+\/\d+/)).toBeVisible();
  await expect(page.getByText('Paste a target job description of at least 30 characters.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Review missing keywords', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Apply all ATS fixes', exact: true }).click();
  await expect(page.getByText(/Updated resume score:/)).toBeVisible();
  const after = Number((await readiness.innerText()).match(/\d+/)![0]);
  expect(after).toBeGreaterThanOrEqual(before);
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  await expect(readiness).toHaveText('Resume score ' + after + '/100');
  const saved = await readDraft(page);
  expect(saved.experiences[0].bullets.split('\n')).toHaveLength(6);
  expect(saved.experiences[1]).toEqual(draft.experiences[1]);
});

test('supports no-JD readiness in the API and switches to job matching when a JD is added', async ({ page }) => {
  await page.route('**/api/ai/ats-score', async (route) => {
    const body = route.request().postDataJSON();
    await route.fulfill({ json: await checkAtsResume(body.resumeText, body.jobDescription) });
  });
  await openBuilder(page, true);
  await page.getByLabel('Target job description').fill('');
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  await expect(scoreLabel(page)).toBeVisible();
  const overallWithoutJd = await readScore(page);
  await expect(page.getByText(/generated locally/)).toHaveCount(0);
  await page.getByLabel('Target job description').fill('SQL');
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  await expect(page.getByText('Job keyword match 100%', { exact: true })).toBeVisible();
  expect(await readScore(page)).toBeLessThan(100);
  expect(await readScore(page)).toBe(overallWithoutJd);
  await expect(page.getByLabel('Resume score breakdown')).toBeVisible();
  await page.getByLabel('Target job description').fill(jd);
  await expect(scoreLabel(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  await readScore(page);
});

test('shows overall score, keyword match, category grades and line-specific issues together', async ({ page }) => {
  await openBuilder(page);
  await page.getByLabel('Target job description').fill('SQL');
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  expect(await readScore(page)).toBeLessThan(100);
  await expect(page.getByText('Job keyword match 100%', { exact: true })).toBeVisible();
  const breakdown = page.getByLabel('Resume score breakdown');
  for (const category of ['Impact', 'Brevity', 'Style', 'Structure']) await expect(breakdown.getByText(new RegExp('^' + category + ' \\d+/100$'))).toBeVisible();
  const trigger = page.getByRole('button', { name: /View detailed resume checks/ });
  const heightBefore = await page.locator('body').evaluate(body => body.scrollHeight);
  await trigger.click();
  const detail = page.getByRole('dialog', { name: 'Detailed resume checks' });
  await expect(detail).toBeVisible();
  const affected = detail.locator('details').filter({ hasText: draft.experiences[0].bullets.split('\n')[0] }).first();
  await affected.locator('summary').click();
  await expect(detail.getByText(draft.experiences[0].bullets.split('\n')[0], { exact: true }).first()).toBeVisible();
  expect(await page.locator('body').evaluate(body => body.scrollHeight)).toBe(heightBefore);
  const bounds = await detail.boundingBox();
  expect(bounds!.height).toBeLessThanOrEqual(page.viewportSize()!.height * 0.85 + 1);
  await page.keyboard.press('Escape');
  await expect(detail).not.toBeVisible();
  await expect(trigger).toBeFocused();
});

test('replaces an obsolete backend keyword-only score with current content analysis', async ({ page }) => {
  await page.route('**/api/ai/ats-score', async (route) => route.fulfill({ json: { mode: 'job-match', score: 100, matchedKeywords: ['SQL'], missingKeywords: [], strengths: [], improvements: [] } }));
  await openBuilder(page, true);
  await page.getByLabel('Target job description').fill('SQL');
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  expect(await readScore(page)).toBeLessThan(100);
  await expect(page.getByText('Job keyword match 100%', { exact: true })).toBeVisible();
  await expect(page.getByText(/generated locally using the same scoring rules/)).toBeVisible();
});

test('grammar mistakes lower the score and Apply all fixes corrects all prose before rescoring', async ({ page }) => {
  test.setTimeout(90_000);
  await openBuilder(page);
  const summary = page.getByPlaceholder('Write a short summary about your experience and impact.');
  const secondJob = page.getByLabel('Experience 2 details');
  const projects = page.getByLabel('Projects', { exact: true });
  const goodSummary = 'I have experience in project management and I am an experienced developer.';
  const goodSecondJob = 'Built an application for 4 offices.\nReduced manual effort by 20%.';
  await summary.fill(goodSummary);
  await secondJob.fill(goodSecondJob);
  await projects.fill('We were responsible for the project.');
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  const original = await readScore(page);
  await summary.fill('I has experience in project managment and I am a experienced developer.');
  await secondJob.fill('Built a application for 4 offices.\nReduced manual effort by 20%.');
  await projects.fill('We was responsible for the the project.');
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  const damaged = await readScore(page);
  expect(damaged).toBeLessThan(original);
  const grammar = page.getByLabel('Grammar and spelling review');
  await expect(grammar.getByText('has → have', { exact: true })).toBeVisible();
  await expect(grammar.getByText('managment → management', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Apply all ATS fixes', exact: true }).click();
  await expect(summary).toHaveValue(goodSummary);
  await expect(secondJob).toHaveValue(goodSecondJob);
  await expect(projects).toHaveValue('We were responsible for the project.');
  await expect(grammar.getByText('Grammar and spelling: 0 issue(s) detected by Harper', { exact: true })).toBeVisible();
  const fixed = await readScore(page);
  expect(fixed).toBeGreaterThan(damaged);
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  expect(await readScore(page)).toBe(fixed);
  const saved = await readDraft(page);
  expect(saved.experiences).toHaveLength(2);
  expect(saved.experiences[0].bullets).toContain('12 teams');
  expect(saved.experiences[1].dates).toBe(draft.experiences[1].dates);
});

test('does not show a complete score when the grammar engine cannot load, and retries successfully', async ({ page }) => {
  test.setTimeout(90_000);
  await page.route('**/*.wasm*', (route) => route.abort());
  await openBuilder(page);
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  await expect(page.getByText(/grammar checker could not load/)).toBeVisible({ timeout: 30_000 });
  await expect(scoreLabel(page)).toHaveCount(0);
  await page.unroute('**/*.wasm*');
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  await readScore(page);
});

test('individual writing suggestions correct detected grammar before preview and apply', async ({ page }) => {
  test.setTimeout(90_000);
  await openBuilder(page);
  const summary = page.getByPlaceholder('Write a short summary about your experience and impact.');
  const original = 'I has experience in project managment and I am a experienced developer.';
  const corrected = 'I have experience in project management and I am an experienced developer.';
  await summary.fill(original);
  await page.getByRole('button', { name: 'Rewrite summary', exact: true }).click();
  const suggestion = page.locator('div').filter({ has: page.getByText('Suggested Summary', { exact: true }) }).filter({ has: page.getByRole('button', { name: 'Apply to summary', exact: true }) }).last();
  await expect(suggestion.getByText(corrected, { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(summary).toHaveValue(original);
  await page.getByRole('button', { name: 'Apply to summary', exact: true }).click();
  await expect(summary).toHaveValue(corrected);
  const fixedScore = await readScore(page);
  await page.getByRole('button', { name: 'Run ATS check', exact: true }).click();
  expect(await readScore(page)).toBe(fixedScore);
});
