# Design decisions

## The lead bar

One bar is the lead: it carries the `↻` countdown and is the last to shrink as the band narrows, and the terminal gauge is drawn from it. The lead is the weekly bar when there is a weekly reading, else the 5-hour bar, else the model bar. This gives plans with only the 5-hour limit the full band; a plan with a weekly limit has the weekly bar as its lead. Last changed 2026-12-03 (0.6.0).

## Reading "no weekly limit" from a missing window

This rests on the assumption that Claude Code's rate-limit snapshot names only the windows the plan has. A snapshot with `five_hour` and no `seven_day` is taken to mean the plan has no weekly limit, and a weekly reading carried over from an earlier session is dropped along with its stored copy. A weekly reading taken in the current session is kept even if a later snapshot lacks `seven_day`, since there is no proof every snapshot from a weekly plan carries it, and dropping a fresh reading would make the lead flip back and forth. A stored reading with no reset time expires after a week. Last changed 2026-12-03 (0.6.0).

## Dropping the model bar

When the usage endpoint answers but names no limit for the configured model, the model reading and its stored copy are cleared, so a plan without per-model limits shows no frozen model bar. A failed or offline fetch keeps the last reading. A stored model reading past its reset is not carried into a new session. Last changed 2026-12-03 (0.6.0).

## Readings at session start

Each 5-hour and weekly reading is saved, and a new session shows the saved one, dimmed and marked "last seen", while its window has not reset (with no reset time: 5 hours, or a week). The session start also reads both windows from the usage endpoint, even with the model bar off, so the band shows current numbers before the first message; this request is not a message to Claude, so it takes no turn. The endpoint is read for this only while a reading is missing or old, never replaces a reading from the response headers, and stops asking for the weekly window once a fresh 5-hour reading has arrived without one, so a plan with no weekly limit is not polled for it. The endpoint's shape (`five_hour` and `seven_day`, each `{ utilization, resets_at }`) is taken from Claude Code's own usage schema; any other shape changes nothing, and nothing about the plan is inferred from it. An expired window is never shown as 0%, since usage from other apps counts toward the same limit. Last changed 2026-12-03 (0.6.1).
