import { analyzeAtsScore, type AtsAnalysis, type AtsQualityCheck } from './ats.js';
import { proofreadResume, type GrammarReview } from './proofreading.js';

export type CheckedAtsAnalysis = Omit<AtsAnalysis, 'analysisVersion'> & { analysisVersion: 'grammar-v1'; grammar: GrammarReview };

export async function checkAtsResume(resumeText: string, jobDescription = ''): Promise<CheckedAtsAnalysis> {
  const content = analyzeAtsScore(resumeText, jobDescription);
  const grammar = await proofreadResume(resumeText);
  if (grammar.status === 'unsupported') return { ...content, analysisVersion: 'grammar-v1', grammar, improvements: ['English grammar checking is unavailable for this language; the score covers content checks only.', ...content.improvements] };
  const grade = grammar.checkedLines ? Math.max(0, 100 - grammar.issues.length * 20) : 0;
  const check: AtsQualityCheck = {
    id: 'grammar-spelling', category: 'style', label: 'Grammar and spelling', score: grade, passed: grammar.checkedLines > 0 && grammar.issues.length === 0,
    detail: !grammar.checkedLines ? 'Add resume prose before grammar and spelling can be reviewed.' : grammar.issues.length ? `${grammar.issues.length} grammar or spelling issue(s) detected by Harper. Review the exact corrections below.` : 'No grammar or spelling issues detected by Harper in the checked English prose.',
    affectedLines: [...new Set(grammar.issues.map((issue) => issue.line))].slice(0, 5),
  };
  const breakdown = content.breakdown.map((category) => category.category === 'style' ? { ...category, score: Math.floor((category.score + grade) / 2) } : category);
  return {
    ...content, analysisVersion: 'grammar-v1', grammar, breakdown,
    score: Math.floor(breakdown.reduce((sum, category) => sum + category.score * category.weight / 100, 0)),
    checks: [...content.checks, check],
    improvements: grammar.issues.length ? [check.detail, ...content.improvements] : content.improvements,
  };
}
