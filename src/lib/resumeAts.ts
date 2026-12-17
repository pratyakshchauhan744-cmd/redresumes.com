import { analyzeAtsScore, atsWritingEvidence, cleanAtsBullet, preservesResumeEvidence } from '../../backend/src/modules/ai/ats';
import { checkAtsResume } from '../../backend/src/modules/ai/atsLanguage';
import type { GrammarReview } from '../../backend/src/modules/ai/proofreading';
export { analyzeAtsScore, buildFallbackResumeImprovements, sanitizeResumeImprovements, cleanAtsBullet } from '../../backend/src/modules/ai/ats';
export { checkAtsResume } from '../../backend/src/modules/ai/atsLanguage';

export type AtsResume = {
  fullName: string; jobTitle: string; email: string; phone: string; location: string; profileLink: string;
  summary: string;
  experiences: Array<{ title: string; dates: string; bullets: string }>;
  skills: string[];
  education: string;
  projects: string[]; certifications: string[]; languages: string[]; achievements: string[]; volunteer: string[];
  customSections: Array<{ id?: string; title: string; lines: string[] }>;
};

export function buildAtsResumeText(resume: AtsResume, firstExperienceOnly = false): string {
  const section = (title: string, content: string) => content.trim() ? `${title}\n${content.trim()}` : '';
  const experience = (firstExperienceOnly ? resume.experiences.slice(0, 1) : resume.experiences)
    .map((item) => [item.title ? `Role: ${item.title}` : '', item.dates ? `Dates: ${item.dates}` : '', ...item.bullets.split('\n').map(cleanAtsBullet).filter(Boolean).map((line) => `- ${line}`)].filter(Boolean).join('\n')).join('\n\n');
  return [
    `Name: ${resume.fullName}`, `Title: ${resume.jobTitle}`, `Email: ${resume.email}`, `Phone: ${resume.phone}`,
    `Location: ${resume.location}`, `Profile: ${resume.profileLink}`,
    section('Summary', resume.summary), section('Experience', experience), section('Skills', resume.skills.join(', ')),
    section('Education', resume.education), section('Projects', resume.projects.map((line) => `- ${cleanAtsBullet(line)}`).join('\n')),
    section('Certifications', resume.certifications.join(', ')), section('Languages', resume.languages.join(', ')),
    section('Achievements', resume.achievements.join('\n')), section('Volunteer', resume.volunteer.join('\n')),
    ...resume.customSections.map((item) => section('Custom section: ' + item.title, item.lines.join('\n'))),
  ].filter(Boolean).join('\n\n');
}

export function applyGrammarCorrections(resume: AtsResume, review: GrammarReview, focus: 'summary' | 'bullets' | 'full' = 'full'): AtsResume {
  const changes = new Map(review.corrections.map((correction) => [correction.original, correction.corrected]));
  const correct = (value: string) => value.split('\n').map((line) => {
    const clean = cleanAtsBullet(line);
    const replacement = changes.get(clean);
    if (replacement === undefined) return line;
    const start = line.indexOf(clean);
    return line.slice(0, start) + replacement + line.slice(start + clean.length);
  }).join('\n');
  return {
    ...resume,
    summary: focus !== 'bullets' ? correct(resume.summary) : resume.summary,
    experiences: resume.experiences.map((entry, index) => focus === 'full' || (focus === 'bullets' && index === 0) ? { ...entry, bullets: correct(entry.bullets) } : entry),
    ...(focus === 'full' ? {
      projects: resume.projects.map(correct), achievements: resume.achievements.map(correct), volunteer: resume.volunteer.map(correct),
      skills: correct(resume.skills.join(', ')).split(',').map((value) => value.trim()).filter(Boolean),
      customSections: resume.customSections.map((section) => ({ ...section, lines: section.lines.map(correct) })),
    } : {}),
  };
}

