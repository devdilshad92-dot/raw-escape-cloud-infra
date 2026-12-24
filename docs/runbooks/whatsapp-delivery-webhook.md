# WhatsApp delivery updates and STOP replies

The Meta webhook is **off by default**. While it is off, `/api/webhooks/whatsapp`
answers 404 and automated messages show only "Sent", "Not sent" or "Failed".
"Sent" means Meta accepted the message, not that the customer received it.

## What it does once it is on

- **Delivery:** Meta reports `delivered`, `read` or `failed` for messages the system
  sent (waitlist offers today). The customer profile then shows Delivered, Read or
  Not delivered. Updates only move forward, so a late "sent" never undoes "read".
- **Repeats:** each update is recorded once, so Meta's retries change nothing.
- **STOP:** a reply of STOP, UNSUBSCRIBE, STOP ALL or OPT OUT withdraws that
  customer's marketing consent. Follow-ups then offer a call instead of WhatsApp.
  This works only when the number belongs to a saved customer profile.
- **Text:** what people write is never stored. Only the event id, its type and a
  hash are kept.

## Turning it on (owner)

1. In the Meta app, copy the **App secret**. Choose a long random **verify token**.
2. Set both on the server, then restart the backend:

   ```text
   WHATSAPP_APP_SECRET=<app secret>
   WHATSAPP_WEBHOOK_VERIFY_TOKEN=<your verify token>
   ```

3. In Meta's WhatsApp webhook settings, enter
   `https://<api host>/api/webhooks/whatsapp` and the same verify token, then
   subscribe to the **messages** field. Meta calls the GET endpoint once and
   expects the challenge back.
4. Send yourself a test template from the system, and check that the customer
   profile moves from Sent to Delivered and then Read.

Keep the app secret out of the repository and the frontend. If it leaks, reset it
in Meta and update the server: requests signed with the old secret are refused.

## Checks when something looks wrong

- 401 from the webhook: the app secret on the server does not match Meta's.
- 404: one of the two settings is empty.
- Delivered never appears: confirm the **messages** field is subscribed, and that
  the message was sent by the system. Messages opened by staff through wa.me go
  from their own phone and never get delivery updates.
