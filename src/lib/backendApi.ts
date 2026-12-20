import { downloadExportResponse } from "../utils/exportDownload";
import type { StudentCreationResponse, StudentInvitationResponse } from "../types/studentOnboarding";
import { setStoredAuthTokens, clearStoredAuthTokens, getStoredAccessToken, isLocalAccessToken, sanitizeRedirectUrl } from "./auth";
export { sanitizeRedirectUrl } from "./auth";
import type { EnterpriseReportRow, EnterpriseReportsResponse, EnterpriseStudentReportSummary, StudentInterviewHistory } from "../types/enterpriseReports";
import type { EnterpriseAuditLog, EnterpriseAuditLogsResponse } from "../types/enterpriseAudit";
import type { CreditLedgerResponse } from "../types/creditLedger";
export type { EnterpriseAuditLog, EnterpriseAuditLogsResponse };

const configuredApiBaseUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
const isBrowser = typeof window !== "undefined";
const API_BASE_URL = resolveApiBaseUrl(configuredApiBaseUrl, isBrowser ? window.location.hostname : undefined);
// Production auth uses the site's /api/auth proxy so refresh cookies remain
// first-party even when the API is hosted on a different domain.
const authBaseUrl = (baseUrl: string) => import.meta.env.PROD && import.meta.env.VITE_AUTH_PROXY === 'true' ? '' : baseUrl;

export function resolveApiBaseUrl(configuredUrl: string | undefined, hostname: string | undefined): string {
  const value = configuredUrl?.trim();
  if (!value) return "";

  // Ignore misconfigured Vercel env var pointing to Railway frontend
  if (value.includes("redresumescom-frontendorigin.up.railway.app")) {
    return "";
  }

  // Auto-prepend https:// if the value looks like a bare domain (no protocol)
  const normalized = /^https?:\/\//i.test(value) ? value : `https://${value}`;

  const localHostnames = ["localhost", "127.0.0.1", "0.0.0.0", "::1"];
  const isLocalHostname = hostname
    ? localHostnames.includes(hostname) ||
      hostname.endsWith(".local") ||
      /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
      /^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname) ||
      /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(hostname)
    : false;
  const isLocalUrl = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(normalized);

  // On production (non-local hostname), only use the API URL if it's NOT a localhost URL.
  // On local development, always use it.
  if (isLocalHostname || !isLocalUrl) {
    return normalized.replace(/\/+$/, "");
  }
  return "";
}

export class ApiRequestError extends Error {
  constructor(message: string, public readonly status?: number) { super(message); this.name = "ApiRequestError"; }
}

type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

type RequestOptions = {
  method?: HttpMethod;
  token?: string;
  body?: unknown;
  baseUrl?: string;
  signal?: AbortSignal;
  authRetried?: boolean;
  idempotencyKey?: string;
};

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === "AbortError") ||
    (typeof error === "object" && error !== null && "name" in error && error.name === "AbortError")
  );
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function ensureObject(value: unknown, context: string): Record<string, unknown> {
  if (!isObject(value)) throw new Error(`Invalid ${context}: expected object response.`);
  return value;
}

function ensureString(value: unknown, field: string): string {
  if (typeof value !== "string") throw new Error(`Invalid response field: ${field}`);
  return value;
}

function ensureNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || Number.isNaN(value)) throw new Error(`Invalid response field: ${field}`);
  return value;
}

function ensureStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(`Invalid response field: ${field}`);
  }
  return value;
}

function optionalStringOrNull(value: unknown): string | null | undefined {
  if (typeof value === "string") return value;
  if (value === null) return null;
  return undefined;
}

function optionalNumberOrNull(value: unknown): number | null | undefined {
  if (typeof value === "number") return value;
  if (value === null) return null;
  return undefined;
}

// One renewal per API origin. A cancelled caller must not cancel renewal for
// other requests waiting on the same session.
const refreshFlights = new Map<string, Promise<string>>();
const tokenReplacements = new Map<string, string>();

function replacementFor(token: string | null | undefined): string | null | undefined {
  let replacement = token;
  const visited = new Set<string>();
  while (replacement && tokenReplacements.has(replacement) && !visited.has(replacement)) {
    visited.add(replacement);
    replacement = tokenReplacements.get(replacement);
  }
  // Never reuse a replacement after logout or signing in as another account.
  return replacement !== token && replacement === getStoredAccessToken() ? replacement : token;
}

function endExpiredSession() {
  clearStoredAuthTokens();
  tokenReplacements.clear();
  if (typeof window !== "undefined") {
    window.localStorage.removeItem("redresumes_user");
    const safeRedirect = sanitizeRedirectUrl(window.location.pathname + window.location.search, "/dashboard");
    window.location.href = `/login?redirect=${encodeURIComponent(safeRedirect)}`;
  }
}

