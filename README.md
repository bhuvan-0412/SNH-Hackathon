# Waypoint

Our SNH'26 entry for SNH-WD-01, "StateSync Web: Websites That Resume Themselves".

Waypoint is a relief-dispatch planner for bad networks. When you move to another
device it does not just copy old state back. It checks each piece against what is
true now, and shows a Resume Receipt saying what came back and what changed.

## Disclosure

- An earlier prototype for this problem was built on November 29-30, 2026, before
  we learned that coding could not start until December 1. None of its code was
  reused. This implementation was started from an empty folder on December 1, 2026.
- The code here is written with AI assistance (Claude Code).

## Run

Needs Node 24 or later.

    npm install
    npm run dev      # app on http://localhost:5180
    npm test

To show several devices in one browser, open `/?device=laptop` and `/?device=tablet`
in separate tabs. Each acts as its own device.

## Status

Working: capture, sync, resume receipt (exact, adapted, recomputed, needs you,
withheld, unfinished), conflicts, permissions, crash-safe unsaved work, opening with
no network, all five stages, dispatches that happen once, the stranded-device
warning, and carrying work to another device with no network.

Not built yet: real sign-in. Sign-in is a demo with no passwords:
anyone who can reach the server can act as either person.

Opening with no network needs the production build (`npm run build`, then
`npm start`), over HTTPS or on localhost.

## Carrying work with no network

Carry packs a device's unsynced work into a QR code or a file. It is compressed and
encrypted with AES-GCM, under a key stretched from a ten-character code (PBKDF2,
600,000 rounds). The QR is a link whose work comes after the `#`, so no server sees
it. Edits keep their ids, so whichever device reconnects first, each happens once.
The server remembers refusals, so a request refused from one device stays refused
from the other.

Limits: the receiving device must have opened Waypoint as the same person before.
The QR holds only what the unsynced work touches, and larger work needs the file.
The QR has been decoded from screenshots by a test, not yet by a physical camera.

## Tests

    npm test             # rules, server and sync
    npm run test:e2e     # real browser; uses installed Edge
