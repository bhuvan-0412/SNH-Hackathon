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
withheld), conflicts, permissions, crash-safe unsaved work, and the stranded-device
warning.

Not built yet: loading the page while offline, the Route, Review and Dispatch
stages, unfinished dispatches, and the carry code.
