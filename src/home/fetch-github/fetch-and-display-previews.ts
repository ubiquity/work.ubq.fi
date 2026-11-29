import { parse } from "yaml";
import { getGitHubAccessToken } from "../getters/get-github-access-token.ts";
import { TaskEligibility } from "../task-eligibility.ts";
import { GitHubIssue } from "../github-types.ts";
import { taskManager } from "../home.ts";
import { applyAvatarsToIssues, renderGitHubIssues } from "../rendering/render-github-issues.ts";
import { renderOrgHeaderLabel } from "../rendering/render-org-header.ts";
import { closeModal } from "../rendering/render-preview-modal.ts";
import { filterIssuesByAvailability } from "../sorting/filter-issues-by-availability.ts";
import { getLabelText } from "../sorting/label-utils.ts";
import { filterIssuesBySearch } from "../sorting/filter-issues-by-search.ts";
import { Sorting } from "../sorting/generate-sorting-buttons.ts";
import { sortIssuesController } from "../sorting/sort-issues-controller.ts";
import { checkCacheIntegrityAndSyncTasks } from "./cache-integrity.ts";

const eligibility = new TaskEligibility(parse);
let renderVersion = 0;

type Options = {
  ordering: "normal" | "reverse";
};

// decide initial value based on URL
export let isFilteringAvailableIssues = new URLSearchParams(globalThis.location?.search ?? "").get("allIssues") === "true" ? false : true;

export function swapAvailabilityFilter() {
  isFilteringAvailableIssues = !isFilteringAvailableIssues;

  //url part
  const href = globalThis.location?.href ?? "";
  const newURL = new URL(href || "http://localhost/");
  if (isFilteringAvailableIssues) {
    newURL.searchParams.delete("allIssues");
  } else {
    newURL.searchParams.set("allIssues", "true");
  }
  console.log(newURL.toString());
  globalThis.history?.replaceState({}, "", newURL.toString());
}

// start at view based on URL
let isProposalOnlyViewer = new URLSearchParams(globalThis.location?.search ?? "").get("proposal") === "true";

const viewToggle = document.getElementById("view-toggle") as HTMLInputElement;

if (isProposalOnlyViewer) {
  viewToggle.checked = true;
}

if (!viewToggle) {
  throw new Error("Could not find view toggle");
}

// if the Directory/Proposals toggle is clicked re-render the issues
viewToggle.addEventListener("click", () => {
  isProposalOnlyViewer = !isProposalOnlyViewer;

  // If you are in a preview, close it
  closeModal();
  void displayGitHubIssues();
});

function getProposalsOnlyFilter(getProposals: boolean) {
  return (issue: GitHubIssue) => {
    const hasPriceLabel = issue.labels.some((label) => /^Price:\s*/.test(getLabelText(label)));

    return getProposals ? !hasPriceLabel : hasPriceLabel;
  };
}

function filterIssuesByOrganization(issues: GitHubIssue[]): GitHubIssue[] {
  // get organization name from first thing after / in URL
  const pathSegments = (globalThis.location?.pathname ?? "/").split("/").filter(Boolean);
  const urlOrgName = pathSegments.length > 0 ? pathSegments[0] : null;

  //  if there is no organization name in the URL, return all issues
  if (!urlOrgName) return issues;

  // filter issues by matching the URL organization name with the issue's organization name
  const filteredIssues = issues.filter((issue) => {
    const [issueOrgName] = issue.repository_url.split("/").slice(-2);
    return issueOrgName === urlOrgName;
  });

  // if no issues match the organization, redirect to home
  if (filteredIssues.length === 0) {
    console.log(`No issues found for organization "${urlOrgName}". Redirecting to the home page.`);
    if (globalThis.location) globalThis.location.href = "/";
  }

  renderOrgHeaderLabel(urlOrgName);

  return filteredIssues;
}

// checks the cache's integrity, sorts issues, checks Directory/Proposals toggle, renders them and applies avatars
export async function displayGitHubIssues({
  sorting,
  options = { ordering: "normal" },
  skipAnimation = false,
}: {
  sorting?: Sorting;
  options?: Options;
  skipAnimation?: boolean;
} = {}) {
  const version = ++renderVersion;
  await checkCacheIntegrityAndSyncTasks();
  const cachedTasks = taskManager.getTasks();
  const sortedIssues = sortIssuesController(cachedTasks, sorting, options);
  let sortedAndFiltered = sortedIssues.filter(getProposalsOnlyFilter(isProposalOnlyViewer));
  sortedAndFiltered = filterIssuesByOrganization(sortedAndFiltered);
  sortedAndFiltered = isFilteringAvailableIssues ? filterIssuesByAvailability(sortedAndFiltered) : sortedAndFiltered;
  await renderEligibleIssues(sortedAndFiltered, skipAnimation, version);
}

export async function searchDisplayGitHubIssues({ searchText, skipAnimation = false }: { searchText: string; skipAnimation?: boolean }) {
  const version = ++renderVersion;
  const searchResult = filterIssuesBySearch(searchText);
  let filteredIssues = searchResult.filter(getProposalsOnlyFilter(isProposalOnlyViewer));
  filteredIssues = filterIssuesByOrganization(filteredIssues);
  filteredIssues = isFilteringAvailableIssues ? filterIssuesByAvailability(filteredIssues) : filteredIssues;
  await renderEligibleIssues(filteredIssues, skipAnimation, version);
}

async function renderEligibleIssues(issues: GitHubIssue[], skipAnimation: boolean, version: number) {
  const token = await getGitHubAccessToken();
  const eligibleIssues = await eligibility.filter(issues, token);
  // Ignore an older lookup if the user searched or changed filters while it was pending.
  if (version !== renderVersion) return;
  renderGitHubIssues(eligibleIssues, skipAnimation);
  applyAvatarsToIssues();
}
