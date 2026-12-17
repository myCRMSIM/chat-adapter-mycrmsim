import { describe, expect, it, vi } from "vitest";
import { createMyCrmSimAdapter } from "../src/index.js";

const cfg = { apiKey: "k", locationId: "loc1", userId: "u1", baseUrl: "https://api.test", webhookSecret: "s3cret" };

function adapterWith(fetchImpl: any) {
  return createMyCrmSimAdapter({ ...cfg, fetch: fetchImpl });
}

describe("thread ids", () => {
  it("round-trips phone and email contacts", () => {
    const a = createMyCrmSimAdapter(cfg);
    for (const contact of ["+61412345678", "jo@icloud.com"]) {
      const id = a.encodeThreadId({ locationId: "loc1", contact });
      expect(a.decodeThreadId(id)).toEqual({ locationId: "loc1", contact });
    }
  });
  it("rejects foreign ids", () => {
    expect(() => createMyCrmSimAdapter(cfg).decodeThreadId("slack:a:b")).toThrow();
  });
});

describe("config", () => {
  it("lists every missing value", () => {
    expect(() => createMyCrmSimAdapter({})).toThrow(/apiKey.*locationId.*userId/);
  });
});

describe("postMessage", () => {
  it("sends with the key header and our own message_id", async () => {
    const fetchMock = vi.fn(async () => new Response('{"message":"Event sent to SQS successfully","messageId":"q1"}', { status: 200 }));
    const a = adapterWith(fetchMock);
    const threadId = a.encodeThreadId({ locationId: "loc1", contact: "+15550001" });
    const res = await a.postMessage(threadId, "hello");
    const [url, init] = fetchMock.mock.calls[0] as any;
    expect(url).toBe("https://api.test/api/v1/custom-location/messages");
    expect(init.headers["x-custom-location-key"]).toBe("k");
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ location_id: "loc1", user_id: "u1", phone: "+15550001", message: "hello" });
    expect(body.message_id).toBe(res.id);
  });
  it("surfaces API errors", async () => {
    const a = adapterWith(async () => new Response(JSON.stringify({ error: "no mac" }), { status: 400 }));
    await expect(a.postMessage(a.encodeThreadId({ locationId: "loc1", contact: "+1" }), "x")).rejects.toThrow(/400: no mac/);
  });
});

describe("200-status rejections", () => {
  it("treats a send answered 200 without a messageId as a failure", async () => {
    const a = adapterWith(async () => new Response('{"message":"Missing required fields: phone"}', { status: 200 }));
    await expect(a.postMessage(a.encodeThreadId({ locationId: "loc1", contact: "+1" }), "x")).rejects.toThrow(/Missing required fields/);
  });
});

describe("reactions", () => {
  it("maps emoji names to tapbacks", async () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    const a = adapterWith(fetchMock);
    const t = a.encodeThreadId({ locationId: "loc1", contact: "+1" });
    await a.addReaction(t, "m1", "thumbs_up");
    expect(JSON.parse((fetchMock.mock.calls[0] as any)[1].body).reaction).toBe("like");
    await expect(a.addReaction(t, "m1", "pizza")).rejects.toThrow(/Unsupported tapback/);
  });
});

describe("handleWebhook", () => {
  const req = (body: unknown, secret?: string) =>
    new Request("https://x/hook", { method: "POST", body: JSON.stringify(body), headers: secret ? { "x-webhook-key": secret } : {} });

  it("rejects a missing or wrong secret", async () => {
    const a = createMyCrmSimAdapter(cfg);
    expect((await a.handleWebhook(req([]))).status).toBe(401);
    expect((await a.handleWebhook(req([], "nope"))).status).toBe(401);
  });
  it("passes MESSAGE events to the chat and skips the rest", async () => {
    const a = createMyCrmSimAdapter(cfg);
    const processMessage = vi.fn();
    await a.initialize({ processMessage, getLogger: () => console } as any);
    const res = await a.handleWebhook(
      req([
        { type: "MESSAGE", phone: "+15550001", message: "hi", message_id: "in1", location_id: "loc1" },
        { type: "STATUS-UPDATE", message_id: "x", status: "delivered" },
        { type: "TEST" },
      ], "s3cret"),
    );
    expect(res.status).toBe(200);
    expect(processMessage).toHaveBeenCalledTimes(1);
    const msg = await processMessage.mock.calls[0]![2]();
    expect(msg.text).toBe("hi");
    expect(msg.author.isMe).toBe(false);
    expect(a.decodeThreadId(msg.threadId).contact).toBe("+15550001");
  });
  it("marks messages sent from the phone as ours", () => {
    const m = createMyCrmSimAdapter(cfg).parseMessage({ type: "MESSAGE", phone: "+1", message: "yo", isMe: true });
    expect(m.author.isMe).toBe(true);
  });
});
