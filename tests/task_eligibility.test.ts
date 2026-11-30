/// <reference lib="deno.ns" />
import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { filterIssuesByAvailability } from "../src/home/sorting/filter-issues-by-availability.ts";
import { sortIssuesByPrice } from "../src/home/sorting/sort-issues-by-price.ts";
import { TaskEligibility } from "../src/home/task-eligibility.ts";
import type { GitHubIssue } from "../src/home/github-types.ts";

function issue(number: number, price?: string, repository = "org/repo"): GitHubIssue {
  return {
    id: number,
    node_id: `n${number}`,
    number,
    title: "Task",
    labels: price === undefined ? [] : [price],
    repository_url: `https://github.com/${repository}`,
    html_url: `https://github.com/${repository}/issues/${number}`,
    created_at: "2025-01-01T00:00:00Z",
    updated_at: "2025-01-01T00:00:00Z",
  };
}

function config(price: unknown, plugin = "ubiquity-os-marketplace/command-start-stop@development", collaboratorPrice?: unknown) {
  return { plugins: { [plugin]: { with: { taskAccessControl: { contributor: { usdPriceMax: price }, collaborator: { usdPriceMax: collaboratorPrice } } } } } };
}

function usesConfig(price: unknown, plugin = "https://ubiquity-os-command-start-stop-main.ubiquity.workers.dev", collaboratorPrice?: unknown) {
  return {
    plugins: [
      { uses: [{ plugin: "ubiquity-os-marketplace/daemon-pricing@main" }] },
      {
        uses: [
          { plugin: "ubiquity-os-marketplace/command-wallet@main", with: { taskAccessControl: { usdPriceMax: { contributor: 0 } } } },
          { plugin, with: { taskAccessControl: { usdPriceMax: { contributor: price, collaborator: collaboratorPrice } } } },
        ],
      },
    ],
  };
}

const orgConfig = "/repos/org/.github/contents/.github/.ubiquity-os.config.yml";
const repoConfig = "/repos/org/repo/contents/.github/.ubiquity-os.config.yml";
const membership = "/user/memberships/orgs/org";

type Reply = { status: number; body?: unknown };

function mockGitHub(replies: Record<string, unknown | Reply>) {
  const calls: { path: string; headers: Headers }[] = [];
  function fetcher(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = new URL(String(input));
    strictEqual(url.origin, "https://api.github.com");
    strictEqual(url.search, "");
    calls.push({ path: url.pathname, headers: new Headers(init?.headers) });
    const value = replies[url.pathname] ?? { status: 404 };
    const reply = value !== null && typeof value === "object" && "status" in value ? (value as Reply) : { status: 200, body: value };
    return Promise.resolve(new Response(JSON.stringify(reply.body ?? null), { status: reply.status }));
  }
  return { eligibility: new TaskEligibility(JSON.parse, fetcher), calls };
}

function numbers(issues: GitHubIssue[]) {
  return issues.map((task) => task.number);
}

Deno.test("active organization members use unlimited access when collaborator caps are absent", async () => {
  const { eligibility, calls } = mockGitHub({ [membership]: { state: "active" }, [orgConfig]: config(100) });
  const tasks = [issue(1, "Price: 10000 USD"), issue(2, "Price: 20000 USD", "org/other")];
  deepStrictEqual(await eligibility.filter(tasks, "member-session"), tasks);
  deepStrictEqual(
    calls.map((call) => call.path).sort(),
    [membership, orgConfig, repoConfig, "/repos/org/other/contents/.github/.ubiquity-os.config.yml"].sort()
  );
  strictEqual(calls[0].headers.get("Authorization"), "Bearer member-session");
});

Deno.test("outside repository collaborators bypass contributor caps only in their repository", async () => {
  const { eligibility, calls } = mockGitHub({
    [membership]: { status: 404 },
    "/repos/org/repo": { permissions: { push: true } },
    "/repos/org/other": { permissions: { pull: true } },
    [orgConfig]: config(100),
  });
  const tasks = [issue(1, "Price: 1000 USD"), issue(2, "Price: 1000 USD", "org/other"), issue(3, "Price: 100 USD", "org/other")];
  deepStrictEqual(numbers(await eligibility.filter(tasks, "outside-collaborator")), [1, 3]);
  strictEqual(calls.filter((call) => call.path === membership).length, 1);
  strictEqual(calls.filter((call) => call.path === repoConfig).length, 1);
});

