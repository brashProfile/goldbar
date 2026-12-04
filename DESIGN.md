# Design decisions

## The lead bar

One bar is the lead: it carries the `↻` countdown and is the last to shrink as the band narrows, and the terminal gauge is drawn from it. The lead is the weekly bar when there is a weekly reading, else the 5-hour bar, else the model bar. This gives plans with only the 5-hour limit the full band; a plan with a weekly limit has the weekly bar as its lead. Last changed 2026-12-03 (0.6.0).

## Reading "no weekly limit" from a missing window

This rests on the assumption that Claude Code's rate-limit snapshot names only the windows the plan has. A snapshot with `five_hour` and no `seven_day` is taken to mean the plan has no weekly limit, and a weekly reading carried over from an earlier session is dropped along with its stored copy. A weekly reading taken in the current session is kept even if a later snapshot lacks `seven_day`, since there is no proof every snapshot from a weekly plan carries it, and dropping a fresh reading would make the lead flip back and forth. A stored reading with no reset time expires after a week. Last changed 2026-12-03 (0.6.0).

## Dropping the model bar

When the usage endpoint answers but names no limit for the configured model, the model reading and its stored copy are cleared, so a plan without per-model limits shows no frozen model bar. A failed or offline fetch keeps the last reading. A stored model reading past its reset is not carried into a new session. Last changed 2026-12-03 (0.6.0).

## Keeping the figures current

Each 5-hour and weekly reading is saved, and a new session shows the saved one, dimmed and marked "last seen", while its window has not reset (with no reset time: 5 hours, or a week). An expired window is never shown as 0%, since usage from other apps counts toward the same limit.

Between turns the figures come from the usage endpoint, which is not a message to Claude and takes no turn. A `$.clock.every` timer runs every `refreshSeconds` (default 30, at least 15): each tick redraws the band, so countdowns keep time, and calls the endpoint only when a shown figure is missing, carried over, or older than one period. 30 seconds keeps an idle band within half a minute of the truth; the endpoint's rate limit is not published, so the backoff matters more than the period: a refused or failed call waits 2 minutes, doubling to 15, or the server's `Retry-After` if longer, and success resets it. A reading less than one period old is never replaced from the endpoint, so a figure from a turn is not swapped for the endpoint's while someone works. The weekly window is not asked for once a fresh 5-hour reading has arrived without one, so a plan with no weekly limit is not polled for it.

Open sessions share the work through the plugin's store: the next allowed call time is kept there, and a session adopts a figure another session saved less than two periods ago instead of calling. The store is one JSON file, but whether a running session re-reads it from disk is not documented, and the tests run in one process, so sharing is best-effort; each session also keeps its own throttle, so nothing depends on it.

The endpoint's shape (`five_hour` and `seven_day`, each `{ utilization, resets_at }`) is taken from Claude Code's own usage schema; any other shape changes nothing, and nothing about the plan is inferred from it. Last changed 2026-12-03 (0.7.0).
