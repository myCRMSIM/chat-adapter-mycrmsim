import { randomUUID, timingSafeEqual } from "node:crypto";
import {
  Message,
  type Adapter,
  type AdapterPostableMessage,
  type Attachment,
  type ChatInstance,
  type EmojiValue,
  type FetchOptions,
  type FetchResult,
  type FormattedContent,
  type Logger,
  type RawMessage,
  type ThreadInfo,
  type WebhookOptions,
} from "chat";
import { MyCrmSimFormatConverter } from "./format.js";
import type {
  MyCrmSimAdapterConfig,
  Resolvable,
  MyCrmSimRawMessage,
  MyCrmSimThreadId,
  MyCrmSimWebhookEvent,
} from "./types.js";

export type { MyCrmSimAdapterConfig, Resolvable, MyCrmSimThreadId, MyCrmSimWebhookEvent } from "./types.js";
export { MyCrmSimFormatConverter } from "./format.js";

const DEFAULT_BASE_URL = "https://backend.mysmsgateway.app";

/** Tapbacks the API accepts, keyed by the Chat SDK emoji name. */
const REACTIONS: Record<string, string> = {
  heart: "love", love: "love", red_heart: "love",
  thumbs_up: "like", "+1": "like", like: "like",
  thumbs_down: "dislike", "-1": "dislike", dislike: "dislike",
  laugh: "laugh", joy: "laugh", laughing: "laugh",
  bangbang: "emphasize", exclamation: "emphasize", emphasize: "emphasize",
  question: "question", grey_question: "question",
};

export class MyCrmSimError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "MyCrmSimError";
  }
}

const resolve = async <T>(v: Resolvable<T> | undefined): Promise<T | undefined> =>
  typeof v === "function" ? (v as () => T | Promise<T>)() : v;

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const unb64 = (s: string) => Buffer.from(s, "base64url").toString();

