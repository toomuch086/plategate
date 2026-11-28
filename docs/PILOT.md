# Wi-Fi pilot with laptops, a tablet and phones

This runs a small but real PlateGate setup at home or in an office, with no special hardware.
Everything talks over one Wi-Fi network.

| Device | Role |
|---|---|
| **Laptop 1** | The server (PlateGate + database + HTTPS). Also an admin dashboard. |
| **Phone 1** | Entry camera at "Main Gate" |
| **Phone 2** | Exit camera at "Main Gate" |
| **Tablet** | The booth: dashboard where an operator sees cars and takes payments |
| **Laptop 2** | A second gate (webcam as the "Staff Gate" camera), or shows the test plates |

Phones and the tablet only need a web browser. Nothing is installed on them.

## 1. Start the server on laptop 1

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and [Git](https://git-scm.com/downloads).
2. Find laptop 1's Wi-Fi address:
   - Windows: run `ipconfig` and look for "IPv4 Address" under Wi-Fi, for example `192.168.1.20`.
   - Mac: run `ipconfig getifaddr en0`.

   In your router's settings, reserve this address for laptop 1 so it doesn't change. Otherwise, check it each time.
3. Get the code and set it up:

   ```bash
   git clone https://github.com/toomuch086/plategate.git
   cd plategate
   cp .env.example .env
   ```

   Edit `.env`: set `DB_PASSWORD`, `JWT_SECRET` (32+ random characters), `ADMIN_PASSWORD`, `TZ` (for example `Asia/Seoul`)
   and `LAN_IP` (the address from step 2).
4. Start it:

   ```bash
   docker compose -f docker-compose.yml -f docker-compose.lan.yml up -d --build
   ```

5. If Windows or macOS asks whether to allow incoming connections, allow them on **private networks**.
   Ports used: `8443` (the app over HTTPS) and `8081` (certificate download).

Check it works: on laptop 1 open `https://localhost:8443`. You will see a certificate warning (next step explains why).

## 2. Why HTTPS, and the certificate warning

Phone browsers only allow a web page to use the camera when the page is on `https://`. On a home network
there is no public certificate, so Caddy (the HTTPS part) makes its own. Browsers don't know it yet, so they warn.

You can pick one of two ways:

- **Quick:** on each device, open `https://<LAN_IP>:8443` and choose *Advanced → Proceed* (Chrome)
  or *Show details → visit this website* (Safari). If the camera is still refused after that, use the clean way below.
- **Clean (no warnings):** install the PlateGate certificate on each device. Open `http://<LAN_IP>:8081/plategate-ca.crt`:
  - Android: open the downloaded file, or go to *Settings → Security → Encryption & credentials → Install a certificate → CA certificate*.
  - iPhone/iPad: allow the profile download, install it in *Settings → Profile Downloaded*, then turn it on in
    *Settings → General → About → Certificate Trust Settings*.
  - Windows: double-click the file → *Install Certificate* → *Local Machine* → *Trusted Root Certification Authorities*.
  - Mac: double-click to add it to Keychain, then set it to *Always Trust*.

  Remove it from your devices when the pilot is over.

## 3. Set up gates and phone cameras

On laptop 1 or the tablet, open `https://<LAN_IP>:8443` and sign in as admin.

1. **Tariff:** for quick testing, set *Free minutes on arrival* to `0` and *Charge by* to *The minute*, so fees appear straight away.
   Set *Ask an operator below this confidence* to about `50`. Phone plate reading is less certain than a real ANPR camera.
2. **Staff plates:** add `KX70 RTA` (and any others you like) as staff.
3. **Gates & cameras:** add a gate called `Main Gate`. Add a camera `Phone 1` with lane *Entry*.
   A QR code appears. Check the address under it is `https://<LAN_IP>:8443`, then scan the QR code with phone 1.
   On the phone, accept the certificate if asked, press **Start camera** and allow camera access.
4. Add a camera `Phone 2` with lane *Exit* and scan its QR code with phone 2.
5. Optional: add a gate `Staff Gate`, tick *Staff only*, add an entry camera and open its link on laptop 2 to use the webcam.
6. On the tablet, sign in and leave the **Live** page open. Add an operator account under **Users** if you like.

Lost a key? On **Gates & cameras** press **New key** for that camera to get a fresh QR code.

## 4. Run the test

Open `https://<LAN_IP>:8443/test-plates.html` on laptop 2 (or print it) and show plates to the phones.
Hold the phone 30 to 60 cm away so the plate fills the yellow box. If a plate won't read, type it on the phone.

| Try this | You should see |
|---|---|
| Show `KX70 RTA` to phone 1 | Phone 1: **Barrier open**. Tablet: car appears as Staff, £0.00 |
| Show `AB12 CDE` to phone 1 | Phone 1: **Barrier open**. Tablet: Guest with a running timer and fee |
| Wait a couple of minutes, show `AB12 CDE` to phone 2 | Phone 2: **Please pay**. Tablet: red "Waiting at Main Gate" card |
| On the tablet press **Card paid, open barrier** | Phone 2 switches to **Barrier open**: payment received |
| Show `KX70 RTA` to phone 2 | **Barrier open**, no charge |
| Show a plate to phone 2 that never came in | **Please wait**. Tablet: "No entry on record". Press **Check fee and release** |
| Cover half the plate | Low confidence goes to the tablet to check, or no plate is found |
| Show a guest plate at the Staff Gate | **Please wait**: staff-only gate refuses guests |
| On the tablet, **Open barrier by hand** on Main Gate | Both phones show **Barrier open** with your reason |
| Turn Wi-Fi off on a phone | It shows **Offline**, then reconnects by itself when Wi-Fi is back |

Afterwards, look at **Sessions** (download CSV) and **Audit log**.

## Good to know

- Keep the phones plugged in. The gate page asks the phone to keep its screen on.
- Plate reading runs on the phone itself, with no internet needed. It is fine for a pilot. For a real car park,
  use proper ANPR cameras (see [CAMERAS.md](CAMERAS.md)), because they work at night, at angles and with moving cars.
- To stop: `docker compose -f docker-compose.yml -f docker-compose.lan.yml down`. Your data stays until you add `-v`.
- No car park sign-off is needed for this pilot. Before putting it in front of real customers, think about
  privacy rules for storing plate numbers in your country (for example GDPR in the UK and EU, or PIPA in Korea).

## Troubleshooting

| Problem | Fix |
|---|---|
| Phone can't open the page | Same Wi-Fi as laptop 1? Right `LAN_IP`? Firewall allowed? Some guest Wi-Fi networks block devices from seeing each other. |
| "This browser can't use the camera here" | You're on `http://`. Use the `https://...:8443` address. |
| Camera refused | Allow camera for the site in the browser's site settings, then reload. |
| QR code points to `localhost` | Change the address under the QR code to `https://<LAN_IP>:8443`. |
| Plates read wrongly | More light, hold steadier, fill the box. Or type the plate. Operators can void wrong entries on the Live page. |
| Dashboard says "Reconnecting…" | Laptop 1 asleep? Change its power settings so it doesn't sleep while plugged in. |
