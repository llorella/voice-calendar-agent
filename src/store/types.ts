export type ConversationMessage = {
  role: "user" | "assistant";
  content: unknown;
};

export type ConversationSession = {
  callSid: string;
  phoneNumber: string;
  timezone: string;
  history: ConversationMessage[];
  toolResultCache: Record<string, string>;
  createdAt: string;
  updatedAt: string;
};

export interface ConversationStore {
  get(callSid: string): Promise<ConversationSession | null>;
  upsert(session: ConversationSession): Promise<void>;
  delete(callSid: string): Promise<void>;
}