Deno.test("USD-suffixed prices are eligible within each viewer role limit", async () => {
  for (const token of [null, "contributor", "member", "collaborator"]) {
    const { eligibility } = mockGitHub({
      [membership]: { state: token === "member" ? "active" : "pending" },
      "/repos/org/repo": { permissions: { push: token === "collaborator" } },
      [repoConfig]: usesConfig(1600, undefined, 1600),
    });
    const tasks = [issue(1, "Price: 1600 USD"), issue(2, "Price: 1601 USD"), issue(3), issue(4, "Price: invalid USD"), issue(5, "Price: 1,600.01 USD")];
    tasks[2].labels = [{ name: "Price: 1,600.00 USD" }];
    deepStrictEqual(numbers(await eligibility.filter(tasks, token)), [1, 3], token ?? "anonymous");
  }
});

Deno.test("organization members respect repository and organization collaborator caps", async () => {
  const { eligibility } = mockGitHub({
    [membership]: { state: "active" },
    [orgConfig]: usesConfig(10, undefined, 2000),
    [repoConfig]: usesConfig(5, undefined, 1000.5),
  });
  const tasks = [issue(1, "Price: 1,000.50"), issue(2, "Price: 1,000.51"), issue(3, "Price: 2000", "org/other"), issue(4, "Price: 2001", "org/other")];
  deepStrictEqual(numbers(await eligibility.filter(tasks, "member-session")), [1, 3]);
});

Deno.test("outside collaborators respect finite limits only in writable repositories", async () => {
  for (const permission of ["push", "admin", "maintain"]) {
    const { eligibility } = mockGitHub({
      "/repos/org/repo": { permissions: { [permission]: true } },
      "/repos/org/other": { permissions: { pull: true } },
      [orgConfig]: usesConfig(25, undefined, 100),
      [repoConfig]: usesConfig(10, undefined, 50),
    });
    const tasks = [
      issue(1, "Price: 50"),
      issue(2, "Price: 51"),
      issue(3, "Price: 100", "org/other"),
      issue(4, "Price: 25", "org/other"),
      issue(5, "Price: 26", "org/other"),
    ];
    deepStrictEqual(numbers(await eligibility.filter(tasks, "collaborator-session")), [1, 4], permission);
  }
});

Deno.test("repository contributor-only settings retain organization collaborator limits", async () => {
  const { eligibility } = mockGitHub({
    [membership]: { state: "active" },
    [orgConfig]: usesConfig(10, undefined, 100),
    [repoConfig]: usesConfig(1000),
  });
  deepStrictEqual(numbers(await eligibility.filter([issue(1, "Price: 100"), issue(2, "Price: 101")], "member-session")), [1]);
});

Deno.test("legacy role-based settings apply collaborator limits", async () => {
  const { eligibility } = mockGitHub({
    [membership]: { state: "active" },
    [orgConfig]: config(10, undefined, 200),
    [repoConfig]: config(5, undefined, 100),
  });
  const tasks = [issue(1, "Price: 100"), issue(2, "Price: 101"), issue(3, "Price: 200", "org/other"), issue(4, "Price: 201", "org/other")];
  deepStrictEqual(numbers(await eligibility.filter(tasks, "member-session")), [1, 3]);
});

Deno.test("zero and negative collaborator limits are enforced", async () => {
  for (const price of [0, -1]) {
    for (const token of ["member", "collaborator"]) {
      const { eligibility } = mockGitHub({
        [membership]: { state: token === "member" ? "active" : "pending" },
        "/repos/org/repo": { permissions: { push: true } },
        [repoConfig]: usesConfig(100, undefined, price),
      });
      deepStrictEqual(numbers(await eligibility.filter([issue(1), issue(2, "Price: 0"), issue(3, "Price: 1")], token)), price === 0 ? [1, 2] : []);
    }
  }
});

