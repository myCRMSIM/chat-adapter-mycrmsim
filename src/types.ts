/** A value, or a function returning it. Functions run on every use, so keys can rotate or differ per tenant. */
export type Resolvable<T> = T | (() => T | Promise<T>);

export interface MyCrmSimAdapterConfig {
  /** Workspace (Custom Location) API key. Env: MYCRMSIM_API_KEY. */
  apiKey?: Resolvable<string>;
  /** Workspace location id. Env: MYCRMSIM_LOCATION_ID. */
  locationId?: Resolvable<string>;
  /** myCRMSIM user id sent with each message. Env: MYCRMSIM_USER_ID. */
  userId?: Resolvable<string>;
  /** API host, without the /api/v1/custom-location path. Env: MYCRMSIM_BASE_URL. */
  baseUrl?: string;
  /** Secret your inbound webhook sends in a custom header. Env: MYCRMSIM_WEBHOOK_SECRET. */
  webhookSecret?: Resolvable<string>;
  /** Header carrying the secret. Env: MYCRMSIM_WEBHOOK_HEADER. Default x-webhook-key. */
  webhookHeader?: string;
  /** Name shown as the bot. Default "myCRMSIM". */
  userName?: string;
  fetch?: typeof fetch;
}

export interface MyCrmSimThreadId {
  locationId: string;
  /** Contact phone number (E.164) or Apple ID email. */
  contact: string;
}

/** Raw shape of an inbound webhook event (extra keys are ignored). */
export interface MyCrmSimWebhookEvent {
  type: "MESSAGE" | "CALL" | "STATUS-UPDATE" | "TEST" | string;
  location_id?: string;
  phone?: string;
  message?: string;
  message_id?: string;
  channel?: string;
  isMe?: boolean;
  attachments?: Array<string | { url?: string; type?: string; name?: string }>;
  status?: string;
  reaction?: { kind: string; emoji: string; reacted_to?: string };
  [key: string]: unknown;
}

export type MyCrmSimRawMessage = MyCrmSimWebhookEvent;
