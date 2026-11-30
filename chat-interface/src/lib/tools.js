const labels = {
  repo: 'Repository',
  repos: 'Repositories',
  pr: 'PR',
  prs: 'Pull Requests',
  readme: 'README',
  owner: 'Owner',
  per_page: 'Results per page',
  pull_number: 'Pull request number',
  from_branch: 'Source branch',
  auto_init: 'Initialize with a README',
  gitignore_template: 'Gitignore template',
  head: 'Source branch',
  head_repo: 'Source repository',
  base: 'Target branch',
}

export function fieldLabel(name) {
  return labels[name] || name.replaceAll('_', ' ').replace(/^./, (letter) => letter.toUpperCase())
}

export function toolLabel(name) {
  const [verb, ...subject] = name.split('_')
  return [fieldLabel(verb), ...subject.map((word) => labels[word] || word)].join(' ')
}

export function toolPrompt(tool, args) {
  return `Use the GitHub MCP tool ${tool.name} with these arguments:\n${JSON.stringify(args, null, 2)}`
}

export function toolMessageLabel(tool, args) {
  const repository = args.owner && args.repo ? `${args.owner}/${args.repo}` : args.repo || args.name
  const detail = args.branch || (args.pull_number && `#${args.pull_number}`)
  return [toolLabel(tool.name), repository, detail].filter(Boolean).join(' · ')
}