Deno.test("invalid collaborator limits cannot silently disable gating", async () => {
  for (const price of ["100", null, NaN]) {
    const { eligibility } = mockGitHub({ [membership]: { state: "active" }, [repoConfig]: usesConfig(100, undefined, price) });
    deepStrictEqual(await eligibility.filter([issue(1, "Price: 1")], "member-session"), []);
  }
});

Deno.test("pending members and read-only viewers are subject to the contributor cap", async () => {
  const { eligibility } = mockGitHub({
    [membership]: { state: "pending" },
    "/repos/org/repo": { permissions: { pull: true, push: false } },
    [orgConfig]: config(100),
  });
  deepStrictEqual(numbers(await eligibility.filter([issue(1, "Price: 100"), issue(2, "Price: 101")], "read-only")), [1]);
});

Deno.test("repository settings override organization settings and prices include decimals and commas", async () => {
  const { eligibility } = mockGitHub({ [orgConfig]: config(2000), [repoConfig]: config(1000.5) });
  const tasks = [issue(1, "Price: 1,000.50"), issue(2, "Price: 1,000.51"), issue(3, "Price: 0"), issue(4), issue(5, "Price: invalid")];
  tasks[0].labels = [{ name: "Price: 1,000.50" }];
  deepStrictEqual(numbers(await eligibility.filter(tasks, null)), [1, 3, 4]);
});

Deno.test("unrelated repository overrides retain the organization contributor limit", async () => {
  const repositorySettings = { plugins: { "ubiquity-os-marketplace/command-start-stop": { with: { maxConcurrentTasks: 2 } } } };
  const { eligibility } = mockGitHub({ [orgConfig]: config(50), [repoConfig]: repositorySettings });
  deepStrictEqual(numbers(await eligibility.filter([issue(1, "Price: 50"), issue(2, "Price: 51")], null)), [1]);
});

Deno.test("zero and negative caps are preserved rather than treated as missing", async () => {
  const tasks = [issue(1), issue(2, "Price: 0"), issue(3, "Price: 1")];
  const zero = mockGitHub({ [repoConfig]: config(0) });
  deepStrictEqual(numbers(await zero.eligibility.filter(tasks, null)), [1, 2]);
  const negative = mockGitHub({ [orgConfig]: config(-1) });
  deepStrictEqual(await negative.eligibility.filter(tasks, null), []);
});

Deno.test("absent task access configuration uses the plugin's unlimited default", async () => {
  const { eligibility } = mockGitHub({ [repoConfig]: { plugins: { "other/plugin": { with: { usdPriceMax: 1 } } } } });
  const tasks = [issue(1, "Price: 1000000 USD")];
  deepStrictEqual(await eligibility.filter(tasks, null), tasks);
});

Deno.test("worker URL and uses-list configurations are recognized", async () => {
  const worker = mockGitHub({ [orgConfig]: config(25, "https://command-start-stop.ubiquity.workers.dev/") });
  deepStrictEqual(numbers(await worker.eligibility.filter([issue(1, "Price: 25"), issue(2, "Price: 26")], null)), [1]);
  const plugin = { uses: "ubiquity-os-marketplace/command-start-stop@main", with: { taskAccessControl: { contributor: { usdPriceMax: 10 } } } };
  const list = mockGitHub({ [repoConfig]: { plugins: [plugin] } });
  deepStrictEqual(numbers(await list.eligibility.filter([issue(1, "Price: 10"), issue(2, "Price: 11")], null)), [1]);
});

Deno.test("nested uses lists recognize deployed plugin URLs and repository references", async () => {
  for (const plugin of [
    "https://ubiquity-os-command-start-stop-main.ubiquity.workers.dev",
    "https://ubiquity-os-command-start-stop-main.ubiquity.workers.dev/",
    "https://ubiquity-os-command-start-stop.azurewebsites.net",
    "https://ubiquity-os-command-start-stop.azurewebsites.net/",
    "ubiquity-os-marketplace/command-start-stop@main",
  ]) {
    const { eligibility } = mockGitHub({ [orgConfig]: usesConfig(25, plugin) });
    const tasks = [issue(1, "Price: 25"), issue(2, "Price: 26")];
    deepStrictEqual(numbers(await eligibility.filter(tasks, null)), [1], plugin);
    deepStrictEqual(numbers(await eligibility.filter(tasks, "contributor-session")), [1], plugin);
  }
});

