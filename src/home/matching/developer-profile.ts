declare const SUPABASE_STORAGE_KEY: string; // @DEV: passed in at build time check build/esbuild-build.ts

const MATCH_PROFILE_STORAGE_KEY = "devpoolMatchProfile";
const MAX_PROFILE_TERMS = 40;

export interface DeveloperMatchProfile {
  terms: string[];
  repositories: string[];
  updatedAt: number;
}

interface ScrapedIssueProfileSource {
  markdown?: string | null;
  plaintext?: string | null;
  repository?: string | null;
}

interface DeveloperMatchProfileScope {
  storage?: Storage | null;
  username?: string | null;
}

const STOP_WORDS = new Set([
  "about",
  "after",
  "again",
  "against",
  "also",
  "because",
  "before",
  "being",
  "between",
  "could",
  "for",
  "from",
  "have",
  "into",
  "issue",
  "make",
  "more",
  "only",
  "should",
  "task",
  "that",
  "their",
  "there",
  "these",
  "this",
  "through",
  "with",
  "would",
]);

export function buildDeveloperMatchProfile(issues: ScrapedIssueProfileSource[], updatedAt = Date.now()): DeveloperMatchProfile {
  const termCounts = new Map<string, number>();
  const repositories = new Set<string>();

  for (const issue of issues) {
    const repository = issue.repository?.trim().toLowerCase();
    if (repository) repositories.add(repository);

    const text = [issue.plaintext, issue.markdown].filter(Boolean).join(" ");
    for (const term of tokenizeProfileText(text)) {
      termCounts.set(term, (termCounts.get(term) ?? 0) + 1);
    }
  }

  const terms = [...termCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_PROFILE_TERMS)
    .map(([term]) => term);

  return {
    terms,
    repositories: [...repositories].sort(),
    updatedAt,
  };
}

export function saveDeveloperMatchProfile(profile: DeveloperMatchProfile, { storage = getBrowserStorage(), username }: DeveloperMatchProfileScope = {}) {
  const owner = normalizeUsername(username) ?? getSignedInUsername(storage);
  if (!storage || !owner || profile.terms.length === 0) return;

  try {
    storage.setItem(profileStorageKey(owner), JSON.stringify(profile));
  } catch {
    // Storage may be full or unavailable; matching falls back to the opportunity score.
  }
}

export function loadDeveloperMatchProfile({ storage = getBrowserStorage(), username }: DeveloperMatchProfileScope = {}): DeveloperMatchProfile | null {
  // Profile entries are scoped to the signed-in account so one user's derived
  // profile is never applied to a later user's session on the same browser.
  const owner = normalizeUsername(username) ?? getSignedInUsername(storage);
  if (!storage || !owner) return null;

  try {
    const raw = storage.getItem(profileStorageKey(owner));
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.terms)) return null;

    return {
      terms: parsed.terms.filter((term: unknown): term is string => typeof term === "string"),
      repositories: Array.isArray(parsed.repositories) ? parsed.repositories.filter((repo: unknown): repo is string => typeof repo === "string") : [],
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

function profileStorageKey(owner: string): string {
  return `${MATCH_PROFILE_STORAGE_KEY}:${owner}`;
}

function getSignedInUsername(storage: Storage | null): string | null {
  if (!storage) return null;

  try {
    // Read only the app's configured Supabase session key. Scanning for other
    // "sb-*-auth-token" entries could select a stale or foreign project account.
    return readUsernameFromSession(storage.getItem(`sb-${SUPABASE_STORAGE_KEY}-auth-token`));
  } catch {
    return null;
  }
}

function readUsernameFromSession(raw: string | null): string | null {
  if (!raw) return null;

  try {
    const session = JSON.parse(raw);
    const metadata = session?.user?.user_metadata;
    return normalizeUsername(metadata?.user_name ?? metadata?.preferred_username);
  } catch {
    return null;
  }
}

function normalizeUsername(username: string | null | undefined): string | null {
  const normalized = username?.trim().toLowerCase();
  return normalized ? normalized : null;
}

function tokenizeProfileText(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^a-z0-9#+.\s-]/g, " ")
    .split(/\s+/)
    .map((term) => term.replace(/^-+|-+$/g, ""))
    .filter((term) => term.length > 2 && !STOP_WORDS.has(term) && !/^\d+$/.test(term));
}

function getBrowserStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage === "undefined" ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}
