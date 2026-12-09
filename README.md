# GH Streaks

A GitHub contribution streak tracker. See your current and longest streaks, a
contribution heatmap for any year, weekday and monthly patterns, compare users,
grab a README badge, and get an email when your streak is at risk.

It started as a single static page and is now a small full-stack app: a Fastify
server, SQLite storage, GitHub OAuth for private-inclusive data, and streak
reminder emails. The frontend is framework-free vanilla JS with no build step.

## Features

- Current streak (does not break just because today has no contributions yet)
  with an at-risk highlight, longest streak, totals for the last year and all
  time, busiest day, and daily average.
- Top 5 longest streaks with date ranges.
- Contribution heatmap with year navigation (last 365 days by default).
- Weekday and monthly contribution charts (inline SVG, no chart library).
- Compare view: rank several users by current streak using public data.
- Sign in with GitHub to include private contributions in your own stats.
- Streak reminder emails (opt-in) via SMTP.
- A shields-style SVG badge for any public user, for your README.
- Installable PWA with offline app shell.
- Light and dark themes following the system preference.

## Tech stack

- Node 22, ESM, [Fastify](https://fastify.dev/)
- [better-sqlite3](https://github.com/WiseLibs/better-sqlite3) for storage
- [node-cron](https://github.com/node-cron/node-cron) for the reminder schedule
- [nodemailer](https://nodemailer.com/) for email
- Vanilla JS frontend, no build step

The streak math lives in `src/streaks.js`. It is a pure module imported by the
server and served to the browser as `/js/streaks.js`, so there is a single
source of truth.

## Local development

```bash
npm install
cp .env.example .env      # optional; sane defaults work without it
npm start                 # http://localhost:3000
```

Run the tests (Node's built-in test runner, no extra frameworks):

```bash
npm test
```

The same `npm ci && npm test` run happens in GitHub Actions on every pull
request and on pushes to `main` (see `.github/workflows/ci.yml`).

The app boots and serves all public features even without OAuth or SMTP
configured. Sign-in and private-inclusive data are simply disabled until you add
GitHub OAuth credentials.

## Configuration

All configuration is via environment variables (see `.env.example`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `BASE_URL` | `http://localhost:3000` | Public base URL (OAuth redirect, emails, badge snippets) |
| `DATABASE_PATH` | `./data/gh-streaks.db` | SQLite file path |
| `SESSION_SECRET` | generated | Signs session cookies and derives the token-encryption key |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | empty | GitHub OAuth app credentials |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` | empty / `587` | SMTP for reminder emails |

Set `SESSION_SECRET` in production. Without it an ephemeral secret is generated
and sessions (and stored tokens) do not survive a restart.

### GitHub OAuth setup

1. Create an OAuth app at https://github.com/settings/developers.
2. Set the Authorization callback URL to `<BASE_URL>/auth/callback`
   (for example `https://gh-streaks.example.com/auth/callback`).
3. The app requests the `read:user` scope, which lets the GitHub GraphQL API
   report your private contribution counts (the counts, not repo contents).
4. Put the client id and secret in `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`.

Access tokens are encrypted at rest with AES-256-GCM using a key derived from
`SESSION_SECRET`.

### SMTP and reminders

Set the `SMTP_*` variables to enable reminder emails. A user opts in from
Settings (reminder toggle, email, hour, timezone). Once an hour the server
checks each opted-in user whose local hour matches their setting; if they have
no contributions yet that day, it emails them once. Without SMTP configured,
preferences still save but no email is sent, and the UI says so.

## Badge

Any public user has a live badge:

```
https://<BASE_URL>/badge/<username>.svg
```

Markdown for a README (also copyable from a user's dashboard):

```markdown
[![GitHub streak](https://<BASE_URL>/badge/<username>.svg)](https://<BASE_URL>/?user=<username>)
```

## API

- `GET /api/config` - `{ oauthConfigured, smtpConfigured, user }`
- `GET /api/contributions/:login` - cached public contribution data
- `GET /api/me/contributions` - private-inclusive data (requires sign-in)
- `GET /api/me/reminders` and `PUT /api/me/reminders` - reminder settings
- `GET /badge/:login.svg` - streak badge (cached 1h)
- `GET /healthz` - `{ ok: true }`

## Docker deploy

The image runs as a non-root user with a `/healthz` healthcheck. Compose runs
the app on loopback only; a Caddy container terminates TLS and is the sole
service publishing public ports.

```bash
cp .env.example .env        # fill in secrets
export SITE_ADDRESS=gh-streaks.example.com
docker compose up -d --build
```

- The app is published only on `127.0.0.1:3000`; do not expose it directly.
- Caddy publishes `80` and `443` and reverse-proxies to the app.
- SQLite is persisted in the `./data` volume; Caddy state in named volumes.

## Data sources

- Public contributions: the CORS-enabled
  [jogruber github-contributions-api](https://github.com/jogruber/github-contributions-api),
  fetched server-side and cached about an hour.
- Private-inclusive contributions: the authenticated GitHub GraphQL
  `contributionsCollection` calendar, fetched per year from account creation.