async function refreshAccessToken(baseUrl: string, rejectedToken?: string | null): Promise<string> {
  baseUrl = authBaseUrl(baseUrl);
  const replacement = replacementFor(rejectedToken);
  if (replacement && replacement !== rejectedToken) return replacement;
  const existing = refreshFlights.get(baseUrl);
  if (existing) return existing;
  const sessionToken = getStoredAccessToken();
  const flight = (async () => {
    const response = await fetch(`${baseUrl}/api/auth/refresh`, {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
    });
    if (!response.ok) {
      if ((response.status === 401 || response.status === 403) && getStoredAccessToken() === sessionToken) {
        endExpiredSession();
      }
      throw new Error(response.status === 401 || response.status === 403
        ? "Session expired. Please sign in again." : "Unable to renew session. Please try again.");
    }
    const data = await response.json() as { accessToken?: unknown };
    if (typeof data.accessToken !== "string" || !data.accessToken || isLocalAccessToken(data.accessToken)) {
      throw new Error("Invalid session renewal response.");
    }
    if (getStoredAccessToken() !== sessionToken) {
      throw new Error("Session changed during renewal. Please retry.");
    }
    setStoredAuthTokens(data.accessToken);
    if (sessionToken) tokenReplacements.set(sessionToken, data.accessToken);
    if (rejectedToken) tokenReplacements.set(rejectedToken, data.accessToken);
    return data.accessToken;
  })();
  refreshFlights.set(baseUrl, flight);
  try {
    return await flight;
  } finally {
    if (refreshFlights.get(baseUrl) === flight) refreshFlights.delete(baseUrl);
  }
}

function awaitWithSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

async function authenticatedResponse(path: string, options: RequestOptions = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;
  const configuredBase = options.baseUrl ?? API_BASE_URL;
  const baseUrl = path.startsWith('/api/auth/') ? authBaseUrl(configuredBase) : configuredBase;

  if (options.body instanceof FormData) {
    // Let browser set the boundary and content-type automatically
  } else {
    headers["Content-Type"] = "application/json";
  }

  let token = replacementFor((options.token && options.token !== "") ? options.token : getStoredAccessToken());

  if (!token && !path.startsWith("/api/auth/")) {
    if (typeof window !== "undefined" && window.localStorage.getItem("redresumes_user")) {
      token = await awaitWithSignal(refreshAccessToken(baseUrl), options.signal);
    }
  }

  if (token) {
    if (isLocalAccessToken(token) && !path.startsWith("/api/auth/")) {
      throw new Error("This action needs a live backend session. Please sign in with a server-backed account.");
    }
    headers.Authorization = `Bearer ${token}`;
  }
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      method: options.method ?? "GET",
      credentials: "include",
      headers,
      body: options.body instanceof FormData ? options.body : (options.body ? JSON.stringify(options.body) : undefined),
      signal: options.signal,
    });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new ApiRequestError(`Cannot reach backend at ${baseUrl || "same-origin"}. Start backend server and verify VITE_API_BASE_URL.`);
  }

  // Retry at most once. Do not let repeated 401s create an infinite renewal loop.
  if (response.status === 401 && !path.startsWith("/api/auth/") && !options.authRetried) {
    const refreshedToken = await awaitWithSignal(refreshAccessToken(baseUrl, token), options.signal);
    return authenticatedResponse(path, { ...options, token: refreshedToken, authRetried: true });
  }

function isRawHtmlOrEdgeResponse(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    lower.startsWith("<!doctype") ||
    lower.startsWith("<html") ||
    lower.includes("<head>") ||
    lower.includes("<body>") ||
    lower.includes("not_found") ||
    lower.includes("bom1::") ||
    lower.includes("the page could not be found") ||
    lower.includes("502 bad gateway") ||
    lower.includes("504 gateway time-out") ||
    lower.includes("503 service temporarily unavailable") ||
    lower.includes("cloudflare")
  );
}

  if (!response.ok) {
    const fallbackByStatus: Record<number, string> = {
      400: "Bad request. Please check the form and try again.",
      401: "Unauthorized. Please sign in again.",
      403: "Forbidden. You do not have permission for this action.",
      404: "Requested endpoint was not found or backend is offline.",
      409: "This request conflicts with existing data.",
      422: "Validation failed. Please check your input.",
      429: "Too many requests. Please wait and try again.",
      502: "Backend service gateway error. Please try again shortly.",
      503: "Service temporarily unavailable. Please try again shortly.",
      504: "Backend gateway timed out. Please try again shortly."
    };

    let errorMessage = fallbackByStatus[response.status]
      ?? (response.status >= 500
        ? "Service temporarily unavailable. Please try again shortly."
        : "Unable to complete request. Please check your input and try again.");

    try {
      const raw = await response.text();
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as unknown;
          if (typeof parsed === "string" && parsed.trim() && !isRawHtmlOrEdgeResponse(parsed)) {
            errorMessage = parsed.trim();
          } else if (isObject(parsed)) {
            const message = parsed.message;
            const error = parsed.error;
            const detail = parsed.detail;
            if (typeof message === "string" && message.trim() && !isRawHtmlOrEdgeResponse(message)) {
              errorMessage = message.trim();
            } else if (typeof error === "string" && error.trim() && !isRawHtmlOrEdgeResponse(error)) {
              errorMessage = error.trim();
            } else if (typeof detail === "string" && detail.trim() && !isRawHtmlOrEdgeResponse(detail)) {
              errorMessage = detail.trim();
            }
          }
        } catch {
          if (response.status === 404) {
            errorMessage = "Requested endpoint was not found or backend is offline.";
          } else if (response.status >= 500) {
            errorMessage = "Service temporarily unavailable. Please try again shortly.";
          } else if (!isRawHtmlOrEdgeResponse(raw) && raw.trim().length > 0 && raw.trim().length < 200) {
            errorMessage = raw.trim();
          }
        }
      }
    } catch {
      // keep fallback status message
    }

    throw new ApiRequestError(errorMessage, response.status);
  }

  return response;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await authenticatedResponse(path, options);
  if (response.status === 204) {
    return undefined as T;
  }

  const raw = await response.text();
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new ApiRequestError("Cannot reach backend service. Invalid API response format.");
  }
}

