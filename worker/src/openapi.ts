import {
  IMPACTS,
  KINDS,
  ReportInput,
  ReportUpdate,
  STATUSES,
  TOOL_NOT_RECORDED,
} from "@brutal-ai/schema";
import { z } from "zod";
import { version } from "../package.json";

/** A schema without its `$schema` line: OpenAPI 3.1's own dialect is JSON Schema 2020-12. */
function schema(type: z.ZodType, io: "input" | "output" = "input") {
  const { $schema: _, ...rest } = z.toJSONSchema(type, { io });
  return rest;
}

const json = (value: object) => ({ content: { "application/json": { schema: value } } });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const text = { type: "string" };
const query = (name: string, description: string, type: object = text) => ({
  name,
  in: "query",
  description,
  schema: type,
});
const id = { name: "id", in: "path", required: true, schema: text };
const problem = (description: string) => ({ description, ...json(ref("Problem")) });
const DENIED = { "401": problem("No valid key."), "403": problem("The wrong kind of key.") };

/** The `/v1` API as an OpenAPI 3.1 document, from the schemas the routes check against. */
export function openApi(origin: string) {
  const update = schema(ReportUpdate);
  const report = schema(ReportInput) as {
    properties: Record<string, object>;
    required?: string[];
  };
  return {
    openapi: "3.1.0",
    info: {
      title: "Brutal",
      version,
      description:
        "File, read and triage feedback that agents report about tools. " +
        "Docs: https://thatsbrutal.fyi/docs/mcp-servers.md",
    },
    servers: [{ url: origin }],
    security: [{ key: [] }],
    paths: {
      "/v1/reports": {
        post: {
          operationId: "fileReport",
          summary: "File a report (an ingest or read key).",
          parameters: [
            {
              name: "Idempotency-Key",
              in: "header",
              description:
                "Your own id for this report, such as a random UUID. Send the same one when you " +
                "try again: the first report is returned and nothing is stored twice.",
              schema: { type: "string", maxLength: 200 },
            },
          ],
          requestBody: { required: true, ...json(ref("ReportInput")) },
          responses: {
            "201": {
              description: "Stored.",
              ...json({
                type: "object",
                required: ["id", "message"],
                properties: {
                  id: text,
                  message: { ...text, description: "The line to give back to the agent." },
                  ignored: {
                    type: "array",
                    items: text,
                    description: "Fields sent that Brutal doesn't know, which were not stored.",
                  },
                },
              }),
            },
            "400": problem("Not a valid report; nothing was stored."),
            ...DENIED,
            "429": {
              ...problem("Over a rate limit; nothing was stored."),
              headers: { "Retry-After": { description: "Seconds.", schema: { type: "integer" } } },
            },
          },
        },
        get: {
          operationId: "listReports",
          summary: "List reports, newest first (a read key).",
          parameters: [
            query("kind", "Only this kind.", { type: "string", enum: KINDS }),
            query("status", "Only this status.", { type: "string", enum: STATUSES }),
            query("impact", "Only this impact.", { type: "string", enum: IMPACTS }),
            query("tool_name", "Only this tool."),
            query("agent_name", "Only this agent."),
            query("app_version", "Only this version of your app."),
            query("branch", "Only this branch."),
            query("before", "The previous page's `next`."),
            query("limit", "Reports a page.", {
              type: "integer",
              minimum: 1,
              maximum: 200,
              default: 50,
            }),
          ],
          responses: {
            "200": {
              description: "One page.",
              ...json({
                type: "object",
                required: ["reports", "next"],
                properties: {
                  reports: { type: "array", items: ref("Report") },
                  next: { type: ["string", "null"], description: "Null on the last page." },
                },
              }),
            },
            ...DENIED,
          },
        },
        delete: {
          operationId: "deleteReports",
          summary: "Delete a conversation's or a user's reports, for good (a read key).",
          parameters: [
            query("conversation_id", "Every report of this conversation."),
            query("user_id", "Every report made for this user."),
          ],
          responses: {
            "200": { description: "How many were deleted.", ...json(ref("Deleted")) },
            "400": problem("Pass exactly one of the two."),
            ...DENIED,
          },
        },
      },
      "/v1/reports/{id}": {
        get: {
          operationId: "getReport",
          summary: "One report (a read key).",
          parameters: [id],
          responses: {
            "200": { description: "The report.", ...json(ref("Report")) },
            ...DENIED,
            "404": problem("No such report."),
          },
        },
        patch: {
          operationId: "updateReport",
          summary: "Triage a report (a read key).",
          parameters: [id],
          requestBody: { required: true, ...json(update) },
          responses: {
            "200": { description: "The report as it is now.", ...json(ref("Report")) },
            "400": problem("Not a valid update."),
            ...DENIED,
            "404": problem("No such report."),
          },
        },
        delete: {
          operationId: "deleteReport",
          summary: "Delete one report, for good (a read key).",
          parameters: [id],
          responses: {
            "200": { description: "Deleted.", ...json(ref("Deleted")) },
            ...DENIED,
            "404": problem("No such report."),
          },
        },
      },
      "/v1/key": {
        get: {
          operationId: "checkKey",
          summary: "Whether a key works, and its kind. Files nothing (an ingest or read key).",
          responses: {
            "200": {
              description: "The key works.",
              ...json({
                type: "object",
                required: ["kind"],
                properties: { kind: { type: "string", enum: ["ingest", "read"] } },
              }),
            },
            "401": problem("No valid key."),
          },
        },
      },
      "/v1/schema/tool": {
        get: {
          operationId: "getTool",
          summary: "The report_feedback tool: name, wording, its version and JSON Schema.",
          security: [],
          responses: {
            "200": {
              description: "The tool.",
              ...json({
                type: "object",
                required: ["name", "version", "description", "input_schema"],
                properties: {
                  name: text,
                  version: text,
                  description: text,
                  input_schema: { type: "object" },
                },
              }),
            },
          },
        },
      },
      "/v1/openapi.json": {
        get: {
          operationId: "getOpenApi",
          summary: "This document.",
          security: [],
          responses: { "200": { description: "OpenAPI 3.1.", ...json({ type: "object" }) } },
        },
      },
    },
    components: {
      securitySchemes: {
        key: { type: "http", scheme: "bearer", description: "A project's ingest or read key." },
      },
      schemas: {
        ReportInput: report,
        Report: {
          ...report,
          required: [
            ...(report.required ?? []),
            "id",
            "status",
            "issue_url",
            "context",
            "created_at",
            "updated_at",
          ],
          properties: {
            id: text,
            ...report.properties,
            status: { type: "string", enum: STATUSES },
            issue_url: { type: ["string", "null"] },
            created_at: { type: "string", format: "date-time" },
            updated_at: { type: "string", format: "date-time" },
          },
        },
        Deleted: {
          type: "object",
          required: ["deleted"],
          properties: { deleted: { type: "integer" } },
        },
        Problem: {
          type: "object",
          required: ["error"],
          properties: {
            error: text,
            message: {
              ...text,
              description: `When filing: the line to give back to the agent ("${TOOL_NOT_RECORDED}").`,
            },
          },
        },
      },
    },
  };
}