Deno.test("nested repository settings override organization settings only in their repository", async () => {
  const { eligibility } = mockGitHub({
    [orgConfig]: usesConfig(100, "https://ubiquity-os-command-start-stop.azurewebsites.net"),
    [repoConfig]: usesConfig(25),
  });
  const tasks = [issue(1, "Price: 25"), issue(2, "Price: 26"), issue(3, "Price: 100", "org/other"), issue(4, "Price: 101", "org/other")];
  deepStrictEqual(numbers(await eligibility.filter(tasks, "contributor-session")), [1, 3]);
});

Deno.test("nested repository settings without a contributor cap retain the organization limit", async () => {
  const repositorySettings = {
    plugins: [{ uses: [{ plugin: "ubiquity-os-marketplace/command-start-stop@main", with: { taskAccessControl: { usdPriceMax: { collaborator: 1000 } } } }] }],
  };
  const { eligibility } = mockGitHub({ [orgConfig]: usesConfig(25), [repoConfig]: repositorySettings });
  deepStrictEqual(numbers(await eligibility.filter([issue(1, "Price: 25"), issue(2, "Price: 26")], null)), [1]);
});

Deno.test("nested zero and negative caps gate contributors but not organization collaborators", async () => {
  const tasks = [issue(1), issue(2, "Price: 0"), issue(3, "Price: 1")];
  for (const price of [0, -1]) {
    const { eligibility } = mockGitHub({ [membership]: { state: "active" }, [repoConfig]: usesConfig(price) });
    deepStrictEqual(numbers(await eligibility.filter(tasks, null)), price === 0 ? [1, 2] : []);
    deepStrictEqual(await eligibility.filter(tasks, "member-session"), tasks);
  }
});

Deno.test("invalid nested contributor caps cannot silently disable gating", async () => {
  for (const price of ["100", null, NaN]) {
    const { eligibility } = mockGitHub({ [repoConfig]: usesConfig(price) });
    deepStrictEqual(await eligibility.filter([issue(1, "Price: 1")], null), []);
  }
});

Deno.test("anonymous lookups read public configuration without sending credentials", async () => {
  const { eligibility, calls } = mockGitHub({ [repoConfig]: config(25) });
  deepStrictEqual(numbers(await eligibility.filter([issue(1, "Price: 25"), issue(2, "Price: 26")], null)), [1]);
  strictEqual(calls.length, 2);
  strictEqual(
    calls.every((call) => call.headers.get("Authorization") === null),
    true
  );
  strictEqual(
    calls.every((call) => call.headers.get("Accept") === "application/vnd.github.raw+json"),
    true
  );
});

Deno.test("eligibility and shared organization config are cached across concurrent renders", async () => {
  const { eligibility, calls } = mockGitHub({ [orgConfig]: config(50) });
  const tasks = [issue(1, "Price: 50"), issue(2, "Price: 51", "org/other")];
  const [first, second] = await Promise.all([eligibility.filter(tasks, null), eligibility.filter(tasks, null)]);
  deepStrictEqual(numbers(first), [1]);
  deepStrictEqual(second, first);
  await eligibility.filter(tasks, null);
  strictEqual(calls.length, 3);
  strictEqual(calls.filter((call) => call.path === orgConfig).length, 1);
});

Deno.test("login, account switches and logout invalidate viewer-specific access", async () => {
  const replies = { [membership]: { state: "active" }, [orgConfig]: config(10) };
  const { eligibility } = mockGitHub(replies);
  const tasks = [issue(1, "Price: 100")];
  deepStrictEqual(await eligibility.filter(tasks, "member-session"), tasks);
  replies[membership] = { state: "pending" };
  deepStrictEqual(await eligibility.filter(tasks, "another-session"), []);
  deepStrictEqual(await eligibility.filter(tasks, null), []);
  replies[membership] = { state: "active" };
  deepStrictEqual(await eligibility.filter(tasks, "member-session"), tasks);
});

