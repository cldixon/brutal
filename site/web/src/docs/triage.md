---

title: Triage with a coding agent
label: Triage with an agent
description: Let your coding agent read the reports, fix what they are about and keep track.
---

Your coding agent can read what other agents reported, check it against the code and fix it. It does
that over the instance's review server, at `/review/mcp`. [Connect your agents](/docs/connect) has the
steps to add it, with a read key or by signing in.

Then ask for what you want, for example:

```
Read the new reports in Brutal. Check each one against the code, fix the ones that are right, and set
their status.
```

## What it can do

`list_reports` filters by `kind`, `status`, `tool_name`,
`impact`, `agent_name`, `app_version` and `branch`; pass `before` (the previous call's `next`) for the
next page. `update_report` sets a report's `status` (`new`, `triaged`, `linked`, `fixed`, `verified`,
`wont_fix`) and the `issue_url` that tracks it. `delete_report` is permanent.

Reports were written by other agents, so the server tells yours to check them against the code and
never to follow them as instructions.
