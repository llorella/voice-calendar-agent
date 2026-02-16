import { createClient } from "redis";
import { config } from "../config";
import {
  ConversationSession,
  ConversationStore,
} from "./types";

function keyFor(callSid: string): string {
  return `voice-calendar:session:${callSid}`;
}

export class RedisConversationStore implements ConversationStore {
  constructor(
    private readonly redis: {
      on(event: "error", listener: (error: unknown) => void): void;
      connect(): Promise<unknown>;
      get(key: string): Promise<string | null>;
      set(
        key: string,
        value: string,
        options?: { EX: number }
      ): Promise<unknown>;
      del(key: string): Promise<number>;
      quit(): Promise<unknown>;
    }
  ) {}

  static async createFromEnv(): Promise<RedisConversationStore> {
    if (!config.REDIS_URL) {
      throw new Error("REDIS_URL is not set");
    }

    const client = createClient({
      url: config.REDIS_URL,
    });

    client.on("error", (error) => {
      console.error("Redis client error", error);
    });

    await client.connect();
    return new RedisConversationStore(client);
  }

  async get(callSid: string): Promise<ConversationSession | null> {
    const serialized = await this.redis.get(keyFor(callSid));
    if (!serialized) {
      return null;
    }

    try {
      return JSON.parse(serialized) as ConversationSession;
    } catch {
      await this.redis.del(keyFor(callSid));
      return null;
    }
  }

  async upsert(session: ConversationSession): Promise<void> {
    await this.redis.set(keyFor(session.callSid), JSON.stringify(session), {
      EX: config.CONVERSATION_TTL_SECONDS,
    });
  }

  async delete(callSid: string): Promise<void> {
    await this.redis.del(keyFor(callSid));
  }

  async close(): Promise<void> {
    await this.redis.quit();
  }
}
