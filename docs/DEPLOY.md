# Deploying PlateGate

PlateGate is one Docker image plus PostgreSQL. It can run on a PC at the car park, or on a cloud server.

## Option A: a PC or small server on site

Good when cameras and barriers are on the car park's own network, and gates must keep working if the internet drops.

1. Install Docker (Docker Desktop on Windows, or Docker Engine on Linux).
2. Copy this repository to the machine, then `cp .env.example .env` and set strong values.
3. `docker compose up -d`
4. Give the machine a fixed IP address on the car park network, and point cameras at `http://<that-ip>:8080`.

## Option B: a cloud server

Good when several sites or people need the dashboard from anywhere.

1. Create a small Linux VM (1 vCPU and 1 to 2 GB RAM is plenty for a few gates).
2. Install Docker, copy the repository, set `.env`, run `docker compose up -d`.
3. Put HTTPS in front of it with a reverse proxy such as Caddy, and set `COOKIE_SECURE=true`:

   ```
   parking.example.com {
     reverse_proxy localhost:8080
   }
   ```
4. Gate controllers need a reliable internet connection to reach it.

You can also use a managed PostgreSQL (for example on AWS, Azure, Google Cloud, Supabase or Neon): drop the
`db` service and set `DATABASE_URL` directly.

## Settings

| Variable | Meaning |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET` | 32+ random characters used to sign logins |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | First admin account, created only when there are no users |
| `COOKIE_SECURE` | `true` once served over HTTPS |
| `TZ` | Timezone for "today" totals |
| `PORT` | HTTP port (default 8080) |

## Backups

```bash
docker compose exec db pg_dump -U plategate plategate > backup-$(date +%F).sql
```

Schedule this daily and keep copies off the machine.

## Updating

```bash
git pull
docker compose up -d --build
```

Database changes are applied automatically when the server starts.

## Limits of this version

- Run one app container. Live updates use an in-memory channel; several containers would need Postgres
  LISTEN/NOTIFY or Redis instead.
- Card payments are recorded by the operator. A card terminal or online payment provider is not integrated yet.
- The dashboard loads its fonts from Google Fonts and falls back to system fonts without internet.
