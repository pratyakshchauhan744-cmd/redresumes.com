import { expect, test, type Page } from '@playwright/test';

const firstQuestion = 'Tell me about a project you delivered.';
const answer = 'I built a reporting tool that saved our team several hours every week.';

async function openInterview(page: Page, mockDetector = true) {
  await page.addInitScript(() => {
    localStorage.setItem('redresumes_user', JSON.stringify({ id: 'interview-student', name: 'Student', email: 'student@example.com', role: 'student' }));
    localStorage.setItem('redresumes_access_token', 'interview-test-access');
    const state = (window as any).__interview = { face: true, speaks: [] as string[], utterance: null as any, listening: false, stopped: 0 };
    class Recognition {
      onstart?: () => void;
      onend?: () => void;
      onresult?: (event: any) => void;
      constructor() { (window as any).__recognition = this; }
      start() { state.listening = true; this.onstart?.(); }
      stop() { state.listening = false; this.onend?.(); }
    }
    (window as any).SpeechRecognition = Recognition;
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
      getVoices: () => [], addEventListener() {}, removeEventListener() {}, resume() {},
      speak(utterance: any) {
        if (!utterance.text) return;
        state.speaks.push(utterance.text);
        state.utterance = utterance;
        utterance.onstart?.();
      },
      cancel() { state.stopped++; },
      speaking: false, pending: false, paused: false,
    } });
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 240;
      const context = canvas.getContext('2d')!;
      setInterval(() => { context.fillStyle = '#777'; context.fillRect(0, 0, 320, 240); }, 50);
      return canvas.captureStream(20);
    };
  });
  if (mockDetector) {
    await page.route('**/src/lib/interviewFaceDetector.ts*', route => route.fulfill({ contentType: 'application/javascript', body: `
      export async function createInterviewFaceDetector() {
        return { detectForVideo() { return { detections: window.__interview.face ? [{}] : [] }; }, close() {} };
      }
    ` }));
  }
  await page.route('**/api/interview/session/presence-test', route => route.fulfill({ json: {
    status: 'in_progress', durationMins: 15, interviewerPersona: 'Technical Lead', companyType: 'Product', difficulty: 'Medium',
    questions: [{ id: 'q1', orderIndex: 0, questionText: firstQuestion }],
  } }));
  await page.goto('/interview/session/presence-test');
  await page.bringToFront();
  await expect(page.getByRole('button', { name: 'Join now' })).toBeDisabled();
  await page.getByRole('button', { name: 'Turn camera on', exact: true }).click();
}

async function join(page: Page) {
  await openInterview(page);
  await expect(page.getByText('Face detected. You are ready to join.')).toBeVisible();
  await page.getByRole('button', { name: 'Join now' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__interview.speaks.length)).toBe(1);
}

async function finishQuestion(page: Page) {
  await page.evaluate(() => (window as any).__interview.utterance.onend?.());
  await expect(page.getByText('Listening to your response...', { exact: true })).toBeVisible();
}

test('warns and pauses for a missing face, freezes time and preserves the partial answer on resume', async ({ page }) => {
  let submissions = 0;
  await page.route('**/api/interview/answer', route => { submissions++; return route.fulfill({ json: { isComplete: false, nextQuestion: { id: 'q2', questionText: 'What did you learn?' } } }); });
  await join(page);
  await finishQuestion(page);
  await page.evaluate(text => (window as any).__recognition.onresult({ results: [[{ transcript: text }]] }), answer);
  await page.evaluate(() => { (window as any).__interview.face = false; });
  await expect(page.getByText('Warning: face not detected', { exact: true })).toBeVisible();
  await expect(page.getByText('Interview paused', { exact: true })).toBeVisible();
  const clock = page.getByText(/^\d{2}:\d{2}$/);
  const pausedTime = await clock.innerText();
  await page.waitForTimeout(6500);
  expect(await clock.innerText()).toBe(pausedTime);
  expect(submissions).toBe(0);
  expect(await page.evaluate(() => (window as any).__interview.listening)).toBe(false);
  await page.evaluate(() => { (window as any).__interview.face = true; });
  await expect(page.getByText('Interview paused', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Listening to your response...', { exact: true })).toBeVisible();
  await expect(page.getByText(`"${answer}"`, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Submit Now' }).click();
  await expect.poll(() => submissions).toBe(1);
});

test('pauses for tab/window changes, cancels speech and waits for both focus and face before resuming', async ({ page }) => {
  await join(page);
  const cancelledBefore = await page.evaluate(() => (window as any).__interview.stopped);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(page.getByText('Interview paused', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__interview.stopped)).toBeGreaterThan(cancelledBefore);
  await page.evaluate(() => { (window as any).__interview.face = false; });
  await page.waitForTimeout(2500);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('Interview paused', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__interview.speaks.length)).toBe(1);
  await page.evaluate(() => { (window as any).__interview.face = true; });
  await expect(page.getByText('Interview paused', { exact: true })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as any).__interview.speaks)).toEqual([firstQuestion, firstQuestion]);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByText('Interview paused', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByText('Interview paused', { exact: true })).toHaveCount(0);
});

test('holds a question returned while paused and speaks it only after returning', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/interview/answer', async route => {
    await gate;
    await route.fulfill({ json: { isComplete: false, nextQuestion: { id: 'q2', questionText: 'What did you learn?' } } });
  });
  await join(page);
  await finishQuestion(page);
  await page.evaluate(text => (window as any).__recognition.onresult({ results: [[{ transcript: text }]] }), answer);
  const request = page.waitForRequest('**/api/interview/answer');
  await page.getByRole('button', { name: 'Submit Now' }).click();
  await request;
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(page.getByText('Interview paused', { exact: true })).toBeVisible();
  release();
  await expect(page.getByText('What did you learn?', { exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => (window as any).__interview.speaks.length)).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => page.evaluate(() => (window as any).__interview.speaks)).toEqual([firstQuestion, 'What did you learn?']);
});

test('the real local detector loads and rejects an empty camera frame', async ({ page }) => {
  test.setTimeout(60_000);
  await openInterview(page, false);
  await expect(page.getByText('No face detected. Face the camera in good lighting.')).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole('button', { name: 'Join now' })).toBeDisabled();
});
