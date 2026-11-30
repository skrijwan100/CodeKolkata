import { z } from "zod";
import { octokit } from "../config/github.js";

function prResult(text, isError = false) {
  return { isError, content: [{ type: "text", text }] };
}

function githubErrorMessage(error) {
  const response = error.response?.data;
  const issues = Array.isArray(response?.errors)
    ? response.errors.flatMap((item) => typeof item?.message === "string" ? [item.message] : [])
    : [];
  return issues.join(" ") || response?.message || error.message || "";
}

function prError(error, repository, head, base) {
  const message = githubErrorMessage(error);
  if (error.status === 401) {
    return "GitHub rejected the token. Check GITHUB_TOKEN in github-mcp-server/.env and restart the backend.";
  }
  if (error.status === 429 || (error.status === 403 && (
    error.response?.headers?.["x-ratelimit-remaining"] === "0" ||
    error.response?.headers?.["retry-after"] || /rate limit/i.test(message)
  ))) {
    return "GitHub's rate limit was reached. Try again after the limit resets.";
  }
  if (error.status === 403) {
    return `GitHub denied access to ${repository}. Check the token's repository access and Pull requests write permission.`;
  }
  if (error.status === 404) {
    return `GitHub could not find ${repository}. Check the target owner, repository name, and token access.`;
  }
  if (error.status === 422) {
    if (/no commits between/i.test(message)) {
      return `GitHub found no new commits to merge from ${head} into ${base}. Commit and push your changes to the source branch first.`;
    }
    return `GitHub rejected the pull request from ${head} into ${base}. Check that both branches exist on GitHub and that the source is in the same repository or a fork.\n\n${message}`.trim();
  }
  return "Could not verify whether GitHub created the pull request. Check the repository's open pull requests before trying again.";
}

async function createPullRequest({ owner, repo, title, head, head_repo, base, body, draft }) {
  const repository = `${owner}/${repo}`;
  const source = head.split(":");
  const [sourceOwner, sourceBranch] = source.length === 1 ? [owner, source[0]] : source;
  if (source.length > 2 || !sourceOwner || !sourceBranch || /\s/.test(head)) {
    return prResult("Enter a source branch name or use fork-owner:branch for a fork.", true);
  }
  const sameOwner = sourceOwner.toLowerCase() === owner.toLowerCase();
  const sameRepository = sameOwner && (!head_repo || head_repo.toLowerCase() === repo.toLowerCase());
  const qualifiedHead = `${sourceOwner}:${sourceBranch}`;
  let target = base;

  try {
    if (!target) {
      const { data } = await octokit.repos.get({ owner, repo });
      target = data.default_branch;
    }
    if (sameRepository && sourceBranch === target) {
      return prResult("Choose different source and target branches for this repository.", true);
    }

    const { data } = await octokit.pulls.create({
      owner,
      repo,
      title,
      head: sameRepository ? sourceBranch : qualifiedHead,
      ...(head_repo && !sameRepository && { head_repo }),
      base: target,
      body,
      draft,
    });
    return prResult(
      `Created pull request [#${data.number}](${data.html_url}) in ${repository}.\n\n` +
      `${data.title}\n\nSource branch: ${qualifiedHead}\n\nTarget branch: ${target}\n\nDraft: ${data.draft ? "Yes" : "No"}`,
    );
  } catch (error) {
    if (error.status === 422 && /pull request already exists/i.test(githubErrorMessage(error))) {
      try {
        const { data } = await octokit.pulls.list({ owner, repo, head: qualifiedHead, base: target, state: "open" });
        const sourceRepository = `${sourceOwner}/${head_repo ?? repo}`.toLowerCase();
        const matches = sameRepository || head_repo
          ? data.filter((pr) => pr.head?.repo?.full_name?.toLowerCase() === sourceRepository)
          : data;
        if (matches.length === 1) {
          return prResult(`An open pull request already exists. [View PR #${matches[0].number}](${matches[0].html_url}).`);
        }
      } catch {
        // GitHub rejected the duplicate even if the lookup failed.
      }
      return prResult("An open pull request already exists for these branches. Check the repository's open pull requests.", true);
    }
    return prResult(prError(error, repository, qualifiedHead, target), true);
  }
}

