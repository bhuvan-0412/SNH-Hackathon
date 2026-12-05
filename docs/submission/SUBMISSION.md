# SNH'26 submission answers

Ready to paste into the form. Problem SNH-WD-01, "StateSync Web: Websites That Resume Themselves".

## Problem Statement

People now start work on one device and finish it on another, often on a weak or broken
connection. Most websites only save data that was submitted. Everything else is lost when
a tab closes, a battery dies or the network drops: where you were in a multi-step task,
half-typed numbers, unfinished calculations, ticked checklists. Worse, when you come back,
the site does not tell you what changed while you were away. Someone else may have edited
the same figure, stock may have changed, or your permission may have been removed, and a
naive "restore" silently brings back work that is no longer true.

This hurts most in field work such as flood relief, where coordinators move between a
laptop, a tablet and a phone, in borrowed halls and outdoors, on bad networks, in shifts.

## Proposed Solution

Waypoint is a flood-relief planner that resumes itself. Coordinators decide what each
shelter gets, load trucks and send them, in five stages: Needs, Allocate, Route, Review,
Dispatch.

Every change, down to each keystroke and the user's place on screen, is a small operation
saved on the device first (IndexedDB), then synced over a WebSocket to a server that puts
all operations in one order. Every device rebuilds the same state from that order, so work
survives closed tabs, crashes, dead batteries and offline spells.

When you come back, on any device, Waypoint rebuilds your whole place (stage, shelter,
unsaved typing, a half-done what-if, ticked checks, a half-sent dispatch) and checks every
piece against what is true now. It shows a Resume Receipt that labels each piece with one
of six verdicts:
- Exact: back as it was, still true.
- Adapted: fitted to this device (a laptop side panel becomes a phone sheet).
- Recomputed: its inputs changed, so it was redone with new numbers.
- Needs you: someone else changed it too, and you choose.
- Withheld: kept, but you are no longer allowed to act on it.
- Unfinished: a multi-step action stopped part-way, with the next step offered.

Other parts of the brief:
- Conflicts: each operation records the value its author saw. Nothing is silently
  overwritten; true clashes are kept until a person chooses.
- Offline: a service worker keeps the app loadable with no network. With no network at
  all, "Carry" moves unsynced work to another device by an encrypted QR code or file.
- Permissions are rechecked by the server on every change, so a revoked user's queued
  saves are refused but kept as text.
- Trucks leave once: the server refuses a dispatch if the load changed since review or
  the truck already left.
- Handover: at the end of a shift, a coordinator hands their place and unsaved work to a
  teammate, who sees a receipt checked against their own permissions.

Judges can try it alone in three minutes at https://waypoint-z2oj.onrender.com/tour : a
guided tour with two real devices side by side in a private sandbox. It cuts a network,
creates a clash, kills a laptop, hands work to a teammate and revokes his editing, and
shows each piece coming back.

It is tested by 83 unit tests and 13 browser tests that switch the network off for real
and use a separate browser profile per device.

The code was written with AI assistance (Claude Code). An earlier prototype from
November 29-30 existed; none of its code was reused, and this version was started from an
empty folder on December 1.

## Technologies Used

TypeScript, React 19, Vite, Node.js 24, WebSocket (ws), SQLite (node:sqlite), IndexedDB
(idb), Service Worker, Web Crypto (AES-GCM, PBKDF2), QR codes (qrcode-generator), Vitest,
Playwright, Render.

## Links

- GitHub: https://github.com/bhuvan-0412/SNH-Hackathon
- Live: https://waypoint-z2oj.onrender.com (guided tour: /tour)
- PPT (Drive link): add after uploading `Waypoint.pdf`
- Demo video: upload `docs/submission/waypoint-demo.mp4` (2:33, with AI voiceover) to YouTube as Unlisted, then paste the link

## Keeping the live site awake while judges look

Render's free plan sleeps after 15 idle minutes, and the first visit then takes about a
minute. A free scheduled ping keeps it awake:

1. Go to https://cron-job.org and create a free account.
2. Create a cronjob. URL: `https://waypoint-z2oj.onrender.com/`. Schedule: every
   10 minutes.
3. Save it, and turn it off after judging ends.

Free plan instances get 750 hours a month, which covers one service running all month.