Deno.test("cached settings expire so configuration changes can take effect", async () => {
  const now = Date.now;
  let time = now();
  Date.now = () => time;
  try {
    const replies = { [repoConfig]: config(10) };
    const { eligibility } = mockGitHub(replies);
    const tasks = [issue(1, "Price: 100")];
    deepStrictEqual(await eligibility.filter(tasks, null), []);
    replies[repoConfig] = config(100);
    time += 5 * 60 * 1000;
    deepStrictEqual(await eligibility.filter(tasks, null), tasks);
  } finally {
    Date.now = now;
  }
});

Deno.test("rate limits fail closed for only the affected repository and can be retried", async () => {
  const replies: Record<string, unknown> = { [repoConfig]: { status: 403 }, [orgConfig]: config(100) };
  const { eligibility } = mockGitHub(replies);
  const tasks = [issue(1, "Price: 100"), issue(2, "Price: 100", "org/other")];
  deepStrictEqual(numbers(await eligibility.filter(tasks, null)), [2]);
  replies[repoConfig] = config(100);
  deepStrictEqual(await eligibility.filter(tasks, null), tasks);
});

Deno.test("membership lookup failures never grant collaborator access", async () => {
  const { eligibility } = mockGitHub({ [membership]: { status: 401 } });
  deepStrictEqual(await eligibility.filter([issue(1, "Price: 1")], "expired-session"), []);
});

Deno.test("malformed or invalid settings cannot silently disable gating", async () => {
  const invalidPlugin = { plugins: { "ubiquity-os-marketplace/command-start-stop": 1 } };
  for (const invalid of ["invalid config", { plugins: "invalid" }, invalidPlugin, config("100"), config(null)]) {
    const { eligibility } = mockGitHub({ [repoConfig]: invalid });
    deepStrictEqual(await eligibility.filter([issue(1, "Price: 1")], null), []);
  }
  const eligibility = new TaskEligibility(
    () => {
      throw new Error("Invalid YAML");
    },
    () => Promise.resolve(new Response("plugins: ["))
  );
  deepStrictEqual(await eligibility.filter([issue(1, "Price: 1")], null), []);
});

Deno.test("repository URLs are validated and API-form URLs use the same access cache", async () => {
  const { eligibility, calls } = mockGitHub({ [repoConfig]: config(10) });
  const apiIssue = issue(2, "Price: 10");
  apiIssue.repository_url = "https://api.github.com/repos/ORG/REPO";
  const invalid = issue(3, "Price: 1");
  invalid.repository_url = "https://example.com/org/repo";
  const tasks = [issue(1, "Price: 11"), apiIssue, invalid];
  deepStrictEqual(numbers(await eligibility.filter(tasks, null)), [2]);
  strictEqual(calls.length, 2);
});

Deno.test("eligibility preserves ordering and cannot be bypassed by showing assigned issues", async () => {
  const { eligibility } = mockGitHub({ [orgConfig]: config(50) });
  const tasks = [issue(1, "Price: 50"), issue(2, "Price: 51"), issue(3, "Price: 25"), issue(4)];
  tasks[0].assigned = true;
  const sorted = sortIssuesByPrice(tasks);
  deepStrictEqual(numbers(await eligibility.filter(sorted, null)), [1, 3, 4]);
  deepStrictEqual(numbers(await eligibility.filter(filterIssuesByAvailability(sorted), null)), [3, 4]);
});

Deno.test("membership in one organization does not unlock tasks in another", async () => {
  const { eligibility } = mockGitHub({
    [membership]: { state: "active" },
    "/repos/other/.github/contents/.github/.ubiquity-os.config.yml": config(10),
  });
  const tasks = [issue(1, "Price: 100"), issue(2, "Price: 100", "other/repo")];
  deepStrictEqual(numbers(await eligibility.filter(tasks, "member-session")), [1]);
});
