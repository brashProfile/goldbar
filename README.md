<p align="center">
  <img src="assets/icon.svg" width="140" alt="goldbar icon: a smiling gold bar">
</p>

<h1 align="center">goldbar</h1>

<p align="center">Your Claude usage limits, as a little bar of gold above the prompt.</p>

<p align="center">
  <img src="assets/band-dark.svg" alt="goldbar in dark mode, four rounded islands: 2 background tasks running, 5-hour 34%, Weekly 62% with 2d 9h until reset, Fable 41%">
</p>

goldbar is a [Claude Code](https://claude.com/claude-code) mod. It sits in the band directly above the prompt and shows how much of each usage limit you have spent:

- **Background tasks**: the round island at the far left is itself a ring, with the count of running background shells, subagents and monitors in its middle. While any are running, the rim breathes and a bright gold comet runs around it; at 0 it sits still and faint.
- **5-hour**: the rolling session window.
- **Weekly**: the all-models weekly limit, with `↻` and the time until it resets.
- **Fable**: one model's own weekly limit (Fable by default; any model `/usage` lists).

A bar shows only when your plan has that limit. On a plan with only the 5-hour limit, the weekly and model islands are left out and the 5-hour bar takes the weekly bar's place: it carries the `↻` countdown to its own reset and is the last to shrink as the band narrows.

Each group sits in its own slim rounded island, with the page showing between them and the contents centered. The pills fill left to right through deepening shades of gold. While Claude is working on a turn, a swell runs along the pills from left to right, so you can see at a glance that it is busy.

<p align="center">
  <img src="assets/band-light.svg" alt="goldbar in light mode, with no background tasks running">
</p>

## Fits any width

The band reshapes itself as it narrows, and keeps the weekly bar (the 5-hour bar on a plan with no weekly limit) and the background-task spinner the longest:

<p align="center">
  <img src="assets/band-narrow.svg" alt="The band at five narrower widths: side pills squish into beads, roll up into rings, then step aside; the weekly bar loses its countdown, squishes, and finally rolls up into a ring">
</p>

Each change of shape lands with a little bounce, and each time the refresh clock ticks a soft band of gold light sweeps left to right across the whole band, over the bars without interrupting them.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install goldbar --marketplace brashProfile/goldbar
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session). The settings screen that follows can be skipped: every setting has a default.

From a shell:

```bash
claude plugin install goldbar --marketplace brashProfile/goldbar
```

In the Claude desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `brashProfile/goldbar`, then **Add plugin**.

## Settings

Every color, label and count is a setting. In a terminal session run `/plugin`, open goldbar and choose **Configure**, or set them in `~/.claude/settings.json` (a running session picks up changes on `/reload-plugins`):

```json
{
  "pluginConfigs": {
    "goldbar@goldbar": {
      "options": {
        "weeklyPills": 7,
        "goldStart": "#f2c200",
        "goldEnd": "#b07300",
        "modelName": "Opus"
      }
    }
  }
}
```

