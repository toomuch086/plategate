# Gate simulator

Pretends to be your cameras, so you can try everything before any hardware is fitted.

```bash
npm run seed:demo -w server   # creates "Main Gate" and a staff-only "Staff Gate", writes simulator/cameras.json
npm run simulate              # a car every ~4 seconds, stays up to 90 seconds
```

With the default 10 free minutes most simulated guests leave free. Set **Free minutes** to 0 on the Tariff
page to see cars held for payment.

Options:

```bash
RATE=1 STAY=30 npm run simulate                                  # busier
node simulator/simulate.mjs read "Main exit lane" AB12CDE 55     # one read, 55% confidence
node simulator/simulate.mjs listen "Main exit lane"              # show barrier commands for that gate
SERVER=https://parking.example.com npm run simulate              # against another server
```

`simulator/cameras.json` holds real camera keys. Keep it private; it is ignored by git.
