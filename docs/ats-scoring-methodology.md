# Resume scoring and optional job matching

Reviewed against published sources on December 11, 2026.

## Two independent measurements

The primary **Resume score** is always a content-quality estimate, with or without a job description. **Job keyword match** is a separate percentage shown when a posting yields identifiable keywords. Matching every detected keyword does not make the resume score 100. Changing the job description alone does not change the resume score.

The previous ten-item presence checklist could award 100 to a short resume with one quantified bullet. It has been replaced by graded checks across four categories:

| Category | Local weight | What is assessed |
| --- | --- | --- |
| Impact | 40% | Action verbs, measurable evidence across contributions, outcomes, specificity and verb variety |
| Brevity | 25% | Career-level length guidance, statement length, detail per role/project, summary length when present, filler |
| Style | 20% | Grammar/spelling from Harper plus active wording, generic claims, pronouns, duplicates, punctuation, unfinished placeholders |
| Structure | 15% | Contact details, populated core sections, role dates and year order, specific skills, education detail |

Checks have grades from 0 to 100. Impact, Brevity and Structure use the mean of their applicable check grades. Style combines its existing content checks (50%) with the real grammar/spelling grade (50%). The overall score is the weighted category mean, rounded down. All points are visible in the report. There is no random score, arbitrary maximum below 100, or hardcoded score boost after applying fixes. The local thresholds and weights are implementation choices, not claims about any vendor's private formula.

### Grammar and spelling

The complete ATS flow uses [Harper](https://writewithharper.com/docs/harperjs/introduction), pinned to harper.js 3.2.0 in both frontend and backend. This is an actual open-source English proofreading engine running locally in WebAssembly, not a hand-written typo list or a paid API dependency. It checks summary text, every employer's contribution statements, projects, achievements, volunteer prose, custom section content, and skill spelling. Names, role/date metadata and recognized technical terms are protected from spelling corrections. Non-Latin scripts are explicitly marked unsupported rather than reported as correct English.

Every detected issue includes the original phrase, suggested correction, explanation, source line and character range. The language grade starts at 100 for reviewed prose and loses 20 points per detected issue, down to zero; it makes up half the Style category. An empty resume receives no language credit. This is a transparent local grading policy, not a claim that any engine detects every possible grammatical error.

The grammar engine and its WASM binary are lazy-loaded and cached. The first local check downloads a roughly 20 MB WASM asset (about 8.5 MB compressed); later checks reuse the engine. If loading fails, no complete score is shown and the user can retry. The development server excludes Harper from dependency pre-bundling so its relative WASM URLs remain valid. Node uses the inlined binary to avoid file-URL incompatibilities on Windows. The browser and Node run the same pinned rules and English dialect.

Length guidance adjusts for project-led, early-career and experienced resumes. The local ranges are 250-900, 350-900 and 450-1100 content words respectively; they are coaching guidelines, not hiring eligibility rules. Contribution statements receive graduated credit around 10-30 words. Existing facts are never automatically truncated to meet these guidelines. Quantification is assessed across the contribution statements, with full credit at 60% meaningful quantified evidence rather than one arbitrary number.

## Research and limits

- [Resume Worded: Score My Resume](https://resumeworded.com/score) describes separate general scoring and targeted job matching, graded impact, specificity, length, dates, word choice and career-level expectations.
- [Resume Worded: score calculation](https://help.resumeworded.com/article/33-how-is-my-score-calculated) describes unequal weights but does not disclose the numerical model.
- [Resume Worded: quantified evidence](https://resumeworded.com/how-to-quantify-resume-key-advice) recommends meaningful evidence across most bullets, including scope, time and outcomes.
- [Deakin CareerSet guide](https://www.deakin.edu.au/students/careers-and-graduation/careers-and-employability/deakinTALENT/website/resources/resume-review-services/CareerSet-User-Guide-v1-0623.pdf) documents impact, brevity and style reviews, 10-30 word bullets and length guidance.
- [Teal Resume Analyzer](https://help.tealhq.com/en/articles/9524748-using-the-resume-analyzer) distinguishes Resume Score from Match Score.
- [Free Jobstack checker](https://jobstack.ai/resume-checker) publishes separate overall and keyword-match reports with category and line feedback.
- [Free Resumity checker](https://www.resumity.org/ats-resume-checker) distinguishes local PDF extraction checks from its simple pasted-text score and explains that checker scores use each tool's own rules.

The published criteria support the features being assessed; they do not establish exact numerical parity. No official Resume Worded scoring integration is configured, and this implementation has not been calibrated against that vendor's private model. A free scan page is not an API contract. Exact vendor parity requires an authorized scoring integration and same-document benchmark results. Scores from different tools can differ.

This checker assesses the builder's text. Grammar findings are limited to Harper's English-language coverage; a clean report means no issues were detected, not a guarantee of perfect writing. It does not validate an exported PDF with an employer's parser or verify claims. [Greenhouse's parsing guidance](https://support.greenhouse.io/hc/en-us/articles/200989175-Unsuccessful-resume-parse) explains why checking the actual uploaded file is a separate task.

## Data and fix integrity

The complete API and browser flow share checkAtsResume and the grammar-v1 response version. The response includes the primary score, optional keywordMatchScore, category weights/grades, grammar results and checks with supporting lines. The synchronous analyzeAtsScore helper is content-only; it is not used to present a complete score. The client rejects inconsistent totals and outdated grammar-blind reports and uses the current local analyzer if needed.

Phone numbers, role dates and software versions are not achievement evidence. Skill duplicates cannot inflate resume length or skills credit. Role titles are labelled in the AI text so a title beginning with Lead is not counted as an accomplishment. Empty fields cannot absorb the next header line.

Apply all ATS fixes first applies engine-provided minimal grammar corrections across all prose sections, then considers guarded AI wording improvements. Corrections preserve names, titles, dates, numbers, metrics, entry order and bullet counts. Grammar corrections are separate from broad wording rewrites so a spelling fix cannot be rejected merely because it changes a short sentence's token overlap. Wording candidates are re-proofread and rejected if they lower the checked score or introduce new grammar issues. The final complete score is recalculated from the actual committed resume. Unresolved issues remain visible for manual review; the action does not claim that every recommendation was fixed. Missing skills require user selection. Stale reports and late responses cannot overwrite edited content.

Individual writing suggestions use the same proofreading and rewrite guards before preview. Generating a suggestion leaves the resume unchanged until it is applied. Failed proofreading clears the pending preview and presents a retry message.

## Validation

Unit and browser regressions cover independent scores, graded content checks, deliberate grammar/spelling mistakes lowering the score, actual Harper corrections across multiple employers and prose sections, Unicode correction ranges, protected names/technical terms/numbers, repeated application, reintroduced errors, unsupported scripts, engine load failure/retry, old API reports, no-JD checking, in-flight edits and check/apply/recheck consistency. Grammar tests run the real Harper engine; AI writing response safety is tested with mocks. Hosted third-party numerical parity is not asserted.
