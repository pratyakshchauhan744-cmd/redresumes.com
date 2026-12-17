import { expect, it, vi } from 'vitest';

vi.mock('../../backend/src/modules/ai/proofreading.js', () => ({
  proofreadResume: vi.fn(async () => { throw new Error('Grammar engine unavailable'); }),
}));
import { checkAtsResume } from './resumeAts';

it('does not return a clean or complete score when the proofreading engine fails', async () => {
  const text = 'Summary\nI has project managment experience.';
  await expect(checkAtsResume(text)).rejects.toThrow('Grammar engine unavailable');
  await expect(checkAtsResume(text)).rejects.toThrow('Grammar engine unavailable');
});
