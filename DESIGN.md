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

## The shimmer

Each tick of the refresh clock sends one band of light left to right across the whole band, and the `shimmer` setting turns it off. It is a layer of its own over the band, built like the trim layer (600-pixel tiles in a box far wider than the band, each tile's sweep offset by its place so they join into one), and the bars are never redrawn for it: a light drawn inside each bar restarted the bars' swell on every tick. The layer is the first piece over the band, so the cover pieces drawn after it hide the light outside the islands.

No group around the moving light carries an `opacity`; the light's strength is in its gradient stops. Chrome paints a moving group inside a group with an opacity only where it sat when the image was first drawn, so a tile the light started outside of never showed it: the light died at the band's middle, where the second tile ends, and was gone altogether once its start was moved out of that tile. Seen in the desktop app and reproduced with the same markup in the app's browser pane (Chrome 156) on 2026-12-05. At rest the light sits far outside every tile and the sweep ends with `fill="remove"`, so it never parks in view.

The light moves at a steady pace and takes 1.5 seconds to cross the band's estimated width. That width is the band's columns times `columnPixels`, an estimate, since the app reports no pixel sizes: the sweep therefore starts and ends 12% of the estimate plus 40 pixels past each end, and its duration grows with the path, so a short estimate still gets the whole band lit at the same speed. The run of tiles is four, or as many as the path needs on a wider band.

In the desktop app an SVG is taken to restart its animations only when its source changes, so the light's ids carry the tick count: without it, two ticks would draw the same source and the light would play once and never again. The layer is drawn until the sweep is over, and its `begin` is the time since the tick, negated, so a redraw in that time picks the sweep up where it was. The terminal gauge runs its own sweep along the bar when the tick count it is handed changes. Last changed 2026-12-05 (0.8.0).

## Clearing finished background tasks

A finished task is cleared when its task-notification reaches goldbar's `session.append` hook, and again at the end of each main-loop turn by scanning the newest 50 messages for notices. The second path exists because a plugin ahead of goldbar in the chain (the built-in `cc-plugin-sec-default`) can send an append on past it, and goldbar is not moved ahead of a security plugin. `$.session.messages` in this build refuses the documented `last` and `after` ranges, so the turn-end check reads the whole transcript and keeps the tail; clearing is by task id, so seeing a notice twice is harmless. Last changed 2026-12-05 (0.8.0).

## Color mode

`colorMode` is `auto` by default: the bar follows the desktop app's Light or Dark appearance. `light` and `dark` fix one look. Measured on 2026-12-09: the desktop page is `#ffffff` in Light and `#191919` in Dark, the band panel `#f3f3f3` and `#252525`.

How `auto` knows the appearance is the constraint behind the design. A plugin has no call that reports it. The `/config` `theme` row (`$.config.list()`) is the terminal's theme, not the app's: it read `dark` with the app in Light. What does follow the app is `prefers-color-scheme` inside an Svg: with the app in Light and macOS in Dark, a test drawing took its light rule, and its dark rule again once the app was Dark (checked 2026-12-09). So every drawn piece that changes carries its dark color in its `fill` and a `<style>` media rule for light: the cover pieces' gap color and the ring's count. A surface that drops the style keeps the dark look.

Text cannot follow the same way: Text and Box colors are props, and the desktop dropped a CSS `light-dark()` color, drawing the app's plain text color instead (2026-12-09). So in `auto` the percentages, reset time and task count use one gold, `#a27500`, picked to read the same on both panels (about 3.7:1 on each, under the 4.5:1 of the dark-only `#b88400` on dark), and the flat band's dividers use the app's own text color dimmed, which follows the appearance by itself. The islands are not painted in `auto`: the app's own panel shows through and already switches.

`light` paints the islands `#f3f3f3` as well as the gaps white, so a fixed light bar looks right in a dark app too. The fill comes from the row's own background (under its text in any layout) and from the cover pieces for the parts the row cannot be relied on to reach: the round tips, the ring's disc, and the island above and below its middle 16 pixels, since the row's real height is unknown to the plugin. A separate absolutely positioned fill layer was rejected because whether the app stacks it under or over the row's text is not documented. `islandColor` sets that fill in any mode.

A color the person set is used as is in every mode. A setting still holding its dark default is taken as not set, since the app may hand the plugin the manifest's defaults, so a color equal to the dark default is the one case that switches. Last changed 2026-12-09 (0.8.0).
