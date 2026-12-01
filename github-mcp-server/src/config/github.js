import { Octokit } from "@octokit/rest";

export function createGithubClient(token, requestFetch = fetch) {
  if (!token) throw new Error("GitHub authorization is required.");
  return new Octokit({ auth: token, request: { timeout: 20_000, fetch: requestFetch }, log: { debug() {}, info() {}, warn() {}, error() {} } });
}
