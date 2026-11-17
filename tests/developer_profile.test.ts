/// <reference lib="deno.ns" />
import { assertEquals, assertFalse } from "https://deno.land/std@0.224.0/assert/mod.ts";
import type { DeveloperMatchProfile } from "../src/home/matching/developer-profile.ts";
import { buildDeveloperMatchProfile, loadDeveloperMatchProfile, saveDeveloperMatchProfile } from "../src/home/matching/developer-profile.ts";

// Build-time define normally injected by build/esbuild-build.ts.
Object.assign(globalThis, { SUPABASE_STORAGE_KEY: "test-project" });

const SESSION_KEY = "sb-test-project-auth-token";
const STALE_SESSION_KEY = "sb-stale-project-auth-token";
const FOREIGN_SESSION_KEY = "sb-foreign-project-auth-token";

function createStorage(): Storage {
  const entries = new Map<string, string>();
  return {
    get length() {
      return entries.size;
    },
    clear() {
      entries.clear();
    },
    getItem(key) {
      return entries.get(key) ?? null;
    },
    key(index) {
      return [...entries.keys()][index] ?? null;
    },
    removeItem(key) {
      entries.delete(key);
    },
    setItem(key, value) {
      entries.set(key, value);
    },
  };
}

function session(username: string): string {
  return JSON.stringify({ user: { user_metadata: { user_name: username } } });
}

function overwriteStoredProfile(storage: Storage, value: string) {
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key && key !== SESSION_KEY) {
      storage.setItem(key, value);
      return;
    }
  }
  throw new Error("Expected a stored match profile");
}

const profile: DeveloperMatchProfile = {
  terms: ["deno"],
  repositories: ["ubiquity/work.ubq.fi"],
  updatedAt: 2,
};

Deno.test("buildDeveloperMatchProfile ranks repeated terms, normalizes repositories, and drops stop words", () => {
  const result = buildDeveloperMatchProfile(
    [
      {
        plaintext: "Fix Deno routing and Supabase validation for preview deployments",
        repository: " Ubiquity/Work.UBQ.FI ",
      },
      {
        plaintext: "Add deterministic Deno tests for routing fallback behavior",
        repository: "ubiquity/work.ubq.fi",
      },
    ],
    123
  );

  assertEquals(result.updatedAt, 123);
  assertEquals(result.repositories, ["ubiquity/work.ubq.fi"]);
  assertEquals(result.terms.slice(0, 2), ["deno", "routing"]);
  assertFalse(result.terms.includes("for"));
});

Deno.test("buildDeveloperMatchProfile caps stored terms", () => {
  const plaintext = Array.from({ length: 45 }, (_, index) => `term${index}`).join(" ");
  const result = buildDeveloperMatchProfile([{ plaintext }], 1);

  assertEquals(result.terms.length, 40);
  assertEquals(result.terms[0], "term0");
});

Deno.test("saveDeveloperMatchProfile skips empty profiles and round-trips owner-scoped profiles", () => {
  const storage = createStorage();

  saveDeveloperMatchProfile({ terms: [], repositories: [], updatedAt: 1 }, { storage, username: "alice" });
  assertEquals(loadDeveloperMatchProfile({ storage, username: "alice" }), null);

  saveDeveloperMatchProfile(profile, { storage, username: "Alice" });
  assertEquals(loadDeveloperMatchProfile({ storage, username: "alice" }), profile);
});

Deno.test("loadDeveloperMatchProfile does not return another account's profile", () => {
  const storage = createStorage();
  saveDeveloperMatchProfile(profile, { storage, username: "alice" });

  assertEquals(loadDeveloperMatchProfile({ storage, username: "bob" }), null);
  assertEquals(loadDeveloperMatchProfile({ storage, username: "alice" }), profile);
});

Deno.test("loadDeveloperMatchProfile follows the signed-in session and drops the profile after an account switch", () => {
  const storage = createStorage();
  storage.setItem(SESSION_KEY, session("alice"));

  saveDeveloperMatchProfile(profile, { storage });
  assertEquals(loadDeveloperMatchProfile({ storage }), profile);

  storage.setItem(SESSION_KEY, session("bob"));
  assertEquals(loadDeveloperMatchProfile({ storage }), null);
});

Deno.test("loadDeveloperMatchProfile ignores stale and foreign cached sessions", () => {
  const storage = createStorage();
  const staleProfile: DeveloperMatchProfile = { terms: ["stale"], repositories: [], updatedAt: 1 };
  const currentProfile: DeveloperMatchProfile = { terms: ["current"], repositories: [], updatedAt: 2 };

  storage.setItem(STALE_SESSION_KEY, session("alice"));
  storage.setItem(FOREIGN_SESSION_KEY, session("carol"));
  storage.setItem(SESSION_KEY, session("bob"));
  saveDeveloperMatchProfile(staleProfile, { storage, username: "alice" });
  saveDeveloperMatchProfile(currentProfile, { storage });

  assertEquals(loadDeveloperMatchProfile({ storage }), currentProfile);

  storage.removeItem(SESSION_KEY);
  assertEquals(loadDeveloperMatchProfile({ storage }), null);
});

Deno.test("loadDeveloperMatchProfile returns null without a signed-in session", () => {
  const storage = createStorage();
  saveDeveloperMatchProfile(profile, { storage, username: "alice" });

  assertEquals(loadDeveloperMatchProfile({ storage }), null);
});

function failStorageWrite(): never {
  throw new Error("QuotaExceededError");
}

Deno.test("saveDeveloperMatchProfile ignores storage write failures", () => {
  const storage = createStorage();
  storage.setItem(SESSION_KEY, session("alice"));
  storage.setItem = failStorageWrite;

  saveDeveloperMatchProfile(profile, { storage });

  assertEquals(loadDeveloperMatchProfile({ storage }), null);
});

Deno.test("loadDeveloperMatchProfile sanitizes malformed profile data and session payloads", () => {
  const storage = createStorage();
  storage.setItem(SESSION_KEY, JSON.stringify({ user: { user_metadata: { preferred_username: "alice" } } }));
  saveDeveloperMatchProfile(profile, { storage });
  assertEquals(loadDeveloperMatchProfile({ storage }), profile);

  overwriteStoredProfile(storage, JSON.stringify({ terms: ["deno", 7, null], repositories: "nope", updatedAt: "2" }));
  assertEquals(loadDeveloperMatchProfile({ storage }), { terms: ["deno"], repositories: [], updatedAt: 0 });

  storage.setItem(SESSION_KEY, "{not json");
  assertEquals(loadDeveloperMatchProfile({ storage }), null);

  storage.setItem(SESSION_KEY, session("alice"));
  overwriteStoredProfile(storage, "{not json");
  assertEquals(loadDeveloperMatchProfile({ storage }), null);
});
