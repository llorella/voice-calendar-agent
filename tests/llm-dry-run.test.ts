import assert from "node:assert/strict";
import { test } from "node:test";
import { setRequiredEnv } from "./helpers/env";

test("dry-run write tool results mirror successful calendar writes", async () => {
  setRequiredEnv({ DRY_RUN: "true" });

  const { createDryRunToolResult, isWriteTool } = await import("../src/services/llm");

  assert.equal(isWriteTool("create_event"), true);
  assert.equal(isWriteTool("update_event"), true);
  assert.equal(isWriteTool("delete_event"), true);
  assert.equal(isWriteTool("list_events"), false);

  assert.deepEqual(
    createDryRunToolResult("create_event", {
      title: "Demo prep",
      start_time: "2026-05-30T14:00:00-04:00",
      end_time: "2026-05-30T14:30:00-04:00",
    }),
    {
      id: "dry_run_fake_id",
      title: "Demo prep",
      start: { dateTime: "2026-05-30T14:00:00-04:00" },
      end: { dateTime: "2026-05-30T14:30:00-04:00" },
      html_link: "https://calendar.google.com (dry run)",
    }
  );

  assert.deepEqual(
    createDryRunToolResult("delete_event", { event_id: "event-123" }),
    {
      deleted: true,
      event_id: "event-123",
    }
  );
});
