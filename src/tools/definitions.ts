export const calendarToolDefinitions = [
  {
    name: "create_event",
    description: "Create a new event on the user's Google Calendar",
    input_schema: {
      type: "object",
      properties: {
        title: {
          type: "string",
          description: "The title/name of the event",
        },
        start_time: {
          type: "string",
          description: "ISO 8601 datetime for event start",
        },
        end_time: {
          type: "string",
          description: "ISO 8601 datetime for event end",
        },
        description: {
          type: "string",
          description: "Optional description or notes for the event",
        },
      },
      required: ["title", "start_time", "end_time"],
    },
  },
  {
    name: "list_events",
    description:
      "List upcoming events from the user's Google Calendar within a date range",
    input_schema: {
      type: "object",
      properties: {
        start_date: {
          type: "string",
          description: "ISO 8601 datetime for range start",
        },
        end_date: {
          type: "string",
          description: "ISO 8601 datetime for range end",
        },
      },
      required: ["start_date", "end_date"],
    },
  },
  {
    name: "update_event",
    description:
      "Update an existing event on the user's Google Calendar. Use list_events first to find the event ID.",
    input_schema: {
      type: "object",
      properties: {
        event_id: {
          type: "string",
          description: "The Google Calendar event ID to update",
        },
        title: {
          type: "string",
          description: "New title for the event",
        },
        start_time: {
          type: "string",
          description: "New ISO 8601 start time",
        },
        end_time: {
          type: "string",
          description: "New ISO 8601 end time",
        },
        description: {
          type: "string",
          description: "New description",
        },
      },
      required: ["event_id"],
    },
  },
  {
    name: "delete_event",
    description:
      "Delete an event from the user's Google Calendar. Use list_events first to find the event ID.",
    input_schema: {
      type: "object",
      properties: {
        event_id: {
          type: "string",
          description: "The Google Calendar event ID to delete",
        },
      },
      required: ["event_id"],
    },
  },
  {
    name: "end_call",
    description:
      "End the phone call. Use this when the user says goodbye, thanks you and has no more requests, or asks to hang up.",
    input_schema: {
      type: "object",
      properties: {},
      required: [],
    },
  },
] as const;
