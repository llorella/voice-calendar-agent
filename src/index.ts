import http from "http";
import express, { type NextFunction, type Request, type Response } from "express";
import { WebSocketServer } from "ws";
import { URL } from "url";
import { config } from "./config";
import { createTwilioRouter } from "./routes/twilio";
import { createAuthRouter } from "./routes/auth";
import { healthcheckDb, closeDb } from "./db/client";
import { runDbMaintenance } from "./db/maintenance";
import {
  InMemoryConversationStore,
} from "./store/inMemoryConversationStore";
import { RedisConversationStore } from "./store/redisConversationStore";
import type { ConversationStore } from "./store/types";
import { CalendarService } from "./services/calendar";
import { LlmService } from "./services/llm";
import { createConversationWebSocketHandler } from "./websocket/conversation";

async function createConversationStore(): Promise<{
  store: ConversationStore;
  close?: () => Promise<void>;
}> {
  if (!config.REDIS_URL) {
    return {
      store: new InMemoryConversationStore(),
    };
  }

  const redisStore = await RedisConversationStore.createFromEnv();

  return {
    store: redisStore,
    close: async () => {
      await redisStore.close();
    },
  };
}

async function bootstrap(): Promise<void> {
  await healthcheckDb();

  const { store: conversationStore, close: closeConversationStore } =
    await createConversationStore();

  const calendarService = new CalendarService();
  const llmService = new LlmService();

  const app = express();
  app.set("trust proxy", true);

  app.use(express.urlencoded({ extended: false }));
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use("/twilio", createTwilioRouter({ conversationStore, calendarService }));
  app.use(createAuthRouter());

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    res.status(500).json({
      error: "Internal server error",
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  const onConversationConnection = createConversationWebSocketHandler({
    conversationStore,
    llmService,
    calendarService,
  });

  wss.on("connection", onConversationConnection);

  server.on("upgrade", (request, socket, head) => {
    try {
      const requestUrl = new URL(request.url ?? "/", config.BASE_URL);

      if (requestUrl.pathname !== "/conversation") {
        socket.destroy();
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    } catch {
      socket.destroy();
    }
  });

  server.listen(config.PORT, () => {
    console.log(`voice-calendar-agent listening on :${config.PORT}`);
  });

  const maintenanceIntervalMs = 60 * 60 * 1000;
  const maintenanceTimer = setInterval(() => {
    void runDbMaintenance().catch((error) => {
      console.error("DB maintenance failed", error);
    });
  }, maintenanceIntervalMs);

  void runDbMaintenance().catch((error) => {
    console.error("DB maintenance failed", error);
  });

  const shutdown = async () => {
    console.log("Shutting down...");

    server.close();
    wss.clients.forEach((client) => {
      try {
        client.close();
      } catch {
        // Ignore close failures during shutdown.
      }
    });

    await closeConversationStore?.();
    clearInterval(maintenanceTimer);
    await closeDb();

    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });
}

void bootstrap().catch((error) => {
  console.error("Failed to start server", error);
  process.exit(1);
});
