# Waypoint

Our SNH'26 entry for problem SNH-WD-01, "StateSync Web: Websites That Resume Themselves".

Waypoint is a flood-relief planner for people working on bad networks: decide what each
shelter gets, load the trucks, send them. Leave at any moment, on any device, with or
without a connection, and pick up exactly where you were.

It does more than restore saved data. When you come back it rebuilds your whole place:
the workflow stage, the selected shelter, unsaved typing, a half-done calculation, ticked
checklists and half-finished dispatches. Then it checks every piece against what is true
now, and shows a **Resume Receipt**.

![Resume Receipt on a tablet](docs/screens/3-tablet-receipt.png)

| Verdict | Meaning | Example |
|---|---|---|
| **Exact** | Back as it was, and still true | Same stage; the unsaved driver note is back |
| **Adapted** | Back, but fitted to this device | The laptop's side panel is now a sheet on the tablet |
| **Recomputed** | Its inputs changed, so it was redone | The what-if was 46 left; with new stock it is 34 short |
| **Needs you** | Someone changed it too | Ravi saved 80 while your 120 was unsaved |
| **Withheld** | Kept, but you may no longer act on it | Your editing permission was removed |
| **Unfinished** | A multi-step action stopped part-way | 1 of 2 trucks sent; continue with Truck 2 |

**Try it: https://waypoint-z2oj.onrender.com** (sign in as Asha or Ravi). It runs on
Render's free plan, so after 15 idle minutes the first visit takes about a minute to
wake it, and the shared demo plan resets whenever the server restarts.

A [demo script](DEMO.md) walks through all of this in about four minutes.

## Disclosure

- An earlier prototype for this problem was built on November 29–30, 2026, before we
  learned that coding could not start until December 1. None of its code was reused.
  This implementation was started from an empty folder on December 1, 2026, and its
  commit history shows the real times. The organizers were told and agreed to the
  fresh start.
- The code was written with AI assistance (Claude Code).

## How it meets the brief

| Required | How Waypoint does it |
|---|---|
| State capture | Every change, including each keystroke and where you are, is a small operation written to IndexedDB before anything is sent. A crash loses nothing typed. |
| State synchronization | Operations go to the server over a WebSocket. The server puts them in one order and sends them on. Each device rebuilds its state by replaying that order. |
| Conflict resolution | Each operation records which value its author was looking at. Changing the value you saw replaces it; two people changing the same old value keeps both until someone chooses. Nothing is silently lost. |
| Cross-device recovery | Your place is anchored to things (stage, shelter, field), not pixels, so it fits any screen. The receipt checks it against the present. |
| Offline/online transition | A service worker keeps the app loadable with no network. Work queues on the device and syncs when the connection returns. If a device vanished without syncing, others are warned. With no network at all, **Carry** moves work by QR code or file. |
| Unfinished workflows | Five stages: Needs, Allocate, Route, Review, Dispatch. Ticks, half-sent dispatches and unsaved text all resume. |
| Permissions | Rechecked by the server on every change, so a revoked user's queued saves are refused and kept as unsaved text. |

## How it works

```mermaid
flowchart LR
  subgraph Device["Each device"]
    UI["React screens"] -->|"each change"| Outbox[("IndexedDB: confirmed state + outbox")]
    Outbox --> View["View = confirmed + own pending"]
    View --> Receipt["Resume Receipt"]
  end
  Outbox <-->|"WebSocket: push, ack, refuse"| Server["Node server"]
  Server --> Log[("SQLite: one ordered log")]
  Device -.->|"Carry: encrypted QR or file"| Other["Another device of yours"]
```

- **One ordered log** ([src/server/store.ts](src/server/store.ts)). Every device folds
  the same operations in the same order, so all devices agree. Drafts and places are
  private: the server never sends them to anyone else.
- **Merge rule** ([src/shared/ops.ts](src/shared/ops.ts)). A single function, used by
  server and clients alike.
- **Receipt** ([src/shared/resume.ts](src/shared/resume.ts)). A pure function from
  state to verdicts, so it is easy to test.
- **Trucks leave once** ([src/shared/dispatch.ts](src/shared/dispatch.ts)). The server
  rechecks a dispatch when it arrives. It is refused if the truck already left, the load
  changed since it was reviewed, part of it is in conflict, or stock is short. Edits to
  a load that has left are refused. Refusals are remembered, so a request carried to
  two devices cannot succeed later from the second.
- **Device replica** ([src/client/replica.ts](src/client/replica.ts)). It writes state,
  cursor and outbox in one record, so a crash cannot leave them disagreeing. It marks
  operations "may have been sent" before sending, then resends them unchanged; the
  server drops repeats by id.

### Carrying work with no network

**Carry** packs the device's unsynced work. It is compressed, then encrypted with
AES-GCM under a key stretched from a ten-character code (PBKDF2-SHA-256, 600,000
rounds). The QR code is a link with the work after the `#`, which browsers do not send
to servers, so the other device's camera can open it straight into the offline app.
Larger work goes as a file. Operations keep their ids, so whichever device reconnects
first, each happens once.

## Run it

Needs Node 24 or later.

    npm install
    npm run build
    npm start            # http://localhost:8787

For development, with live reload: `npm run dev` (http://localhost:5180). Opening with
no network needs the production build, served on localhost or over HTTPS.

To act as several devices on one computer, add `?device=laptop`, `?device=tablet` and
so on to the address. Each name keeps its own storage. Sign in as Asha (lead) or Ravi
(planner).

## Tests

    npm test             # 79 tests: merge rules, receipt, dispatch, server, sync, carry
    npm run test:e2e     # 11 tests in a real browser (installed Edge)
    npm run demo:shots   # the demo script, step by step; saves docs/screens
    LIVE_URL=https://waypoint-z2oj.onrender.com npx playwright test --config playwright.live.config.ts
                         # checks a deployed copy, then puts its demo plan back

The browser tests use a separate browser profile for each device and switch the network
off for real. They cover opening with no network, resuming on another device,
half-finished and queued dispatches, conflicting saves, a server outage, two tabs, and
carrying work by file and by QR. The QR is decoded from a screenshot, as a camera would
read it. To check the tests can fail, we disabled each important guard in turn; every
time, a test caught it.

## Limits

- **Sign-in is a demo.** There are no passwords. Anyone who can reach the server can act
  as Asha or Ravi. Real use needs proper accounts.
- **Not yet tried** on physical tablets and phones, in Safari, or with a real camera
  scanning the QR.
- **Carry needs a prior visit.** The receiving device must have opened Waypoint as the
  same person before, and the QR only works once Waypoint is on a real HTTPS address.
- **One plan, one server.** The data is a single demo workspace in SQLite.

## Scaling it up

- Split the log by workspace. Devices only ever ask for one workspace's operations after
  a cursor, which shards cleanly.
- Move from SQLite to Postgres, and add periodic snapshots so new devices do not replay
  the whole history.
- The server keeps each workspace's current plan in memory to judge dispatches, so one
  process must own each workspace's writes. Many workspaces spread across many
  processes; connections for one workspace go to its owner.
- The merge rule and the receipt are pure functions over operations, so they do not
  change as the system grows.
