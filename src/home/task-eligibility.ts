import type { GitHubIssue } from "./github-types.ts";
import { getLabelText } from "./sorting/label-utils.ts";

type Cache = {
  token: string | null;
  expiresAt: number;
  memberships: Map<string, Promise<boolean>>;
  configs: Map<string, Promise<unknown>>;
  prices: Map<string, Promise<number>>;
};

// Keep eligibility separate from the shared issue cache: it belongs to the current viewer.
export class TaskEligibility {
  private _cache?: Cache;

  constructor(
    private _parseConfig: (text: string) => unknown,
    private _fetch: typeof fetch = globalThis.fetch
  ) {}

  public async filter(issues: GitHubIssue[], token: string | null): Promise<GitHubIssue[]> {
    if (!this._cache || this._cache.token !== token || this._cache.expiresAt <= Date.now()) {
      this._cache = { token, expiresAt: Date.now() + 5 * 60 * 1000, memberships: new Map(), configs: new Map(), prices: new Map() };
    }
    const cache = this._cache;
    const repositories = [...new Set(issues.map((issue) => repositoryName(issue.repository_url)).filter((name): name is string => name !== null))];
    const prices = new Map<string, number>();

    // Bound concurrent requests, and share in-flight lookups across searches and sorts.
    for (let i = 0; i < repositories.length; i += 5) {
      await Promise.all(
        repositories.slice(i, i + 5).map(async (repository) => {
          try {
            prices.set(repository, await memoize(cache.prices, repository, () => this._getMaxPrice(repository, cache)));
          } catch (error) {
            // An unavailable/invalid config must not silently turn into unlimited access.
            console.warn(`Unable to check task eligibility for ${repository}`, error);
          }
        })
      );
    }

    return issues.filter((issue) => {
      const repository = repositoryName(issue.repository_url);
      const maxPrice = repository ? prices.get(repository) : undefined;
      if (maxPrice === undefined) return false;
      const priceLabel = issue.labels.map(getLabelText).find((label) => /^Price:/.test(label));
      const price = priceLabel ? Number.parseFloat(priceLabel.replace(/^Price:\s*/, "").replace(/,/g, "")) : 0;
      return Number.isFinite(price) && price <= maxPrice;
    });
  }

  private async _getMaxPrice(repository: string, cache: Cache): Promise<number> {
    const [owner] = repository.split("/");
    const { token } = cache;
    let isCollaborator = false;
    if (token) {
      isCollaborator = await memoize(cache.memberships, owner, async () => {
        const membership = await this._getJson(`/user/memberships/orgs/${owner}`, token);
        return isRecord(membership) && membership.state === "active";
      });
      // Outside collaborators may have repository access without organization membership.
      if (!isCollaborator) {
        const repo = await this._getJson(`/repos/${repository}`, token);
        isCollaborator =
          isRecord(repo) &&
          isRecord(repo.permissions) &&
          (repo.permissions.push === true || repo.permissions.admin === true || repo.permissions.maintain === true);
      }
    }

    const [organizationConfig, repositoryConfig] = await Promise.all([this._getConfig(`${owner}/.github`, cache), this._getConfig(repository, cache)]);
    const role = isCollaborator ? "collaborator" : "contributor";
    return roleMaxPrice(repositoryConfig, role) ?? roleMaxPrice(organizationConfig, role) ?? Infinity;
  }

  private async _getJson(path: string, token: string): Promise<unknown> {
    const response = await this._request(path, token);
    return response.status === 404 ? null : response.json();
  }

  private _getConfig(repository: string, cache: Cache): Promise<unknown> {
    return memoize(cache.configs, repository, async () => {
      const response = await this._request(`/repos/${repository}/contents/.github/.ubiquity-os.config.yml`, cache.token, "application/vnd.github.raw+json");
      return response.status === 404 ? null : this._parseConfig(await response.text());
    });
  }

  private async _request(path: string, token: string | null, accept = "application/vnd.github+json"): Promise<Response> {
    const headers: Record<string, string> = { Accept: accept, "X-GitHub-Api-Version": "2022-11-28" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await this._fetch(`https://api.github.com${path}`, { headers });
    if (!response.ok && response.status !== 404) throw new Error(`GitHub eligibility lookup failed (${response.status})`);
    return response;
  }
}

async function memoize<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  let pending = cache.get(key);
  if (!pending) {
    pending = load();
    cache.set(key, pending);
  }
  try {
    return await pending;
  } catch (error) {
    cache.delete(key);
    throw error;
  }
}

function repositoryName(value: string): string | null {
  try {
    const url = new URL(value);
    const path = url.hostname === "api.github.com" ? url.pathname.replace(/^\/repos\//, "/") : url.pathname;
    if (url.hostname !== "github.com" && url.hostname !== "api.github.com") return null;
    const match = path.match(/^\/([\w.-]+\/[\w.-]+)\/?$/);
    return match ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function roleMaxPrice(config: unknown, role: "contributor" | "collaborator"): number | undefined {
  if (config === null || config === undefined) return undefined;
  if (!isRecord(config)) throw new Error("Invalid Ubiquity configuration");
  const plugins = config.plugins;
  if (plugins === undefined) return undefined;
  if (!isRecord(plugins) && !Array.isArray(plugins)) throw new Error("Invalid plugins configuration");
  const entries: [unknown, unknown][] = Array.isArray(plugins)
    ? plugins.flatMap((group): [unknown, unknown][] => {
        if (!isRecord(group)) return [];
        // Ubiquity configurations group plugin settings inside uses lists.
        if (Array.isArray(group.uses)) {
          return group.uses.map((plugin) => [isRecord(plugin) ? plugin.plugin : undefined, plugin]);
        }
        return [[group.uses, group]];
      })
    : Object.entries(plugins);
  for (const [name, plugin] of entries) {
    if (
      typeof name !== "string" ||
      !/(?:^|\/)command-start-stop(?:@[^/]+)?$|^https:\/\/(?:ubiquity-os-)?command-start-stop(?:-[\w-]+)?\.[^/]+\/?$/.test(name)
    ) {
      continue;
    }
    if (!isRecord(plugin)) throw new Error("Invalid command-start-stop configuration");
    if (plugin.with === undefined) return undefined;
    if (!isRecord(plugin.with)) throw new Error("Invalid command-start-stop settings");
    const access = plugin.with.taskAccessControl;
    if (access === undefined) return undefined;
    if (!isRecord(access)) throw new Error("Invalid task access control");
    let price: unknown;
    if (access.usdPriceMax !== undefined) {
      if (!isRecord(access.usdPriceMax)) throw new Error("Invalid task price limits");
      price = access.usdPriceMax[role];
    } else {
      const settings = access[role];
      if (settings === undefined) return undefined;
      if (!isRecord(settings)) throw new Error(`Invalid ${role} settings`);
      price = settings.usdPriceMax;
    }
    if (price === undefined) return undefined;
    if (typeof price !== "number" || Number.isNaN(price)) throw new Error(`Invalid ${role} price limit`);
    return price;
  }
  return undefined;
}
