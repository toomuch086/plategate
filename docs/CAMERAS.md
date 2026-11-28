# Connecting cameras and barriers

## 1. Register the camera

In the dashboard go to **Gates & cameras**, add the gate, then **Add camera** with its lane (entry or exit).
The camera key is shown once. Copy it into the camera or gate controller. Use **New key** if it is lost.

## 2. Send plate reads

```http
POST /api/device/reads
Authorization: Bearer pgcam_xxxxxxxx
Content-Type: application/json

{ "plate": "AB12 CDE", "confidence": 96.5, "readAt": "2026-11-28T10:15:00Z", "imageUrl": "https://..." }
```

Only `plate` is required. `confidence` is 0 to 100. `readAt` must be within 10 minutes of server time.
`imageUrl` is shown to operators when a read needs checking.

Reply:

```json
{ "action": "open", "decision": "entry_open", "message": "Welcome...", "sessionId": "...", "feeCents": 0, "dueCents": 0, "readId": "..." }
```

`action` is `open` or `hold`. `message` is suitable for a gate display. Amounts are in minor units (pence, cents, kobo).

## 3. Listen for later openings

When a held guest pays, or an operator opens a barrier by hand, the server pushes a command:

```http
GET /api/device/commands
Authorization: Bearer pgcam_xxxxxxxx
```

This is a Server-Sent Events stream. Each opening arrives as:

```
event: barrier
data: {"gateId":"...","action":"open","reason":"paid","at":"..."}
```

Reconnect if the connection drops. Any camera key on a gate receives that gate's commands.

`POST /api/device/heartbeat` marks the camera as online without a read. Send it every minute or so
so the dashboard can show cameras that have gone quiet.

## Which hardware

**Cameras that push reads over HTTP.** Many ANPR cameras (for example from Hikvision, Dahua, Axis with a plate app,
or Genetec AutoVu) can call a URL on each read, but their payload formats differ. Point the camera at a small
gate controller that translates the camera's format into the request above.

**Ordinary IP cameras.** Run plate-recognition software on a PC or a small edge box at the gate
(for example OpenALPR, Plate Recognizer Stream, or an open-source YOLO-based reader), and have it call the API.

**Barrier.** Most barriers open on a dry relay contact. A Raspberry Pi with a relay board, a networked relay
(for example a Shelly relay), or the barrier controller's own network input works. The gate controller closes
the relay for about a second when told to open.

## Example gate controller (Node.js)

```js
// Forwards camera reads to PlateGate and pulses the barrier relay.
const SERVER = 'https://parking.example.com';
const KEY = process.env.CAMERA_KEY;

async function onPlate(plate, confidence) {
  const res = await fetch(`${SERVER}/api/device/reads`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ plate, confidence }),
  });
  const r = await res.json();
  showOnDisplay(r.message);
  if (r.action === 'open') pulseRelay();
}
// Also run the listener from simulator/simulate.mjs (the `listen` command) and call pulseRelay() on each "barrier" event.
```

If the server cannot be reached, the gate controller should fall back to a local rule (for example: open for
plates in a cached staff list, hold otherwise) and send the reads once the connection is back.
