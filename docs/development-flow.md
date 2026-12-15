# Development flow

Contributors and ProjectWeave use English for repository guidance, Issues,
pull requests (PRs), reviews, and commit messages.

## Define the Issue

Use the [task template](../.github/ISSUE_TEMPLATE/task.md) to describe the
goal, deliverables, and exclusions. Separate three kinds of requirements.

- **Mandatory pre-merge checks** must be agent-verifiable by default.
  Give each criterion an ID, a command or inspection, and an expected result.
  For example, “AC1. Follow each relative link in the README and confirm that
  the target file and any named heading exist.”
- **External dependencies** belong here only when essential before merge.
  Specify the exact decision or evidence needed, who can provide it, and why
  the agent cannot establish it independently.
- **Post-publication checks** require a published result. Describe what to
  inspect and what to expect. A pending CI check still belongs before merge.

## Implement and validate

Start a branch or assigned worktree from `main`. Implement the agreed scope,
inspect the diff, and run the applicable checks. Write concise commits that
explain what changed and why. Refer to the Issue by number, such as `#12`,
and reserve closing keywords for the PR description.

## Open a pull request

Target `main` and fill in the [PR template](../.github/pull_request_template.md).
Identify the validated head commit SHA. For each criterion, record the method,
expected result, actual result, and supporting evidence. Explain any failures
or skipped checks. Keep the Issue reference and evidence current.

| PR status | Source Issue reference and remaining work |
| --- | --- |
| Complete | Use `Closes #N` once the PR delivers the full scope, all mandatory pre-merge checks pass, and essential dependencies are resolved. |
| Intentionally partial | Use `Refs #N`. Name the delivered subset and list the remaining work and criteria. All checks for the delivered scope must pass before merge. |
| Blocked | Use `Refs #N`. Record the unmet requirement and [when to retry](review-guidelines.md#retry-a-blocked-step). Wait before merging. |

A failed or pending check for the delivered scope blocks the PR, even if the
PR is intentionally partial.

## Review and merge

Follow the [review guidelines](review-guidelines.md). Resolve blocking findings
and refresh the evidence after changes. Before merging into `main`, confirm
that the reviewed SHA is still the PR head, all checks for the agreed scope
pass, and no blockers remain.

After a complete PR merges, confirm that GitHub closed the Issue. If it remains
open, close it with a link to the merged PR. After a partial merge, leave the
Issue open and record the remaining work there.

## Verify after publication

Publication-only checks do not block merge or Issue closure. Once the complete
PR has merged, the Issue has closed, and the change is published, run the
listed checks. Record the published URL or revision, steps, and actual results
on the merged PR or closed Issue. Open a separate Issue for each defect and
link it to the original Issue or PR.
