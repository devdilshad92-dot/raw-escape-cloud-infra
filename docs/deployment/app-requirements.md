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
- **Run `python -m app.workers.reservation_expiry` every minute.** It releases unpaid holds and tells the waitlist about free seats, including seats freed by refunds.
- **Run `python -m app.workers.automations` every 5 to 10 minutes** if staff use automation rules. Without it active rules do nothing; the Automations screen shows when rules were last checked. Overlapping runs are safe.
- Run `alembic upgrade head` once per release, before the new version starts.

## Storage permissions

The application role needs `PutObject`, `GetObject` and `DeleteObject` on the public media prefix (deleting from the media library removes the file), and `PutObject` and `GetObject` on the private prefix.

## Settings added by the admin work

| Variable | Default | Meaning |
| --- | --- | --- |
| `MAX_OPEN_HOLDS_PER_CUSTOMER` | 3 | Unpaid reservations one customer may keep open |
| `LOGIN_IP_RATE_LIMIT_MAX_ATTEMPTS` / `LOGIN_IP_RATE_LIMIT_WINDOW_SECONDS` | 30 / 300 | Staff sign-in attempts from one address |

## First release after the session change

Staff are signed out once: older sign-ins have no stored session.