export class MyCrmSimAdapter
  implements Adapter<MyCrmSimThreadId, MyCrmSimRawMessage>
{
  readonly name = "mycrmsim";
  readonly userName: string;
  readonly persistMessageHistory = true;

  private chat?: ChatInstance;
  private logger?: Logger;
  private readonly apiKey: Resolvable<string>;
  private readonly locationId: Resolvable<string>;
  private readonly userId: Resolvable<string>;
  /** Last resolved location id, for inbound events that omit location_id. */
  private resolvedLocationId?: string;
  private readonly baseUrl: string;
  private readonly webhookSecret?: Resolvable<string>;
  private readonly webhookHeader: string;
  private readonly fetchImpl: typeof fetch;
  private readonly converter = new MyCrmSimFormatConverter();

  constructor(config: MyCrmSimAdapterConfig = {}) {
    const env = process.env;
    const apiKey = config.apiKey ?? env.MYCRMSIM_API_KEY;
    const locationId = config.locationId ?? env.MYCRMSIM_LOCATION_ID;
    const userId = config.userId ?? env.MYCRMSIM_USER_ID;
    const missing = [
      !apiKey && "apiKey (MYCRMSIM_API_KEY)",
      !locationId && "locationId (MYCRMSIM_LOCATION_ID)",
      !userId && "userId (MYCRMSIM_USER_ID)",
    ].filter(Boolean);
    if (missing.length) throw new MyCrmSimError(`Missing myCRMSIM config: ${missing.join(", ")}`);
    this.apiKey = apiKey!;
    this.locationId = locationId!;
    this.userId = userId!;
    if (typeof locationId === "string") this.resolvedLocationId = locationId;
    this.baseUrl = (config.baseUrl ?? env.MYCRMSIM_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.webhookSecret = config.webhookSecret ?? env.MYCRMSIM_WEBHOOK_SECRET;
    this.webhookHeader = (config.webhookHeader ?? env.MYCRMSIM_WEBHOOK_HEADER ?? "x-webhook-key").toLowerCase();
    this.userName = config.userName ?? "myCRMSIM";
    this.fetchImpl = config.fetch ?? fetch;
  }

  async initialize(chat: ChatInstance): Promise<void> {
    this.chat = chat;
    this.logger = chat.getLogger("mycrmsim");
  }

  // ---- thread ids: mycrmsim:<location>:<contact> ----
  encodeThreadId(d: MyCrmSimThreadId): string {
    return `mycrmsim:${b64(d.locationId)}:${b64(d.contact)}`;
  }
  decodeThreadId(threadId: string): MyCrmSimThreadId {
    const [prefix, loc, contact] = threadId.split(":");
    if (prefix !== "mycrmsim" || !loc || !contact) {
      throw new MyCrmSimError(`Invalid myCRMSIM thread id: ${threadId}`);
    }
    return { locationId: unb64(loc), contact: unb64(contact) };
  }
  channelIdFromThreadId(threadId: string): string {
    return `mycrmsim:${threadId.split(":")[1]}`;
  }
  isDM(): boolean {
    return true;
  }

  // ---- inbound ----
  async handleWebhook(request: Request, options?: WebhookOptions): Promise<Response> {
    const body = await request.text();
    const secret = await resolve(this.webhookSecret);
    if (secret && !this.secretMatches(request.headers.get(this.webhookHeader), secret)) {
      return new Response("Unauthorized", { status: 401 });
    }
    this.resolvedLocationId = await resolve(this.locationId);
    let payload: unknown;
    try {
      payload = JSON.parse(body);
    } catch {
      return new Response("Bad Request", { status: 400 });
    }
    // The webhook body is an array of events, usually one.
    const events = (Array.isArray(payload) ? payload : [payload]) as MyCrmSimWebhookEvent[];
    for (const event of events) {
      if (event?.type !== "MESSAGE" || !event.phone) continue; // CALL, STATUS-UPDATE, TEST ignored
      // The configured location is the one sends use; the event's location_id can be a
      // different workspace identifier, and using it makes the reply fail the key check.
      const locationId = this.resolvedLocationId ?? event.location_id ?? "";
      const threadId = this.encodeThreadId({ locationId, contact: event.phone });
      this.chat?.processMessage(this, threadId, () => Promise.resolve(this.parseMessage(event)), options);
    }
    return new Response("OK", { status: 200 });
  }

  private secretMatches(given: string | null, secret: string): boolean {
    if (!given || !secret) return false;
    const a = Buffer.from(given);
    const b = Buffer.from(secret);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  parseMessage(raw: MyCrmSimRawMessage): Message<MyCrmSimRawMessage> {
    const contact = raw.phone ?? "unknown";
    const text = raw.reaction ? `${raw.reaction.emoji} (reaction)` : (raw.message ?? "");
    const attachments: Attachment[] = (raw.attachments ?? []).map((a) => {
      const url = typeof a === "string" ? a : a.url;
      return { type: guessType(url, typeof a === "string" ? undefined : a.type), url };
    });
    const isMe = raw.isMe === true;
    return new Message<MyCrmSimRawMessage>({
      id: raw.message_id ?? `in_${randomUUID()}`,
      threadId: this.encodeThreadId({ locationId: this.resolvedLocationId ?? raw.location_id ?? "", contact }),
      text,
      formatted: this.converter.toAst(text),
      raw,
      author: {
        userId: isMe ? "me" : contact,
        userName: isMe ? this.userName : contact,
        fullName: isMe ? this.userName : contact,
        isBot: isMe,
        isMe,
      },
      metadata: { dateSent: new Date(), edited: false },
      attachments,
      isMention: true, // every message on a 1:1 line is addressed to the bot
    });
  }

  // ---- outbound ----
  async postMessage(threadId: string, message: AdapterPostableMessage): Promise<RawMessage<MyCrmSimRawMessage>> {
    const { locationId, contact } = this.decodeThreadId(threadId);
    const messageId = `chat_${randomUUID()}`;
    const text = this.renderPostable(message);
    const attachments = collectAttachmentUrls(message);
    if (attachments.length > 1) {
      throw new MyCrmSimError("myCRMSIM allows 1 attachment per message");
    }
    await this.api("POST", "/messages", {
      location_id: locationId,
      user_id: (await resolve(this.userId)) ?? "",
      phone: contact,
      message: text,
      message_id: messageId,
      ...(attachments.length ? { attachments } : {}),
    });
    return { id: messageId, threadId, raw: { type: "MESSAGE", phone: contact, message: text, message_id: messageId, isMe: true } };
  }

  async editMessage(threadId: string, messageId: string, message: AdapterPostableMessage): Promise<RawMessage<MyCrmSimRawMessage>> {
    const { locationId, contact } = this.decodeThreadId(threadId);
    const text = this.renderPostable(message);
    await this.api("POST", `/messages/${encodeURIComponent(messageId)}/edit`, { location_id: locationId, message: text });
    return { id: messageId, threadId, raw: { type: "MESSAGE", phone: contact, message: text, message_id: messageId, isMe: true } };
  }

  /** Unsends the message (iMessage Advanced Mode, within 2 minutes of sending). */
  async deleteMessage(threadId: string, messageId: string): Promise<void> {
    const { locationId } = this.decodeThreadId(threadId);
    await this.api("POST", `/messages/${encodeURIComponent(messageId)}/unsend`, { location_id: locationId });
  }

  async addReaction(threadId: string, messageId: string, emoji: EmojiValue | string): Promise<void> {
    const { locationId } = this.decodeThreadId(threadId);
    const name = typeof emoji === "string" ? emoji : emoji.name;
    const bare = name.startsWith(":") && name.endsWith(":") && name.length > 2 ? name.slice(1, -1) : name;
    const reaction = REACTIONS[bare];
    if (!reaction) {
      throw new MyCrmSimError(`Unsupported tapback "${name}". Use love, like, dislike, laugh, emphasize or question.`);
    }
    await this.api("POST", `/messages/${encodeURIComponent(messageId)}/reactions`, { location_id: locationId, reaction });
  }

  async removeReaction(): Promise<void> {
    throw new MyCrmSimError("myCRMSIM cannot remove an iMessage tapback once sent");
  }

  /** The Workspace API has no history endpoint, so history comes from Chat SDK's message store. */
  async fetchMessages(_threadId: string, _options?: FetchOptions): Promise<FetchResult<MyCrmSimRawMessage>> {
    return { messages: [] };
  }

  async fetchThread(threadId: string): Promise<ThreadInfo> {
    const { locationId, contact } = this.decodeThreadId(threadId);
    return { id: threadId, channelId: this.channelIdFromThreadId(threadId), isDM: true, metadata: { locationId, contact } };
  }

  async startTyping(): Promise<void> {
    // No typing indicator in the Workspace API.
  }

  renderFormatted(content: FormattedContent): string {
    return this.converter.fromAst(content);
  }

  // ---- extras ----
  /** Whether a phone number or Apple ID email can receive iMessage. */
  async checkIMessage(contact: string): Promise<unknown> {
    const key = contact.includes("@") ? "email" : "phone";
    return this.api("POST", "/contacts/check-imessage", { location_id: (await resolve(this.locationId)) ?? "", [key]: contact });
  }

  // ---- internals ----
  private renderPostable(message: AdapterPostableMessage): string {
    if (typeof message === "string") return message;
    if ("raw" in message) return message.raw;
    if ("markdown" in message) return this.converter.fromAst(this.converter.toAst(message.markdown));
    if ("ast" in message) return this.converter.fromAst(message.ast);
    throw new MyCrmSimError("Cards are not supported over iMessage, SMS, WhatsApp or RCS; post text instead");
  }

  private async api(method: string, path: string, body: unknown): Promise<unknown> {
    const res = await this.fetchImpl(`${this.baseUrl}/api/v1/custom-location${path}`, {
      method,
      headers: { "Content-Type": "application/json", "x-custom-location-key": (await resolve(this.apiKey)) ?? "" },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json: any;
    try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
    // The send service answers HTTP 200 even when it rejects a request
    // ({"message":"Missing required fields: phone"}), and confirms a queued send
    // with a messageId. So a send without a messageId is a failure.
    const rejected = path === "/messages" && method === "POST" && !json?.messageId;
    if (!res.ok || json?.error || json?.success === false || rejected) {
      const detail = json?.error ?? json?.message ?? text ?? res.statusText;
      this.logger?.error?.(`myCRMSIM ${method} ${path} failed (${res.status}): ${detail}`);
      throw new MyCrmSimError(`myCRMSIM ${res.status}: ${detail}`, res.status);
    }
    return json;
  }
}

function collectAttachmentUrls(message: AdapterPostableMessage): string[] {
  if (typeof message === "string" || !("attachments" in message) || !message.attachments) return [];
  return message.attachments.map((a) => a.url).filter((u): u is string => !!u);
}

const EXTENSIONS: Array<[Attachment["type"], string[]]> = [
  ["image", [".png", ".jpg", ".jpeg", ".gif", ".webp", ".heic"]],
  ["video", [".mp4", ".mov", ".m4v"]],
  ["audio", [".mp3", ".m4a", ".aac", ".ogg", ".opus", ".wav", ".caf"]],
];

function guessType(url?: string, mime?: string): Attachment["type"] {
  const m = (mime ?? "").toLowerCase();
  for (const kind of ["image", "video", "audio"] as const) if (m.startsWith(`${kind}/`)) return kind;
  const path = (url ?? "").toLowerCase().split("?")[0] ?? "";
  for (const [kind, exts] of EXTENSIONS) if (exts.some((e) => path.endsWith(e))) return kind;
  return "file";
}

export function createMyCrmSimAdapter(config?: MyCrmSimAdapterConfig): MyCrmSimAdapter {
  return new MyCrmSimAdapter(config);
}
