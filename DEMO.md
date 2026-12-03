# Demo script

A recording of about four minutes. Every step below is also run by `e2e/demo.spec.ts`
(`npm run demo:shots`), so the buttons and messages named here exist. The screenshots
in `docs/screens` come from that run.

## Fastest version: the guided tour

Open `/tour` (locally http://localhost:8787/tour, or the live site). Press each step's
button in turn. It runs the story below, plus a handover to Ravi and a change of his
permissions, on two real devices in a private sandbox. Read out each step's **Look** line
as it appears. This takes about three minutes and needs no setup.

## Before recording

1. Stop the server if it is running. Delete the `data` folder for a clean plan.
2. `npm run build`, then `npm start`. The app is on http://localhost:8787.
3. Use three windows, each acting as its own device:

   | Device | Window | Address | Person |
   |---|---|---|---|
   | Laptop | Edge, full size | `http://localhost:8787/?device=laptop` | Asha |
   | Tablet | Chrome, about 820 × 1180 | `http://localhost:8787/?device=tablet` | Asha |
   | Phone | Chrome device toolbar, iPhone size | `http://localhost:8787/?device=phone` | Ravi |

4. Sign in on all three (Asha, Asha, Ravi). Wait for "Synced", then close the tablet
   tab. The tablet now has an offline copy of the app and Asha's sign-in.
5. In Edge, open DevTools (F12) and leave the Network tab ready. Its **Offline**
   setting is how the laptop loses its connection. It uses the same browser switch as
   the automated tests.

If a step goes wrong, stop the server, delete `data`, clear site data in each window
and start again from step 2.

## Scenes

### 1. The problem (0:00–0:20)

Show the laptop.

> "Relief coordinators plan supplies on whatever device still has battery, often with
> no signal. Most apps lose your place when you switch. Waypoint rebuilds it, and
> checks every piece against what is true now."

### 2. Asha plans on her laptop (0:20–0:45)

Laptop: **2. Allocate**, then **Market Yard**.
- Move the What-if slider to 70%.
- Note for the driver: `North gate only. Main road is flooded.`
- Water: type `120`. Do not save.

> "Nothing here is saved yet. A note, an unsaved number, a calculation and where I
> am in the workflow."

![Laptop planning](docs/screens/1-laptop-planning.png)

### 3. The laptop loses its connection (0:45–1:00)

Laptop: DevTools, Network, **Offline**. The header changes to "Offline".
- Food packs: type `150`. The header shows "Offline, 2 kept here".

> "The laptop is offline. Work carries on and is kept on the device."

Leave the laptop as it is. Do not close it.

### 4. Meanwhile Ravi changes things (1:00–1:20)

Phone (Ravi): **2. Allocate**, **Market Yard**. Water `80`, **Save**. **Close**.
Below What if, **Correct the stock count** to `320`, **Update**.

> "Ravi, on his phone, saves a different water figure and corrects the stock."

### 5. Asha picks up the tablet (1:20–2:05)

Tablet: open the address again. The Resume Receipt appears.

![Resume Receipt on the tablet](docs/screens/3-tablet-receipt.png)

Read it out, line by line:
- **Exact**: same stage.
- **Adapted**: the side panel is now a sheet, at the same shelter.
- **Recomputed**: the what-if was 46 left; with the new stock it is 34 short.
- **Needs you**: Ravi saved 80 while Asha's 120 was unsaved.
- **Exact**: the unsaved driver note is back.
- The warning: the laptop did not close normally and may hold newer edits.

> "It doesn't just restore. It tells me what still holds, what it adapted, what it
> recalculated, and what needs me."

**Carry on**. The cursor is back in the water field. Press **Save mine: 120**.

![Choosing between two values](docs/screens/4-tablet-choice.png)

### 6. Carrying work with no network (2:05–2:45)

> "The food figure is still only on the offline laptop. No network needed."

Laptop: **Menu**, **Carry**, **Make a carry code**. Show the code and QR, then **Save file**.

![Carry code on the laptop](docs/screens/5-laptop-carry.png)

Tablet: **Menu**, **Carry**, **Bring work here instead**. Choose the file, type the code,
**Bring it here**. The receipt shows "Unsaved "150" is back". **Carry on**, then
**Save** under Food packs.

> "Encrypted with the code. Every edit keeps its id, so when the laptop reconnects
> nothing happens twice."

Say clearly that the QR works once Waypoint is deployed: on localhost, another device
cannot open the link.

### 7. Trucks, and a dispatch left half done (2:45–3:30)

Tablet:
- **2. Allocate**, **Canal Road School**, water `60`, **Save**.
- **3. Route**: Market Yard to Truck 1, Canal Road School to Truck 2.
- **4. Review**: it lists the driver note that is not saved. **Open**, then **Save**
  the note. Review now says "Nothing is in the way".
- **5. Dispatch**: tick both checks for Truck 1, **Send Truck 1**. Tick only
  "Loaded and counted" for Truck 2. Close the tablet tab.

Phone: **Menu**, **Sign out**, then sign in as Asha. The receipt says "1 of 2 trucks sent. Continue with
Truck 2." and that the Truck 2 tick still holds.

![Unfinished dispatch on a phone](docs/screens/8-phone-unfinished.png)

> "A truck leaves exactly once. Even a dispatch queued offline is checked by the
> server against the load at the moment it arrives."

### 8. Close (3:30–4:00)

Show the README's diagram and the test run (`npm test`, `npm run test:e2e`).

> "79 automated tests and 11 real-browser tests, covering offline, conflicts,
> crashes and carrying work between devices."

## Optional scenes, if there is time

- **Late edit**: Ravi opens Market Yard. "This load has left, so its amounts are
  fixed." (`docs/screens/9-phone-locked.png`)
- **Permissions**: on Asha's laptop, **Stop editing** for Ravi. Anything Ravi has
  typed shows as **Withheld**: kept, but not saved.
- **Queued dispatch refused**: send a truck while offline, change its load on another
  device, reconnect. The dispatch is refused with the reason.
- **Two tabs**: open Waypoint twice on one device. The second offers **Use Waypoint
  here** and takes over without losing work.
