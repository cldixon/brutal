---

title: HTTP API
label: HTTP API
description: Every route of an instance's API, with the key it takes and the limits on filing.
---

Every instance has the same HTTP API, for any language. A key goes in the `Authorization` header, and
belongs to one [project](/docs#projects-and-keys). `$BRUTAL_URL/v1/openapi.json` describes all of it, for
a client generator.

## Routes

| Route                                  | Does                                         | Key    |
| -------------------------------------- | -------------------------------------------- | ------ |
| `POST /v1/reports`                     | file a report                                | ingest |
| `GET /v1/reports`                      | list reports                                 | read   |
| `GET /v1/reports/:id`                  | one report                                   | read   |
| `PATCH /v1/reports/:id`                | triage                                       | read   |
| `DELETE /v1/reports/:id`               | delete one report                            | read   |
| `DELETE /v1/reports?conversation_id=…` | delete a conversation's reports              | read   |
| `DELETE /v1/reports?user_id=…`         | delete a user's reports                      | read   |
| `GET /v1/key`                          | check a key, and say its kind                | ingest |
| `GET /v1/schema/tool`                  | the tool's name, description and JSON Schema | none   |
| `GET /v1/openapi.json`                 | the whole API, in OpenAPI 3.1                | none   |

## File a report

```sh
curl -X POST "$BRUTAL_URL/v1/reports" \
  -H "Authorization: Bearer $BRUTAL_INGEST_KEY" -H "Content-Type: application/json" \
  -d '{"kind":"friction","title":"Rejects 2024-25","summary":"The year filter refused a range.","tool_name":"search_parts"}'
```

The answer has the report's `id` and a `message`, the line to give back to the agent. Send an
`Idempotency-Key` header, a random UUID, and the same report sent again is stored once.

Add a `context` object beside the agent's fields for what your code knows: `conversation_id`,
`app_version`, `branch`, the model, `recent_tool_calls`, and your own fields in `metadata`.
[The report's fields](/docs/mcp-servers#the-report) and
[what to do when it fails](/docs/mcp-servers#any-language-over-http) are on the page for MCP servers.

## Limits

Filing is limited, so a looping agent can't flood a project: 30 reports a minute per key or
connection, and 5 a minute per conversation and per user (`context.conversation_id` and
`context.user_id`, over HTTP). Over a limit
nothing is stored: HTTP answers `429` with `Retry-After`, and `report_feedback` says that nothing was
recorded, so the agent's turn goes on. Reading and triage aren't limited.
