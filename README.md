# PlateGate

Car park control with automatic number plate recognition (ANPR).

- Cameras at each gate read plates as cars arrive and leave.
- Staff cars on the whitelist park free. Guests pay a configurable rate when they leave, or earlier at a pay station.
- Any number of gates, each with entry and exit cameras. A car can enter at one gate and leave by another.
- Operators watch a live dashboard: cars inside with running timers and fees, cars waiting to pay, unclear plate reads, and gate health.
- Every barrier opening, waived fee and price change is recorded in an audit log.

## How it fits together

```
 [ANPR camera] --plate read--> [PlateGate server] <--live--> [Dashboard in a browser]
       |                          |        |
 [Gate controller] <--"open"------+    [PostgreSQL]
       |
   [Barrier relay]
```

1. A camera (or a small gate PC next to it) sends each plate read to `POST /api/device/reads` with its own key.
2. The server decides and answers `open` or `hold`, with a message for a display.
3. The gate controller opens the barrier on `open`. It also listens on `GET /api/device/commands` for openings
   that happen later, for example when a guest pays at the booth or an operator opens the barrier by hand.

See [docs/CAMERAS.md](docs/CAMERAS.md) for connecting real cameras and barriers.

## Rules

| Situation | What happens |
|---|---|
| Entry, any car | Session starts, barrier opens |
| Entry at a staff-only gate, not on the staff list | Barrier stays shut |
| Exit, staff car | Free, barrier opens |
| Exit, guest within the free minutes | Free, barrier opens |
| Exit, guest owes money | Barrier holds, car shows under "Needs attention" until paid |
| Exit, guest who prepaid at a pay station within the exit window | Barrier opens |
| Plate read below the confidence threshold | Barrier holds, an operator checks the plate |
| Exit with no entry on record | Barrier holds, an operator decides |
| Same camera reads the same plate again within a few seconds | Ignored, previous answer repeated |

Plates are matched ignoring spaces, punctuation and look-alike characters (`O`/`0`, `I`/`1`, `B`/`8`, ...), so small misreads still match.

Fees: each started hour (or each minute) at the hourly rate, after the free minutes, capped per 24 hours. All of this is set on the Tariff page.

## Run it with Docker

```bash
cp .env.example .env      # then edit the passwords and secret
docker compose up -d
```

Open http://localhost:8080 and sign in with `ADMIN_USERNAME` / `ADMIN_PASSWORD`. Then:

1. **Gates & cameras:** add your gates, then a camera for each lane. Copy each camera key into that camera.
2. **Staff plates:** add staff cars, or paste them from a spreadsheet.
3. **Tariff:** set your currency, hourly price, free minutes and daily maximum.
4. **Users:** add operator accounts for the people running the gates.

Deployment options are in [docs/DEPLOY.md](docs/DEPLOY.md).

## Pilot with phones as cameras

Any phone, tablet or laptop with a browser can act as a gate camera: it reads plates with its camera,
or you type them. See [docs/PILOT.md](docs/PILOT.md) for a Wi-Fi test with two laptops, a tablet and two phones.

## Try it without cameras

```bash
npm run seed:demo -w server     # adds two demo gates and writes simulator/cameras.json
npm run simulate                # sends fake traffic
```

See [docs/SIMULATOR.md](docs/SIMULATOR.md).

## Develop

Requires Node.js 20+ and PostgreSQL 14+.

```bash
npm install
export DATABASE_URL=postgres://localhost/plategate JWT_SECRET=$(openssl rand -base64 48) ADMIN_PASSWORD=admin-password-1
npm run build -w packages/core
npm run dev:server              # API on :8080, applies database migrations on start
npm run dev:web                 # dashboard on :5173, proxies /api to :8080
```

Tests need a throwaway database (it is wiped on every run):

```bash
TEST_DATABASE_URL=postgres://localhost/plategate_test npm test
```

| Folder | What's in it |
|---|---|
| `packages/core` | Fee calculation and plate matching, shared by server and dashboard |
| `server` | Fastify API, PostgreSQL migrations, car park rules (`src/services.ts`) |
| `web` | React dashboard |
| `simulator` | Fake cameras for testing |
| `web/src/gate` | Phone gate camera page (`/gate`) with in-browser plate reading |
| `deploy` | HTTPS setup for the Wi-Fi pilot |
| `docs` | Pilot, camera, deployment and simulator guides |