export type BackendJob = {
  id: string;
  title: string;
  description: string;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  remoteType: "onsite" | "hybrid" | "remote";
  employmentType: "full_time" | "part_time" | "contract" | "internship" | "freelance";
  experienceLevel: "entry" | "mid" | "senior" | "lead";
  salaryMin?: number | null;
  salaryMax?: number | null;
  currency?: string | null;
  applyUrl?: string | null;
  originalJobUrl?: string | null;
  source?: string | null;
  isNew?: boolean;
  postedAt?: string;
  company?:
    | {
    id: string;
    name: string;
    website?: string | null;
      }
    | string;
};

export type JobsListResponse = {
  total: number;
  page: number;
  limit: number;
  items: BackendJob[];
};

export type JobFilters = {
  keyword?: string;
  location?: string;
  remoteType?: "onsite" | "hybrid" | "remote";
  employmentType?: "full_time" | "part_time" | "contract" | "internship" | "freelance";
  experienceLevel?: "entry" | "mid" | "senior" | "lead";
  salaryMin?: number;
  salaryMax?: number;
  page?: number;
  limit?: number;
};

export type AtsScoreResponse = {
  analysisVersion?: 'content-v2' | 'grammar-v1';
  grammar?: import('../../backend/src/modules/ai/proofreading').GrammarReview;
  mode?: 'job-match' | 'resume-check';
  score: number;
  keywordMatchScore?: number | null;
  checks?: Array<{ id: string; label: string; passed: boolean; category?: 'impact' | 'brevity' | 'style' | 'structure'; score?: number; detail?: string; affectedLines?: string[] }>;
  breakdown?: Array<{ category: 'impact' | 'brevity' | 'style' | 'structure'; label: string; score: number; weight: number }>;
  matchedKeywords: string[];
  missingKeywords: string[];
  strengths: string[];
  improvements: string[];
};

export type ImproveResumeResponse = {
  improvedSummary: string;
  improvedBullets: string[];
  keywordSuggestions: string[];
  atsTips: string[];
};

export type PublicResumeResponse = {
  id: string;
  slug: string;
  templateId: string;
  resumeData: unknown;
  updatedAt?: string;
};

function sameOriginRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return request<T>(path, { ...options, baseUrl: "" });
}

export type AuthUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  createdAt?: string;
  photoDataUrl?: string;
  phone?: string;
  location?: string;
  bio?: string;
  credits?: number;
  collegeId?: string | null;
  permissions?: string[];
  isMainFaculty?: boolean;
  college?: any;
  facultyProfile?: any;
  studentProfile?: any;
};

export type TranslateResumeResponse = {
  jobTitle: string;
  location: string;
  summary: string;
  experiences: Array<{ title: string; dates: string; bullets: string[] }>;
  projects: string[];
  certifications: string[];
  languages: string[];
  achievements: string[];
  volunteer: string[];
  skills: string[];
  hobbies: string[];
};

export type AdminSignInActivityItem = {
  signedInAt: string;
  name: string;
  email: string;
  role: string;
  method: "email_password" | "google" | "existing_session";
  userId: string;
};

function parseAuthUser(value: unknown): AuthUser {
  const obj = ensureObject(value, "user");
  return {
    id: ensureString(obj.id, "user.id"),
    name: ensureString(obj.name, "user.name"),
    email: ensureString(obj.email, "user.email"),
    role: ensureString(obj.role, "user.role"),
    createdAt: typeof obj.createdAt === "string" ? obj.createdAt : undefined,
    photoDataUrl: typeof obj.photoDataUrl === "string" ? obj.photoDataUrl : undefined,
    phone: typeof obj.phone === "string" ? obj.phone : undefined,
    location: typeof obj.location === "string" ? obj.location : undefined,
    bio: typeof obj.bio === "string" ? obj.bio : undefined,
    credits: typeof obj.credits === "number" ? obj.credits : 0,
    collegeId: (obj.collegeId as string | null) ?? undefined,
    permissions: Array.isArray(obj.permissions) ? (obj.permissions as string[]) : undefined,
    isMainFaculty: typeof obj.isMainFaculty === "boolean" ? obj.isMainFaculty : undefined,
    college: obj.college,
    facultyProfile: obj.facultyProfile,
    studentProfile: obj.studentProfile
  };
}

function parseAuthResponse(value: unknown): { accessToken: string; user: AuthUser } {
  const obj = ensureObject(value, "auth response");
  return {
    accessToken: ensureString(obj.accessToken, "accessToken"),
    user: parseAuthUser(obj.user)
  };
}