| Setting | Default | What it does |
|---|---|---|
| `showBackground` | `true` | The ring island with the count of running background tasks |
| `showSession` | `true` | The 5-hour bar |
| `showWeekly` | `true` | The weekly bar; a plan with no weekly limit leaves it out either way |
| `showModel` | `true` | The model bar |
| `sessionLabel` | `5-hour` | Label for the 5-hour bar |
| `weeklyLabel` | `Weekly` | Label for the weekly bar |
| `modelName` | `Fable` | Which model's weekly limit the third bar shows |
| `sessionPills` | `5` | Pills in the 5-hour bar (1–14) |
| `weeklyPills` | `5` | Pills in the weekly bar (1–14) |
| `modelPills` | `5` | Pills in the model bar (1–14) |
| `colorMode` | `auto` | `auto` follows the desktop app's Light or Dark appearance. `light` or `dark` keeps one look whatever the app shows; `light` also paints the islands light gray (`#f3f3f3`). A color you set yourself is used in every mode |
| `goldStart` | `#d9a400` | Color of the first pill |
| `goldEnd` | `#6e4700` | Color of the last pill; the pills between shade from one to the other |
| `labelColor` | `#805500` | Bar labels |
| `valueColor` | `#b88400` | Percentages, reset time and task count. Following the app they use `#a27500`, which reads the same on either panel |
| `dividerColor` | `#1b1b1b` | Lines between the bars. Following the app they are the app's own text color, dimmed |
| `trackColor` | `#8b949e` | Unfilled pills (drawn faint) |
| `showResetTime` | `true` | The `↻` countdown to the weekly reset, or to the 5-hour reset when there is no weekly bar |
| `pulse` | `true` | Pills swell left to right while Claude works |
| `pulseSeconds` | `1.6` | Seconds for one swell to cross a bar |
| `refreshSeconds` | `30` | How often the figures are refreshed from the usage endpoint, shared by all open sessions (at least 15); replaces `modelRefreshMinutes` from 0.6 and earlier |
| `islands` | `true` | Each group is its own rounded island with the page showing between them; off gives one flat bar with divider lines |
| `gapColor` | `#191919` | Color painted between the islands; set it to the app's page background. Following the app it turns `#ffffff` in Light |
| `islandColor` | empty | Color painted inside the islands (and behind the flat bar). Empty lets the app's own band show through, which already matches either appearance |
| `islandGap` | `8` | Pixels between islands |
| `bandHeight` | `40` | Height of the app's band in pixels, which the cover pieces are cut to |
| `islandHeight` | `20` | Height of the islands in pixels; the band above and below them is painted in the gap color. Set it to `bandHeight` for full-height islands |
| `bandPadding` | `8` | Pixels between the band's edge and its content, left and right |
| `columnPixels` | `8` | How wide one text column is taken to be when fitting the bars; raise it if they shrink too late |
| `bounce` | `true` | Pills and rings bounce when they change shape |
| `shimmer` | `true` | A band of gold light sweeps left to right across the whole band each time the refresh clock ticks (every `refreshSeconds`) |

The islands are made by painting the page's color over the band between the groups, so `gapColor` has to match the page. By default goldbar follows the app's appearance, white in Light and `#191919` in Dark. On a page of another color set `gapColor` yourself (`#faf9f5` in the pictures here), and `islandColor` if the islands should not be the app's own band color. If the islands' ends look clipped or leave a sliver of the band showing, adjust `bandHeight` and `bandPadding`, or set `islands` to `false` for one flat bar with divider lines.

## What you need

- A Claude subscription (Pro, Max, Team or Enterprise), with or without a weekly limit. Usage limits are only reported for subscription sign-ins; with an API key the band says none are reported.
- Claude Code with mod support (the `AbovePrompt` band). The islands, pills and rings are drawn in the desktop app; a terminal session shows the same figures as a text gauge.

## How it works

- The 5-hour and weekly figures come from the rate-limit readings Claude Code already receives with each response, so they update after every turn.
- Between turns, and before your first message, the figures come from the same usage endpoint the `/usage` screen reads, called with your own session's sign-in. It is not a message to Claude, so it takes no turn. Nothing is sent anywhere else.
- A timer checks every 30 seconds (`refreshSeconds`), in idle sessions too. It redraws the band, so the `↻` countdowns keep time, and calls the endpoint only for figures older than that. Open sessions share one call per period between them, as far as they can see each other's saved figures, and a refused call backs off from 2 up to 15 minutes, or as long as the server asks.
- If the call fails, the weekly and 5-hour bars show the last reading they saw, dimmed, with "(last seen … ago)", until your first message, unless that window has since reset. With nothing to show, the band says "Usage limits: no reading yet" until your first message, and "none reported for this sign-in" if a turn ends with still nothing.
- A reading with the 5-hour limit and no weekly one means the plan has no weekly limit: a weekly reading carried over from an earlier session is dropped. The model bar is dropped the same way when the usage endpoint reports no limit for that model.
- Background tasks are counted when the call that starts them returns, and cleared when their completion notice arrives, or at the end of the turn that saw it (a task with no notice drops off after 6 hours).
- The band fits itself to any width. As it narrows, an island's inner padding tightens first; then the 5-hour and model pills squish into round beads, roll up into small ring gauges, and step aside; the weekly bar keeps its full size and countdown the longest, then squishes and finally rolls up into a ring too. With no weekly bar, the 5-hour bar plays that part.
- Collapse the band with the `[-]` beside it, or ctrl+x ctrl+a.

## Development

```bash
claude plugin validate .
claude plugin test .
```

Run it from a working copy with `claude --plugin-dir /path/to/goldbar`.

## License

MIT
