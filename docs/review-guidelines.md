# Review guidelines

## Review the current head

Read the source Issue and the PR's declared scope. Record the current PR head
SHA and inspect its diff against `main`. Verify each applicable criterion
directly where possible. Compare the expected result with the evidence for
that SHA. For an essential external dependency, confirm that the exact
decision or evidence requested in the Issue is available.

Check the [Issue reference](development-flow.md#open-a-pull-request). For a
partial PR, verify that the remaining work is explicit and the Issue will
stay open. Leave [publication-only checks](development-flow.md#verify-after-publication)
pending until the complete change is published after merge and Issue closure.

## Report blocking findings

Block on a defect or unmet requirement within the agreed scope. Keep optional
suggestions and unrelated improvements separate. For each blocker, include
enough detail for another contributor to reproduce and verify it.

- Cite the source Issue number, requirement or criterion ID, and reviewed head SHA.
- Point to the affected file and line, failing check, or missing evidence.
  Describe the steps, expected result, observed result, and impact.
- Give the command or inspection that will verify the fix and the result that
  will resolve the finding.

## Retry a blocked step

If review, publication, or merge is blocked, record the affected step, head
SHA, reason, and precise condition for resuming on the PR or source Issue.
Identify any pending check by name. Retry the blocked step only after a
material change relevant to the blocker or completion of the pending check.
Examples include a fix to the affected code or receipt of the requested decision.

On retry, confirm the current head and recheck the blocker. If the head changed,
rerun affected checks and confirm that other evidence still applies. Record
the results. Approve only when the evidence supports the agreed scope and
all blockers are resolved. Follow the [merge and closure steps](development-flow.md#review-and-merge).