function parseAtsScore(value: unknown): AtsScoreResponse {
  const obj = ensureObject(value, "ATS score");
  const percent = (value: unknown, field: string) => {
    const number = ensureNumber(value, field);
    if (!Number.isFinite(number) || number < 0 || number > 100) throw new Error(`Invalid ATS ${field}: expected a number from 0 to 100.`);
    return number;
  };
  const category = (value: unknown): NonNullable<AtsScoreResponse['breakdown']>[number]['category'] => {
    if (value !== 'impact' && value !== 'brevity' && value !== 'style' && value !== 'structure') throw new Error('Invalid ATS category.');
    return value;
  };
  const score = percent(obj.score, 'score');
  if (obj.analysisVersion !== undefined && obj.analysisVersion !== 'content-v2' && obj.analysisVersion !== 'grammar-v1') throw new Error('Unsupported ATS analysis version.');
  const graded = obj.analysisVersion === 'content-v2' || obj.analysisVersion === 'grammar-v1';
  if (obj.mode !== undefined && obj.mode !== 'job-match' && obj.mode !== 'resume-check') throw new Error("Invalid ATS analysis mode.");
  const checks = obj.checks === undefined ? undefined : (() => {
    if (!Array.isArray(obj.checks)) throw new Error("Invalid ATS checks.");
    return obj.checks.map((value) => {
      const check = ensureObject(value, "ATS check");
      if (typeof check.passed !== 'boolean') throw new Error("Invalid ATS check result.");
      return {
        id: ensureString(check.id, "check id"), label: ensureString(check.label, "check label"), passed: check.passed,
        ...(graded ? { category: category(check.category), score: percent(check.score, 'check score'), detail: ensureString(check.detail, 'check detail'), affectedLines: ensureStringArray(check.affectedLines, 'affected lines') } : {}),
      };
    });
  })();
  if (obj.mode === 'resume-check' && !checks?.length) throw new Error("Invalid ATS readiness checklist.");
  const breakdown = !graded ? undefined : (() => {
    if (!Array.isArray(obj.breakdown) || obj.breakdown.length !== 4 || !checks?.length) throw new Error('Invalid ATS score breakdown.');
    const result = obj.breakdown.map((value) => {
      const item = ensureObject(value, 'ATS category');
      return { category: category(item.category), label: ensureString(item.label, 'category label'), score: percent(item.score, 'category score'), weight: percent(item.weight, 'category weight') };
    });
    if (new Set(result.map((item) => item.category)).size !== 4 || result.reduce((sum, item) => sum + item.weight, 0) !== 100) throw new Error('Invalid ATS category weights.');
    if (Math.floor(result.reduce((sum, item) => sum + item.score * item.weight / 100, 0)) !== score) throw new Error('Inconsistent ATS overall score.');
    return result;
  })();
  const keywordMatchScore = graded ? obj.keywordMatchScore === null ? null : percent(obj.keywordMatchScore, 'keyword match') : undefined;
  const grammar: AtsScoreResponse['grammar'] = obj.analysisVersion !== 'grammar-v1' ? undefined : (() => {
    const review = ensureObject(obj.grammar, 'grammar review');
    if (review.engine !== 'Harper 3.2.0' || (review.status !== 'checked' && review.status !== 'unsupported') || !Number.isInteger(review.checkedLines) || (review.checkedLines as number) < 0 || !Array.isArray(review.issues) || !Array.isArray(review.corrections)) throw new Error('Invalid grammar review.');
    return {
      engine: 'Harper 3.2.0', status: review.status, checkedLines: review.checkedLines as number,
      issues: review.issues.map((value) => {
        const issue = ensureObject(value, 'grammar issue');
        const line = ensureString(issue.line, 'grammar line');
        const start = ensureNumber(issue.start, 'grammar start');
        const end = ensureNumber(issue.end, 'grammar end');
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > line.length || (issue.replacement !== null && typeof issue.replacement !== 'string')) throw new Error('Invalid grammar correction range.');
        const original = ensureString(issue.original, 'original text');
        if (line.slice(start, end) !== original) throw new Error('Grammar correction does not match its source.');
        return { section: ensureString(issue.section, 'grammar section'), line, original, replacement: issue.replacement as string | null, message: ensureString(issue.message, 'grammar message'), kind: ensureString(issue.kind, 'grammar kind'), start, end };
      }),
      corrections: review.corrections.map((value) => {
        const edit = ensureObject(value, 'grammar correction');
        return { original: ensureString(edit.original, 'original line'), corrected: ensureString(edit.corrected, 'corrected line') };
      }),
    };
  })();
  return {
    ...(graded ? { analysisVersion: obj.analysisVersion as AtsScoreResponse['analysisVersion'], keywordMatchScore, breakdown, ...(grammar ? { grammar } : {}) } : {}),
    ...(obj.mode !== undefined ? { mode: obj.mode as AtsScoreResponse['mode'] } : {}),
    ...(checks !== undefined ? { checks } : {}),
    score,
    matchedKeywords: ensureStringArray(obj.matchedKeywords, "matchedKeywords"),
    missingKeywords: ensureStringArray(obj.missingKeywords, "missingKeywords"),
    strengths: ensureStringArray(obj.strengths, "strengths"),
    improvements: ensureStringArray(obj.improvements, "improvements")
  };
}

function parseImproveResume(value: unknown): ImproveResumeResponse {
  const obj = ensureObject(value, "improve response");
  return {
    improvedSummary: ensureString(obj.improvedSummary, "improvedSummary"),
    improvedBullets: ensureStringArray(obj.improvedBullets, "improvedBullets"),
    keywordSuggestions: ensureStringArray(obj.keywordSuggestions, "keywordSuggestions"),
    atsTips: ensureStringArray(obj.atsTips, "atsTips")
  };
}

function parseBackendJob(value: unknown): BackendJob {
  const obj = ensureObject(value, "job");
  return {
    id: ensureString(obj.id, "job.id"),
    title: ensureString(obj.title, "job.title"),
    description: ensureString(obj.description, "job.description"),
    city: optionalStringOrNull(obj.city),
    state: optionalStringOrNull(obj.state),
    country: optionalStringOrNull(obj.country),
    remoteType: ensureString(obj.remoteType, "job.remoteType") as BackendJob["remoteType"],
    employmentType: ensureString(obj.employmentType, "job.employmentType") as BackendJob["employmentType"],
    experienceLevel: ensureString(obj.experienceLevel, "job.experienceLevel") as BackendJob["experienceLevel"],
    salaryMin: optionalNumberOrNull(obj.salaryMin),
    salaryMax: optionalNumberOrNull(obj.salaryMax),
    currency: optionalStringOrNull(obj.currency),
    applyUrl: optionalStringOrNull(obj.applyUrl),
    originalJobUrl: optionalStringOrNull(obj.originalJobUrl),
    source: optionalStringOrNull(obj.source),
    isNew: typeof obj.isNew === "boolean" ? obj.isNew : undefined,
    postedAt: typeof obj.postedAt === "string" ? obj.postedAt : undefined,
    company: typeof obj.company === "string" || isObject(obj.company) ? (obj.company as BackendJob["company"]) : undefined
  };
}

