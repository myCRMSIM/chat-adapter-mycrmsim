# chat-adapter-mycrmsim

[Chat SDK](https://chat-sdk.dev) adapter for [myCRMSIM](https://mycrmsim.com). Your bot sends and receives iMessage, SMS, WhatsApp and RCS through a myCRMSIM workspace. Which channel a message uses is decided by the workspace's Message Routing.

## Install

```bash
npm install chat-adapter-mycrmsim chat @chat-adapter/state-memory
```

## Set up myCRMSIM

1. In myCRMSIM open **Developers → API Keys** and create a key (**New line** sets up a workspace, a line and a key in one step).
2. Open the workspace's **Setup Guide** and note the `location_id`, your user id and the API host.
3. Add an inbound webhook URL on the workspace pointing at your bot's route, with a custom header such as `x-webhook-key: <long random value>`.

## Use

```ts
import { Chat } from "chat";
import { createMemoryState } from "@chat-adapter/state-memory";
import { createMyCrmSimAdapter } from "chat-adapter-mycrmsim";

const bot = new Chat({
  userName: "mybot",
  adapters: { mycrmsim: createMyCrmSimAdapter() },
  state: createMemoryState(),
});

bot.onDirectMessage(async (thread, message) => {
  await thread.post(`You said: ${message.text}`);
});

// e.g. Next.js: app/api/webhooks/mycrmsim/route.ts
export const POST = (req: Request) => bot.webhooks.mycrmsim(req);
```

## Configuration

| Option | Env | |
|---|---|---|
| `apiKey` | `MYCRMSIM_API_KEY` | Workspace API key (required) |
| `locationId` | `MYCRMSIM_LOCATION_ID` | Workspace location id (required) |
| `userId` | `MYCRMSIM_USER_ID` | Your myCRMSIM user id (required) |
| `baseUrl` | `MYCRMSIM_BASE_URL` | API host, default `https://backend.mysmsgateway.app` |
| `webhookSecret` | `MYCRMSIM_WEBHOOK_SECRET` | Value of the webhook header; requests without it get 401 |
| `webhookHeader` | `MYCRMSIM_WEBHOOK_HEADER` | Header name, default `x-webhook-key` |

`apiKey`, `locationId`, `userId` and `webhookSecret` also accept a function (sync or async) that is called on every use, so keys can rotate or differ per tenant:

```ts
createMyCrmSimAdapter({
  apiKey: async () => await vault.get("mycrmsim-key"),
  locationId: () => currentTenant().locationId,
  userId: "5",
});
```

Thread ids look like `mycrmsim:<location>:<contact>` (base64url segments). A contact is a phone number or, for iMessage, an Apple ID email.

## Features

| | |
|---|---|
| Send text and one attachment | Yes |
| Receive messages and attachments | Yes (`MESSAGE` webhook events) |
| Reactions | Add only: love, like, dislike, laugh, emphasize, question (iMessage tapbacks) |
| Edit | Yes, iMessage Advanced Mode, within 15 minutes |
| Delete | Unsends, iMessage Advanced Mode, within 2 minutes |
| Cards, streaming, typing | No |
| Message history | Not from the API; Chat SDK's message store is used |
| `checkIMessage(contact)` | Extra method: whether a number or email has iMessage |

Edit, unsend and tapbacks need a Mac in Advanced Mode on the workspace. Call, status and test webhook events are ignored.

## License

MIT