export async function fixResumeGrammar(resume: AtsResume, jobDescription = '', focus: 'summary' | 'bullets' | 'full' = 'full') {
  let next = resume;
  let analysis = await checkAtsResume(buildAtsResumeText(next), jobDescription);
  const initialIssueCount = analysis.grammar.issues.length;
  for (let pass = 0; pass < 3 && analysis.grammar.corrections.length; pass += 1) {
    const candidate = applyGrammarCorrections(next, analysis.grammar, focus);
    if (JSON.stringify(candidate) === JSON.stringify(next)) break;
    const updated = await checkAtsResume(buildAtsResumeText(candidate), jobDescription);
    if (updated.grammar.issues.length >= analysis.grammar.issues.length) break;
    next = candidate;
    analysis = updated;
  }
  return { resume: next, analysis, changed: JSON.stringify(next) !== JSON.stringify(resume), initialIssueCount };
}

export async function planCheckedAtsRewrite(resume: AtsResume, jobDescription: string, suggestion: { improvedSummary: string; improvedBullets: string[] }, focus: 'summary' | 'bullets' | 'full') {
  const language = await fixResumeGrammar(resume, jobDescription, focus);
  const planned = planAtsRewrite(language.resume, jobDescription, suggestion, focus);
  if (!planned.changed) return language;
  const analysis = await checkAtsResume(buildAtsResumeText(planned.resume), jobDescription);
  if (analysis.score < language.analysis.score || analysis.grammar.issues.length > language.analysis.grammar.issues.length) return language;
  return { resume: planned.resume, analysis, changed: JSON.stringify(planned.resume) !== JSON.stringify(resume), initialIssueCount: language.initialIssueCount };
}

export function planAtsRewrite(resume: AtsResume, jobDescription: string, suggestion: { improvedSummary: string; improvedBullets: string[] }, focus: 'summary' | 'bullets' | 'full') {
  let next = resume;
  const originalText = buildAtsResumeText(resume);
  const originalAnalysis = analyzeAtsScore(originalText, jobDescription);
  const originalEvidence = atsWritingEvidence(originalText);
  const acceptable = (candidate: AtsResume) => {
    const text = buildAtsResumeText(candidate);
    const evidence = atsWritingEvidence(text);
    const analysis = analyzeAtsScore(text, jobDescription);
    const currentAnalysis = analyzeAtsScore(buildAtsResumeText(next), jobDescription);
    return analysis.score >= currentAnalysis.score &&
      (originalAnalysis.keywordMatchScore === null || (analysis.keywordMatchScore ?? 0) >= originalAnalysis.keywordMatchScore) &&
      evidence.actionCount >= originalEvidence.actionCount && evidence.metricCount >= originalEvidence.metricCount &&
      originalAnalysis.matchedKeywords.every((keyword) => analysis.matchedKeywords.includes(keyword));
  };
  if (focus !== 'bullets' && resume.summary.trim() && suggestion.improvedSummary.trim() && preservesResumeEvidence(resume.summary, suggestion.improvedSummary)) {
    const candidate = { ...next, summary: suggestion.improvedSummary.trim() };
    if (acceptable(candidate)) next = candidate;
  }
  const first = resume.experiences[0];
  const source = first?.bullets.split('\n').map(cleanAtsBullet).filter(Boolean) ?? [];
  const proposed = suggestion.improvedBullets.map(cleanAtsBullet).filter(Boolean);
  if (focus !== 'summary' && first && source.length && source.length === proposed.length && source.some((line, index) => line !== proposed[index]) && source.every((line, index) => preservesResumeEvidence(line, proposed[index]))) {
    const candidate = { ...next, experiences: [{ ...first, bullets: proposed.map((line) => `- ${line}`).join('\n') }, ...resume.experiences.slice(1)] };
    if (acceptable(candidate)) next = candidate;
  }
  const changed = next.summary !== resume.summary || next.experiences !== resume.experiences;
  return { resume: next, changed, analysis: analyzeAtsScore(buildAtsResumeText(next), jobDescription) };
}
