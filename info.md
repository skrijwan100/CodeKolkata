# Create a GitHub pull request in Nova

Open **MCP tools → Create PR** and fill in the form, or ask Nova in chat. The source branch must already be pushed to GitHub and contain commits that the target branch does not have.

| Detail | What to enter |
| --- | --- |
| Owner | The GitHub account or organization that owns the **target** repository. |
| Repository | The target repository’s name, without the owner or `.git`. |
| Title | A short summary of the change. |
| Source branch | The pushed branch with your changes. For a fork, use `fork-owner:branch-name`. |
| Target branch | The branch that should receive the changes. Leave it blank to use the repository’s default branch. |
| Source repository | For a PR from a fork, enter the fork’s repository name without the owner. GitHub requires this when the fork and target are owned by the same organization. |
| Body | Optional description, such as what changed and how you tested it. Markdown is supported. |
| Draft | Choose **Yes** to open a draft or **No** to open a PR ready for review. |

### Example chat message

> Create a pull request in my-org/my-repo from fix/login-error into develop. Title it “Fix login error”. Use “Show a clear error for expired sessions. Tested by signing in with an expired session” as the description. Open it as a draft.

Replace the example values with your real repository, branches, and test details. For a fork, give the source as `my-user:fix/login-error` and include the fork’s repository name if needed.

Review the repository and branches in **Review GitHub change**, then click **Confirm change**. Nova will show a link to the PR.

### If GitHub rejects the request

- **No new commits** means the target branch already has the source changes, or your changes still need to be committed and pushed.
- **Invalid branch** usually means a branch name is incorrect or the source branch only exists locally.
- **An open PR already exists** means you can open the existing PR from the link Nova returns or find it under the target repository’s **Pull requests** tab.
- **Access denied or repository not found** can mean the token lacks access to that repository. A fine-grained token needs **Pull requests: Read and write** for the target repository. Update `GITHUB_TOKEN` in `github-mcp-server/.env` if needed, then restart the backend. [GitHub’s pull request API documentation](https://docs.github.com/en/rest/pulls/pulls#create-a-pull-request)