function parseJobsList(value: unknown): JobsListResponse {
  const obj = ensureObject(value, "jobs list");
  if (!Array.isArray(obj.items)) throw new Error("Invalid jobs list: items");
  return {
    total: ensureNumber(obj.total, "total"),
    page: ensureNumber(obj.page, "page"),
    limit: ensureNumber(obj.limit, "limit"),
    items: obj.items.map(parseBackendJob)
  };
}

export const __internal = {
  parseAuthResponse,
  parseAtsScore,
  parseImproveResume,
  parseJobsList
};

function buildQuery(params: JobFilters): string {
  const query = new URLSearchParams();

  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      query.set(key, String(value));
    }
  });

  const queryString = query.toString();
  return queryString ? `?${queryString}` : "";
}

export const backendApi = {
  health: () => request<{ status: string; service: string }>("/health"),

  register: (body: { name: string; email: string; password: string; role?: "candidate" | "employer" | "admin" }) =>
    request<unknown>("/api/auth/register", { method: "POST", body }).then(parseAuthResponse),

  login: (body: { email: string; password: string }) =>
    request<unknown>(
      "/api/auth/login",
      { method: "POST", body }
    ).then(parseAuthResponse),

  googleLogin: (body: { credential: string }) =>
    request<unknown>("/api/auth/google", { method: "POST", body }).then(parseAuthResponse),

  startRegisterOtp: (body: { name: string; email: string; password: string; role?: "candidate" | "employer" | "admin" }) =>
    request<{ message: string; sessionId: string; expiresInSeconds: number; devOtp?: string }>(
      "/api/auth/register/start",
      { method: "POST", body }
    ),

  verifyRegisterOtp: (body: { sessionId: string; otp: string }) =>
    request<{ accessToken: string; user: AuthUser }>(
      "/api/auth/register/verify",
      { method: "POST", body }
    ),  startForgotPasswordOtp: (body: { email: string }) =>
    request<{ message: string; sessionId: string; expiresInSeconds: number; devOtp?: string }>(
      "/api/auth/forgot-password/start",
      { method: "POST", body }
    ),

  verifyForgotPasswordOtp: (body: { sessionId: string; otp: string }) =>
    request<{ message: string }>(
      "/api/auth/forgot-password/verify",
      { method: "POST", body }
    ),

  resetPassword: (body: { sessionId: string; password: string }) =>
    request<{ message: string }>(
      "/api/auth/forgot-password/reset",
      { method: "POST", body }
    ),

  refresh: async () => ({ accessToken: await refreshAccessToken(API_BASE_URL) }),

  logout: () => request<void>("/api/auth/logout", { method: "POST" }),

  listJobs: (filters: JobFilters = {}) => request<unknown>(`/api/jobs${buildQuery(filters)}`).then(parseJobsList),

  getJobById: (jobId: string) => request<unknown>(`/api/jobs/${jobId}`).then(parseBackendJob),

  saveJob: (jobId: string, token: string) => request(`/api/jobs/${jobId}/save`, { method: "POST", token }),

  applyToJob: (jobId: string, token: string, resumeUrl?: string) =>
    request(`/api/jobs/${jobId}/apply`, {
      method: "POST",
      token,
      body: resumeUrl ? { resumeUrl } : {}
    }),

  getMyApplications: (token: string) => request(`/api/users/me/applications`, { token }),

  getMySavedJobs: (token: string) => request(`/api/users/me/saved-jobs`, { token }),

  getMe: (token: string) => request<unknown>(`/api/users/me`, { token }).then(parseAuthUser),

  updateProfile: (body: { name: string; phone?: string; location?: string; bio?: string; photoDataUrl?: string }, token: string) =>
    request<unknown>("/api/users/profile", { method: "PUT", body, token }).then(parseAuthUser),

  getAdminSignIns: (token: string) =>
    request<{ items: AdminSignInActivityItem[] }>(`/api/admin/signins`, { token }),

  getAtsScore: (body: { resumeText: string; jobDescription?: string }, token: string) =>
    request<unknown>("/api/ai/ats-score", { method: "POST", body, token }).then(parseAtsScore),

  improveResume: (body: {
    resumeText: string;
    jobDescription?: string;
    jobTitle?: string;
    focus?: "summary" | "bullets" | "full";
  }, token: string) => request<unknown>("/api/ai/improve-resume", { method: "POST", body, token }).then(parseImproveResume),

  translateResume: (body: {
    targetLanguage: "English" | "Hindi" | "Spanish" | "French";
    resume: {
      jobTitle: string;
      location: string;
      summary: string;
      experiences: Array<{ title: string; dates: string; bullets: string[] }>;
      projects: string[];
      certifications: string[];
      languages: string[];
      achievements: string[];
      volunteer: string[];
      skills: string[];
      hobbies: string[];
    };
  }, token: string) => request<TranslateResumeResponse>("/api/ai/translate-resume", { method: "POST", body, token }),

  publishPublicResume: (body: { slug: string; templateId: string; resumeData: unknown }) =>
    request<PublicResumeResponse>("/api/public-resumes", { method: "POST", body }),

  getPublicResume: (id: string) =>
    request<PublicResumeResponse>(`/api/public-resumes/${encodeURIComponent(id)}`),

  parseResume: (file: File, token: string) => {
    const formData = new FormData();
    formData.append("resume", file);
    return request<any>("/api/ai/parse-resume", {
      method: "POST",
      token,
      body: formData
    });
  },

  analyzeInterviewResume: (file: File, token: string) => {
    const formData = new FormData();
    formData.append("resume", file);
    return request<{ resumeId: string; parsedData: any }>("/api/interview/resume/analyze", {
      method: "POST",
      token,
      body: formData
    });
  },

  startInterviewSession: (body: {
    resumeId: string;
    targetRole: string;
    companyType: string;
    difficulty: string;
    style: string;
    durationMins: number;
    jobDescription?: string;
    interviewerPersona?: string;
    stressMode?: boolean;
  }, token: string) =>
    request<{ sessionId: string; firstQuestion: { id: string; text: string } }>("/api/interview/start", {
      method: "POST",
      token,
      body
    }),

  submitInterviewAnswer: (body: {
    sessionId: string;
    questionId: string;
    answerText: string;
    wpm?: number;
    fillerCount?: number;
    confidence?: number;
    durationSecs?: number;
  }, token: string) =>
    request<{ isComplete: boolean; reportId?: string; nextQuestion?: { id: string; questionText: string } }>("/api/interview/answer", {
      method: "POST",
      token,
      body
    }),

  completeInterviewSession: (sessionId: string, body: {
    wpm?: number;
    fillerCount?: number;
    confidence?: number;
  }, token: string) =>
    request<any>(`/api/interview/session/${sessionId}/complete`, {
      method: "POST",
      token,
      body
    }),

  getInterviewSession: (sessionId: string, token: string) =>
    request<any>(`/api/interview/session/${sessionId}`, { token }),

  getInterviewReport: (sessionId: string, token: string) =>
    request<any>(`/api/interview/report/${sessionId}`, { token }),

  getInterviewHistory: (token: string) =>
    request<any[]>("/api/interview/history", { token }),

  createCreditCheckoutSession: (packageKey: string, token: string) =>
    request<any>("/api/credits/checkout", {
      method: "POST",
      token,
      body: { packageKey }
    }),

  verifyCreditPayment: (body: { razorpayPaymentId: string; razorpayOrderId: string; razorpaySignature: string; packageKey: string }, token: string) =>
    request<any>("/api/credits/verify", {
      method: "POST",
      token,
      body
    }),

  getCreditTransactions: (token: string) =>
    request<{ balance: number; transactions: any[] }>("/api/credits/transactions", { token }),

  devAddCredits: (amount: number, token: string) =>
    request<any>("/api/credits/dev-add", {
      method: "POST",
      token,
      body: { amount }
    }),

  contactSupport: (body: { name: string; email: string; message: string }) =>
    request<{ success: boolean; message: string }>("/api/support/contact", {
      method: "POST",
      body
    }),

  enterprise: {
    getFilterOptions: (token?: string, signal?: AbortSignal) =>
      request<{
        programs: string[];
        courses: string[];
        sections: string[];
        batches: string[];
        departments: string[];
        cohorts: Array<{ program: string; course: string; section: string; batch: string }>;
      }>("/api/enterprise/filter-options", { token, signal }),

    getStats: (token?: string, signal?: AbortSignal) =>
      request<{
        students: { total: number; active: number };
        faculty: { total: number; active: number };
        credits: { balance: number; totalAllocated: number; totalDistributed: number };
        interviews: { totalSessions: number; completedSessions: number; avgScore: number };
      }>("/api/enterprise/stats", { token, signal }),

    listFaculty: (params: { page?: number; limit?: number; search?: string } = {}, token?: string) => {
      const q = new URLSearchParams();
      if (params.page) q.set("page", String(params.page));
      if (params.limit) q.set("limit", String(params.limit));
      if (params.search) q.set("search", params.search);
      return request<{ faculty: any[]; total: number; page: number; limit: number }>(
        `/api/enterprise/faculty?${q.toString()}`,
        { token }
      );
    },

    createFaculty: (body: {
      name: string;
      email: string;
      phone?: string;
      employeeId?: string;
      department?: string;
      designation?: string;
      isMainFaculty?: boolean;
      permissions?: string[];
      programAccess?: string[];
      courseAccess?: string[];
      sectionAccess?: string[];
      batchAccess?: string[];
      scopeUnrestricted?: boolean;
      cohortAccess?: Array<{ program: string; course: string; section: string; batch: string }>;
    }, token?: string) =>
      request<{
        success: true;
        facultyCreated: true;
        invitationSent: boolean;
        invitationStatus: "sent" | "delivery_failed";
        message: string;
        warning?: string;
        faculty: any;
      }>("/api/enterprise/faculty", {
        method: "POST",
        token,
        body
      }),

    resendFacultyInvite: (id: string, token?: string) =>
      request<{
        success: true;
        invitationSent: true;
        invitationStatus: "sent";
        message: string;
      }>(`/api/enterprise/faculty/${id}/resend-invite`, {
        method: "POST",
        token,
      }),

    updateFaculty: (id: string, body: any, token?: string) =>
      request<any>(`/api/enterprise/faculty/${id}`, {
        method: "PUT",
        token,
        body
      }),

    deleteFaculty: (id: string, token?: string) =>
      request<any>(`/api/enterprise/faculty/${id}`, {
        method: "DELETE",
        token
      }),

    listStudents: (params: {
      page?: number;
      limit?: number;
      search?: string;
      program?: string;
      course?: string;
      section?: string;
      batch?: string;
      status?: string;
    } = {}, token?: string, signal?: AbortSignal) => {
      const q = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
      });
      return request<{ students: any[]; total: number; page: number; limit: number; totalPages: number }>(
        `/api/enterprise/students?${q.toString()}`,
        { token, signal }
      );
    },

    createStudent: (body: {
      name: string;
      email: string;
      phone?: string;
      enrollmentNumber: string;
      program: string;
      course: string;
      department?: string;
      section: string;
      batch: string;
      academicYear?: string;
      semester?: number;
      gender?: string;
      initialCredits?: number;
    }, token?: string, idempotencyKey?: string) =>
      request<StudentCreationResponse>("/api/enterprise/students", {
        method: "POST",
        token,
        body,
        idempotencyKey,
      }),

    bulkImportStudents: (
      students: any[],
      options?: { atomic?: boolean; initialCredits?: number },
      token?: string
    ) =>
      request<{
        success: boolean;
        message?: string;
        totalProcessed: number;
        totalCreated: number;
        totalFailed: number;
        emailsSent: number;
        emailsFailed: number;
        errors: Array<{ row: number; email?: string; enrollmentNumber?: string; reason: string }>;
        createdStudents: any[];
      }>("/api/enterprise/students/bulk-import", {
        method: "POST",
        token,
        body: {
          students,
          atomic: options?.atomic,
          initialCredits: options?.initialCredits,
        },
      }),

    bulkImportFile: (
      file: File,
      options?: { atomic?: boolean; initialCredits?: number },
      token?: string
    ) => {
      const formData = new FormData();
      formData.append("file", file);
      if (options?.atomic !== undefined) {
        formData.append("atomic", String(options.atomic));
      }
      if (options?.initialCredits !== undefined) {
        formData.append("initialCredits", String(options.initialCredits));
      }
      return request<{
        success: boolean;
        message?: string;
        totalProcessed: number;
        totalCreated: number;
        totalFailed: number;
        emailsSent: number;
        emailsFailed: number;
        errors: Array<{ row: number; email?: string; enrollmentNumber?: string; reason: string }>;
        createdStudents: any[];
      }>("/api/enterprise/students/bulk-import-file", {
        method: "POST",
        token,
        body: formData,
      });
    },

    resendStudentInvite: (studentId: string, token?: string) =>
      request<StudentInvitationResponse>(`/api/enterprise/students/${studentId}/resend-invite`, {
        method: "POST",
        token,
      }),

    getStudentDetails: (id: string, token?: string) =>
      request<any>(`/api/enterprise/students/${id}`, { token }),

    updateStudent: (id: string, body: any, token?: string) =>
      request<any>(`/api/enterprise/students/${id}`, {
        method: "PUT",
        token,
        body
      }),

    deleteStudent: (id: string, token?: string) =>
      request<any>(`/api/enterprise/students/${id}`, {
        method: "DELETE",
        token
      }),

    previewCreditDistribution: (body: {
      creditsPerStudent: number;
      program?: string;
      course?: string;
      section?: string;
      batch?: string;
    }, token?: string) =>
      request<{
        matchingStudentsCount: number;
        creditsPerStudent: number;
        totalCreditsNeeded: number;
        currentCollegeBalance: number;
        hasSufficientBalance: boolean;
        balanceAfterDistribution: number;
      }>("/api/enterprise/credits/preview-distribution", {
        method: "POST",
        token,
        body
      }),

    distributeCredits: (body: {
      creditsPerStudent: number;
      reason: string;
      program?: string;
      course?: string;
      section?: string;
      batch?: string;
    }, token: string | undefined, idempotencyKey: string) =>
      request<{
        success: boolean;
        message: string;
        creditedCount: number;
        totalCreditsDeducted: number;
        newCollegeBalance: number;
      }>("/api/enterprise/credits/distribute", {
        method: "POST",
        token,
        idempotencyKey,
        body
      }),

    assignStudentCredits: (body: {
      studentId: string;
      amount: number;
      reason: string;
    }, token: string | undefined, idempotencyKey: string) =>
      request<any>("/api/enterprise/credits/assign-student", {
        method: "POST",
        token,
        idempotencyKey,
        body
      }),

    getCreditLedger: (params: {
      page?: number;
      limit?: number;
      type?: string;
      search?: string;
      studentId?: string;
      program?: string;
      course?: string;
      section?: string;
      batch?: string;
      startDate?: string;
      endDate?: string;
    } = {}, token?: string) => {
      const q = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
      });
      return request<CreditLedgerResponse>(`/api/enterprise/credits/ledger?${q.toString()}`, { token });
    },

    getReports: (params: {
      page?: number;
      limit?: number;
      program?: string;
      course?: string;
      section?: string;
      batch?: string;
      minScore?: number;
      maxScore?: number;
      search?: string;
      startDate?: string;
      endDate?: string;
    } = {}, token?: string, signal?: AbortSignal) => {
      const q = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
      });
      return request<EnterpriseReportsResponse>(`/api/enterprise/reports?${q.toString()}`, { token, signal });
    },

    getStudentReportSummaries: (params: { page?: number; limit?: number; search?: string; program?: string; course?: string; section?: string; batch?: string } = {}, token?: string, signal?: AbortSignal) => {
      const query = new URLSearchParams({ view: "students" });
      Object.entries(params).forEach(([key, value]) => { if (value !== undefined && value !== "") query.set(key, String(value)); });
      return request<{ reports: EnterpriseStudentReportSummary[]; total: number }>(`/api/enterprise/reports?${query}`, { token, signal });
    },


    // yhaa se interview aarahe hai
    getStudentInterviews: (studentId: string, page: number, token: string, signal?: AbortSignal) =>
      request<StudentInterviewHistory>(`/api/enterprise/students/${encodeURIComponent(studentId)}/interviews?page=${page}&limit=10`, { token, signal }),

    getStudentInterviewReport: (studentId: string, sessionId: string, token: string, signal?: AbortSignal) =>
      request<any>(`/api/enterprise/students/${encodeURIComponent(studentId)}/interviews/${encodeURIComponent(sessionId)}/report`, { token, signal }),

    downloadInterviewPdf: async (studentId: string, sessionId: string, token: string) => {
      const response = await authenticatedResponse(`/api/enterprise/students/${encodeURIComponent(studentId)}/interviews/${encodeURIComponent(sessionId)}/report/pdf`, { token });
      await downloadExportResponse(response, "pdf");
    },

    downloadInterviewZip: async (studentId: string, selection: { mode: "all" } | { mode: "selected"; sessionIds: string[] }, token: string) => {
      const response = await authenticatedResponse(`/api/enterprise/students/${encodeURIComponent(studentId)}/reports/export`, {
        token, method: "POST", body: selection,
      });
      await downloadExportResponse(response, "zip");
    },

    getReportSummary: (params: {
      search?: string;
      view?: "students" | "reports";
      program?: string;
      course?: string;
      section?: string;
      batch?: string;
    } = {}, token?: string, signal?: AbortSignal) => {
      const q = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
      });
      return request<{
        totalReports: number;
        averageOverallScore: number;
        scoreDistribution: { label: string; count: number }[];
      }>(`/api/enterprise/reports/summary?${q.toString()}`, { token, signal });
    },

    exportReportsUrl: (params: {
      format?: 'csv' | 'xlsx';
      program?: string;
      course?: string;
      section?: string;
      batch?: string;
      status?: string;
      search?: string;
    } = {}) => {
      const q = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
      });
      return `${API_BASE_URL}/api/enterprise/reports/export?${q.toString()}`;
    },

    downloadReports: async (params: {
      format?: 'csv' | 'xlsx';
      program?: string;
      course?: string;
      section?: string;
      batch?: string;
      status?: string;
      search?: string;
      scoreTier?: string;
      minScore?: number;
      maxScore?: number;
      startDate?: string;
      endDate?: string;
      reportType?: string;
      view?: string;
    } = {}, token?: string) => {
      const q = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
      });
      const response = await authenticatedResponse(`/api/enterprise/reports/export?${q.toString()}`, { token });
      await downloadExportResponse(response, params.format === "xlsx" ? "xlsx" : "csv");
    },

    getAuditLogs: (params: {
      page?: number;
      limit?: number;
      action?: string;
      search?: string;
      startDate?: string;
      endDate?: string;
    } = {}, token?: string, signal?: AbortSignal) => {
      const q = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
      });
      return request<EnterpriseAuditLogsResponse>(`/api/enterprise/audit-logs?${q.toString()}`, { token, signal });
    },

    verifyInvitation: (tokenHash: string) =>
      request<{
        valid: boolean;
        invitation: {
          email: string;
          role: string;
          collegeName: string;
          metadata?: any;
        };
      }>(`/api/auth/invitations/verify/${tokenHash}`),

    acceptInvitation: (body: { tokenHash: string; password: string; name?: string }) =>
      request<{
        success: boolean;
        message: string;
        accessToken: string;
        user: AuthUser;
      }>("/api/auth/invitations/accept", {
        method: "POST",
        body
      })
  }
};

