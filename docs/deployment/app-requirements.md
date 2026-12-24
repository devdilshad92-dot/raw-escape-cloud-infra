# What the application needs from the server

Notes for whoever builds the deployment. These are requirements of the application code; nothing here is provisioned yet.

## Proxy

| Need | Why |
| --- | --- |
| Pass the real client address (`X-Forwarded-For`) and start Uvicorn with `--proxy-headers --forwarded-allow-ips=<proxy address>` | Rate limits are counted per address. Without this every visitor shares the proxy's address, so one busy visitor can block everyone. Never trust `*`: a visitor could then fake their address |
| Block `/metrics` from the internet | It has no login |
| Do not log query strings for `/booking/` and `/api/public/bookings/` | Booking links contain an access token. The site now sends it to the API in a header, but the page link itself still carries it |
| `Permissions-Policy: camera=(self)` | The check-in scanner uses the phone camera |
| `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` and a frame rule (`frame-ancestors 'self'`) | The application does not set these |

## Processes

- **Rate limits are kept in memory, per process.** With 4 workers each limit is 4 times looser. Run one worker, or move the limits to a shared store first.
- **Run `python -m app.workers.reservation_expiry` every minute.** It releases unpaid holds and tells the waitlist about free seats, including seats freed by refunds. It also deletes the stored PDFs of private brochure links that expired or were stopped. Once WhatsApp is configured it also sends the booking confirmation, once per booking, for online payments captured in the last 6 hours. Overlapping runs do not send twice.
- **Run `python -m app.workers.automations` every 5 to 10 minutes** if staff use automation rules. Without it active rules do nothing; the Automations screen shows when rules were last checked. Overlapping runs are safe.
- **Run `python -m app.workers.id_photo_retention` once a day.** It deletes travellers' ID photos 30 days after their trek ends (`ID_PHOTO_RETENTION_DAYS`). Without it the photos are kept forever. Overlapping runs are safe, and a photo that fails is tried again the next day.
- Run `alembic upgrade head` once per release, before the new version starts.

## Storage permissions

The application role needs `PutObject`, `GetObject` and `DeleteObject` on the public media prefix (deleting from the media library removes the file), and `PutObject` and `GetObject` on the private prefix. `GetObject` also covers the check made after a payment proof is uploaded. The ID photo job also needs `DeleteObject` on `permits/*` in the private bucket, and `ListBucket` limited to that prefix. If the bucket keeps versions, add a lifecycle rule that removes old versions under `permits/`, or deleted photos stay recoverable. A lifecycle rule should also clear uploads the customer never confirmed. Expired desk drafts are deleted by the existing reservation expiry job.

## Settings added by the admin work

| Variable | Default | Meaning |
| --- | --- | --- |
| `MAX_OPEN_HOLDS_PER_CUSTOMER` | 3 | Unpaid reservations one customer may keep open |
| `LOGIN_IP_RATE_LIMIT_MAX_ATTEMPTS` / `LOGIN_IP_RATE_LIMIT_WINDOW_SECONDS` | 30 / 300 | Staff sign-in attempts from one address |
| `TWO_FACTOR_KEY` | empty (derived from `JWT_SECRET_KEY`) | Protects staff two-factor sign-in. 32+ characters. Set it before anyone turns two-factor on |

### Two-factor key

Authenticator codes and recovery codes both depend on the key in use. Changing `TWO_FACTOR_KEY`, or changing `JWT_SECRET_KEY` while `TWO_FACTOR_KEY` is empty, stops them for everyone who turned two-factor on. Setting a separate `TWO_FACTOR_KEY` lets the sign-in secret change without that effect.

A super admin can reset another person in Team. If no super admin can sign in, remove that one person's rows in the database, then have them set two-factor up again:

```sql
DELETE FROM admin_recovery_codes WHERE admin_user_id = (SELECT id FROM admin_users WHERE email = '<email>');
DELETE FROM admin_two_factor WHERE admin_user_id = (SELECT id FROM admin_users WHERE email = '<email>');
```

## First release after the session change

Staff are signed out once: older sign-ins have no stored session.