export function registerPrTools(server) {
  server.tool(
    "create_pr",
    "Create a pull request into a GitHub repository from a pushed branch with new commits",
    {
      owner: z.string().trim().min(1).describe("GitHub user or organization that owns the target repository."),
      repo: z.string().trim().min(1).describe("Target repository name, without its owner."),
      title: z.string().trim().min(1).describe("Pull request title."),
      head: z.string().trim().min(1).describe("Source branch with your changes. Use branch for the same repository or fork-owner:branch for a fork."),
      base: z.string().trim().min(1).optional().describe("Target branch. Leave blank to use the repository's default branch."),
      head_repo: z.string().trim().min(1).optional().describe("Source repository name for a fork, without its owner. Include it when both repositories have the same organization owner."),
      body: z.string().optional().describe("Optional Markdown description of your changes."),
      draft: z.boolean().default(false).describe("Choose Yes to open a draft pull request."),
    },
    createPullRequest,
  );

  // 2. List all PRs
  server.tool(
    "list_prs",
    "List pull requests in a repository",
    {
      owner: z.string(),
      repo: z.string(),
      state: z.enum(["open", "closed", "all"]).default("open"),
      per_page: z.number().min(1).max(100).default(30),
    },
    async ({ owner, repo, state, per_page }) => {
      try {
        const { data } = await octokit.pulls.list({
          owner,
          repo,
          state,
          per_page,
        });

        if (data.length === 0) {
          return {
            content: [
              {
                type: "text",
                text: `📭 No ${state} pull requests found.`,
              },
            ],
          };
        }

        const text =
          `📋 Pull Requests (${state})\n\n` +
          data
            .map((pr) => {
              const status = pr.merged_at
                ? "🟣 Merged"
                : pr.state === "open"
                  ? "🟢 Open"
                  : "🔴 Closed";

              return [
                `#${pr.number} - ${pr.title}`,
                `Status : ${status}${pr.draft ? " (Draft)" : ""}`,
                `Author : ${pr.user.login}`,
                `Branch : ${pr.head.ref} → ${pr.base.ref}`,
                `Created: ${pr.created_at}`,
                `URL    : ${pr.html_url}`,
              ].join("\n");
            })
            .join("\n\n--------------------------------\n\n");

        return {
          content: [
            {
              type: "text",
              text,
            },
          ],
        };
      } catch (e) {
        return {
          content: [
            {
              type: "text",
              text: `❌ Failed to list pull requests.\n\n${e.message}`,
            },
          ],
        };
      }
    }
  );

  // 3. Get PR Details
  server.tool(
    "get_pr",
    "Get detailed information about a pull request",
    {
      owner: z.string(),
      repo: z.string(),
      pull_number: z.number().int().positive(),
    },
    async ({ owner, repo, pull_number }) => {
      try {
        const { data } = await octokit.pulls.get({
          owner,
          repo,
          pull_number,
        });

        const merged =
          data.merged_at !== null
            ? `✅ Yes (${data.merged_at})`
            : "❌ No";

        const mergeable =
          data.mergeable === null
            ? "⏳ GitHub is calculating..."
            : data.mergeable
              ? "✅ Yes"
              : "❌ No";

        const text =
          `📌 Pull Request #${data.number}

Title        : ${data.title}
State        : ${data.state}
Draft        : ${data.draft ? "Yes" : "No"}
Merged       : ${merged}

Author       : ${data.user.login}

Source       : ${data.head.label}
Target       : ${data.base.label}

Mergeable    : ${mergeable}
Merge State  : ${data.mergeable_state}

Commits      : ${data.commits}
Files Changed: ${data.changed_files}
Additions    : ${data.additions}
Deletions    : ${data.deletions}

Created      : ${data.created_at}
Updated      : ${data.updated_at}

URL          : ${data.html_url}`;

        return {
          content: [
            {
              type: "text",
              text,
            },
          ],
        };
      } catch (e) {
        return {
          content: [
            {
              type: "text",
              text: `❌ Failed to retrieve Pull Request.\n\n${e.message}`,
            },
          ],
        };
      }
    }
  );

  // 4. Merge PR
  server.tool(
    "merge_pr",
    "Merge a pull request",
    {
      owner: z.string(),
      repo: z.string(),
      pull_number: z.number().int().positive(),
      merge_method: z
        .enum(["merge", "squash", "rebase"])
        .default("merge"),
    },
    async ({ owner, repo, pull_number, merge_method }) => {
      try {
        // Get PR information
        const { data: pr } = await octokit.pulls.get({
          owner,
          repo,
          pull_number,
        });

        if (pr.merged) {
          return {
            content: [
              {
                type: "text",
                text: `⚠️ Pull Request #${pull_number} has already been merged.`,
              },
            ],
          };
        }

        if (pr.state === "closed") {
          return {
            content: [
              {
                type: "text",
                text: `⚠️ Pull Request #${pull_number} is already closed.`,
              },
            ],
          };
        }

        if (!pr.mergeable) {
          return {
            content: [
              {
                type: "text",
                text:
                  `❌ Pull Request cannot be merged.\n\n` +
                  `Possible reasons:\n` +
                  `• Merge conflicts\n` +
                  `• Branch protection rules\n` +
                  `• Required checks have not passed`,
              },
            ],
          };
        }

        const { data } = await octokit.pulls.merge({
          owner,
          repo,
          pull_number,
          merge_method,
        });

        if (!data.merged) {
          return {
            content: [
              {
                type: "text",
                text: `❌ Merge failed.\n\n${data.message}`,
              },
            ],
          };
        }

        return {
          content: [
            {
              type: "text",
              text:
                `✅ Pull Request Merged Successfully\n\n` +
                `Repository : ${owner}/${repo}\n` +
                `PR         : #${pr.number}\n` +
                `Title      : ${pr.title}\n` +
                `Author     : ${pr.user.login}\n` +
                `Method     : ${merge_method}\n` +
                `SHA        : ${data.sha}`,
            },
          ],
        };
      } catch (e) {
        return {
          content: [
            {
              type: "text",
              text: `❌ Failed to merge Pull Request.\n\n${e.message}`,
            },
          ],
        };
      }
    }
  );

  // 5. Close PR
  server.tool(
    "close_pr",
    "Close a pull request without merging",
    {
      owner: z.string(),
      repo: z.string(),
      pull_number: z.number().int().positive(),
    },
    async ({ owner, repo, pull_number }) => {
      try {
        // Get PR details first
        const { data: pr } = await octokit.pulls.get({
          owner,
          repo,
          pull_number,
        });

        if (pr.state === "closed") {
          return {
            content: [
              {
                type: "text",
                text: `⚠️ Pull Request #${pull_number} is already closed.`,
              },
            ],
          };
        }

        if (pr.merged_at) {
          return {
            content: [
              {
                type: "text",
                text: `⚠️ Pull Request #${pull_number} has already been merged and cannot be closed.`,
              },
            ],
          };
        }

        const { data } = await octokit.pulls.update({
          owner,
          repo,
          pull_number,
          state: "closed",
        });

        return {
          content: [
            {
              type: "text",
              text:
                `✅ Pull Request Closed Successfully\n\n` +
                `#${data.number}: ${data.title}\n` +
                `Author: ${data.user.login}\n` +
                `State: ${data.state}`,
            },
          ],
        };
      } catch (e) {
        return {
          content: [
            {
              type: "text",
              text: `❌ Failed to close Pull Request.\n\n${e.message}`,
            },
          ],
        };
      }
    }
  );
  // 6. Check Sync Status - Branch pichiye ache kina check koro
  server.tool(
    "check_sync",
    "Check if fork is behind upstream",
    {
      owner: z.string(),
      repo: z.string(),
      branch: z.string().default("main"),
    },
    async ({ owner, repo, branch }) => {
      try {
        // Get repository information
        const { data: repository } = await octokit.repos.get({
          owner,
          repo,
        });

        if (!repository.fork || !repository.parent) {
          return {
            content: [
              {
                type: "text",
                text: "❌ This repository is not a fork.",
              },
            ],
          };
        }

        const upstreamOwner = repository.parent.owner.login;
        const upstreamBranch = repository.parent.default_branch;

        const { data } = await octokit.repos.compareCommits({
          owner,
          repo,
          base: `${upstreamOwner}:${upstreamBranch}`,
          head: branch,
        });

        return {
          content: [
            {
              type: "text",
              text:
                `Status: ${data.status}\n` +
                `Ahead: ${data.ahead_by}\n` +
                `Behind: ${data.behind_by}\n\n` +
                (data.behind_by > 0
                  ? "⚠️ Your fork is OUTDATED."
                  : "✅ Your fork is UP TO DATE."),
            },
          ],
        };
      } catch (e) {
        return {
          content: [
            {
              type: "text",
              text: `❌ ${e.message}`,
            },
          ],
        };
      }
    }
  );

  // 7. Sync Branch - Main er code branch e ene dao
  server.tool(
    "sync_branch",
    "Sync fork with upstream repository",
    {
      owner: z.string(),
      repo: z.string(),
      branch: z.string().default("main"),
    },
    async ({ owner, repo, branch }) => {
      try {
        const { data } = await octokit.request(
          "POST /repos/{owner}/{repo}/merge-upstream",
          {
            owner,
            repo,
            branch,
          }
        );

        return {
          content: [
            {
              type: "text",
              text:
                `✅ Fork synced successfully!\n\n` +
                `Branch: ${branch}\n` +
                `Merge Commit: ${data.merge_commit_sha}`,
            },
          ],
        };
      } catch (e) {
        return {
          content: [
            {
              type: "text",
              text: `❌ Sync failed.\n${e.message}`,
            },
          ],
        };
      }
    }
  );
}