export function mapBackendJobToUiJob(job: BackendJob): {
  id: string;
  title: string;
  company: string;
  companyUrl?: string;
  location: string;
  type: string;
  salary: string;
  match: number;
  skills: string[];
  url?: string;
  originalJobUrl?: string;
  source?: string;
  isNew?: boolean;
  postedAt?: string;
} {
  const formatSalaryAmount = (amount: number, currency: string) => {
    if (currency === "INR") {
      if (amount >= 10000000) {
        return `Rs ${(amount / 10000000).toFixed(amount % 10000000 === 0 ? 0 : 1)} Cr`;
      }
      if (amount >= 100000) {
        return `Rs ${(amount / 100000).toFixed(amount % 100000 === 0 ? 0 : 1)} L`;
      }
    }

    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: 0,
      notation: "compact"
    }).format(amount);
  };

  const location = [job.city, job.state, job.country].filter(Boolean).join(", ") || "Remote / Global";
  const salary =
    job.salaryMin && job.salaryMax
      ? `${formatSalaryAmount(job.salaryMin, job.currency ?? "INR")} - ${formatSalaryAmount(job.salaryMax, job.currency ?? "INR")}`
      : "Competitive";

  return {
    id: job.id,
    title: job.title,
    company: typeof job.company === "string" ? job.company : job.company?.name ?? "Unknown Company",
    companyUrl: typeof job.company === "string" ? undefined : job.company?.website ?? undefined,
    location,
    type: job.remoteType,
    salary,
    match: 82,
    skills: [job.employmentType, job.experienceLevel].map((value) => value.replace("_", " ")),
    url: job.applyUrl ?? undefined,
    originalJobUrl: job.originalJobUrl ?? undefined,
    source: job.source ?? undefined,
    isNew: job.isNew,
    postedAt: job.postedAt
  };
}
