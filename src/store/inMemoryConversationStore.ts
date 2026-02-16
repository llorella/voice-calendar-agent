import { config } from "../config";
import {
  ConversationSession,
  ConversationStore,
} from "./types";

type ExpiringSession = {
  session: ConversationSession;
  expiresAt: number;
};

export class InMemoryConversationStore implements ConversationStore {
  private readonly sessions = new Map<string, ExpiringSession>();

  async get(callSid: string): Promise<ConversationSession | null> {
    const entry = this.sessions.get(callSid);

    if (!entry) {
      return null;
    }

    if (entry.expiresAt < Date.now()) {
      this.sessions.delete(callSid);
      return null;
    }

    return entry.session;
  }

  async upsert(session: ConversationSession): Promise<void> {
    this.sessions.set(session.callSid, {
      session,
      expiresAt: Date.now() + config.CONVERSATION_TTL_SECONDS * 1000,
    });
  }

  async delete(callSid: string): Promise<void> {
    this.sessions.delete(callSid);
  }
}
