/// <reference lib="deno.ns" />
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import type { GitHubIssue } from "../src/home/github-types.ts";
import type { DeveloperMatchProfile } from "../src/home/matching/developer-profile.ts";
import { sortIssuesByMatch } from "../src/home/matching/sort-issues-by-match.ts";

const FIXED_UPDATED_AT = "2026-06-01T00:00:00.000Z";

function issue(partial: Partial<GitHubIssue> & Pick<GitHubIssue, "number" | "title">): GitHubIssue {
  return {
    id: partial.number,
    node_id: `n${partial.number}`,
    body: null,
    labels: [],
    repository_url: "https://github.com/ubiquity/work.ubq.fi",
    html_url: "",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: FIXED_UPDATED_AT,
    ...partial,
  } as GitHubIssue;
}

const profile: DeveloperMatchProfile = {
  terms: ["deno", "routing", "supabase"],
  repositories: ["ubiquity/work.ubq.fi"],
  updatedAt: 1,
};

const emptyProfile: DeveloperMatchProfile = { terms: [], repositories: [], updatedAt: 0 };

Deno.test("sortIssuesByMatch rewards profile terms in task content", () => {
  const matching = issue({
    number: 1,
    title: "Add Deno routing fallback",
    body: "Supabase login should gracefully recover",
    labels: ["Price: 450 USD", "Priority: 3 (High)", "Time: <4 Hours"],
  });
  const unrelated = issue({
    number: 2,
    title: "Polish copy",
    body: "Small text update",
    labels: ["Price: 450 USD", "Priority: 3 (High)", "Time: <4 Hours"],
  });

  assertEquals(
    sortIssuesByMatch([unrelated, matching], profile).map((item) => item.number),
    [1, 2]
  );
});

Deno.test("sortIssuesByMatch ranks profile matches above higher-value unrelated tasks", () => {
  const matching = issue({
    number: 1,
    title: "Deno routing fallback",
    labels: ["Price: 150 USD", "Priority: 2 (Medium)", "Time: <2 Hours"],
  });
  const expensive = issue({
    number: 2,
    title: "Marketing campaign copy",
    labels: ["Price: 900 USD", "Priority: 3 (High)", "Time: <1 Day"],
  });

  assertEquals(
    sortIssuesByMatch([expensive, matching], profile).map((item) => item.number),
    [1, 2]
  );
});

Deno.test("sortIssuesByMatch falls back to the opportunity score for null or empty profiles", () => {
  const highPriority = issue({
    number: 1,
    title: "Small urgent task",
    labels: ["Price: 75 USD", "Priority: 3 (High)", "Time: <1 Hour"],
  });
  const lowPriority = issue({
    number: 2,
    title: "Larger slow task",
    labels: ["Price: 75 USD", "Priority: 1 (Normal)", "Time: <1 Day"],
  });

  assertEquals(
    sortIssuesByMatch([lowPriority, highPriority], null).map((item) => item.number),
    [1, 2]
  );
  assertEquals(
    sortIssuesByMatch([lowPriority, highPriority], emptyProfile).map((item) => item.number),
    [1, 2]
  );
});

Deno.test("sortIssuesByMatch rewards tasks from profile repositories", () => {
  const inProfileRepository = issue({
    number: 1,
    title: "Unrelated task",
    repository_url: "https://github.com/ubiquity/work.ubq.fi",
    labels: ["Price: 100 USD"],
  });
  const otherRepository = issue({
    number: 2,
    title: "Unrelated task",
    repository_url: "https://github.com/other/repo",
    labels: ["Price: 100 USD"],
  });
  const repositoryProfile: DeveloperMatchProfile = { terms: [], repositories: ["ubiquity/work.ubq.fi"], updatedAt: 1 };

  assertEquals(
    sortIssuesByMatch([otherRepository, inProfileRepository], repositoryProfile).map((item) => item.number),
    [1, 2]
  );
});

Deno.test("sortIssuesByMatch orders equally scored tasks by most recent update", () => {
  const older = issue({ number: 1, title: "Task", labels: ["Price: 100 USD"], updated_at: "2020-01-01T00:00:00.000Z" });
  const newer = issue({ number: 2, title: "Task", labels: ["Price: 100 USD"], updated_at: "2020-02-01T00:00:00.000Z" });

  assertEquals(
    sortIssuesByMatch([older, newer], emptyProfile).map((item) => item.number),
    [2, 1]
  );
});
