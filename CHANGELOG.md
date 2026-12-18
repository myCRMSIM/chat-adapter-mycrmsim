# Changelog

## 0.2.1 - 2026-12-18

- Inbound webhook events now use the configured `locationId` for the thread id (falling back to the event's `location_id` only when unset), so replies pass the API key check when an event carries a different workspace identifier.

## 0.2.0 - 2026-12-17

- Credentials (`apiKey`, `locationId`, `userId`, `webhookSecret`) can be functions, sync or async, resolved on every use.

## 0.1.0 - 2026-12-17

- First release: send and receive iMessage, SMS, WhatsApp and RCS through a myCRMSIM workspace; tapback reactions; edit and unsend (iMessage Advanced Mode); one attachment per message; `checkIMessage`.
