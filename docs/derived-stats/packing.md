# Packing

In the Player Data drawer, select the current match and open **Derived stats**.
To show a Packing column in **Overview**, open **Edit columns** and select it
under **Derived stats**. In Match Stats, Packing appears in **Derived stats**
and **All**. In the expanded panel, use **Edit** to arrange these rows
alongside the other stats.

| Metric | What it measures |
| --- | --- |
| Packing | Opponents bypassed by completed passes, completed crosses, and controlled carries. |
| Passing Packing | Opponents bypassed by completed passes and crosses, excluding throw-ins. |
| Carrying Packing | Opponents bypassed by advances under continuous control. |
| Packing Actions | Passes, crosses, and carries that bypass at least one opponent. Each action counts once. |
| Defenders Bypassed | Bypassed opponents among the five outfield players closest to their own goal when the action starts. |
| Receiving Packing | Opponents bypassed by completed passes and crosses received by the player. |

Packing equals Passing Packing plus Carrying Packing. Defenders Bypassed is a
subset of the total. If a pass bypasses three opponents, the passer gains three
Passing Packing, the receiver gains three Receiving Packing, and the team gains
three Packing and one Packing Action.

## How FMMatchLens calculates Packing

At the start and end of each action, FMMatchLens compares the ball's and each
opposing outfielder's straight-line distances to the centre of the goal being
attacked. The comparison uses pitch coordinates in metres and the attacking
direction for the playing period. An opponent is bypassed if they start closer
to the goal than the ball and finish as far from it as the ball or farther.
Players are matched by ID across the two frames. The opposing goalkeeper and
players off the pitch are excluded. If an opponent recovers their position,
a later action can bypass them again.

- **Passes and crosses.** FMMatchLens uses successful Momentum events, types 7
  and 12, with different reliable passer and receiver IDs. The ball positions
  come from the event's trajectory endpoints. Opponent positions come from
  tracking frames at the event's start and completion ticks. Throw-ins are
  excluded.
- **Carries.** Only stage-1 ticks with an observed possession team can
  contribute. The current holder must belong to that team. A tick without a
  holder can borrow the nearest raw holder observation within one tick in
  either direction, preferring the earlier observation on a tie. Corrections
  stay within the same continuous possession and use the positions on the tick
  being corrected. An isolated missing frame can be interpolated when both
  adjacent observations agree on the holder. Longer gaps and changes of holder,
  team or period close the run.
  A Carry requires at least five metres of straight-line ball displacement
  between the first and last samples. Carrying Packing also requires the
  carrier and ball to finish closer to goal. A player position jump greater
  than 3 metres per elapsed tick plus 0.5 metres invalidates the run.
  Passes, crosses and shots end the carry at their release tick. A stale
  holder observation from the releasing player is ignored until the known
  completion tick. Interpolation does not cross a release or stoppage.
  Goals, fouls, offsides, balls out of play and restarts also break control
  at the event tick or known completion tick. Delayed events can split and
  recompute recent carries. If the relevant tracking has expired, an affected
  carry can be withdrawn with no replacement.
  A qualifying run counts once when it ends, including at full time.
- **Coverage.** A pass or cross needs both event endpoints and both tracking
  frames in the same playing period. Unusable coordinates, ambiguous
  goalkeeper assignments, or a change in the opposing outfield IDs leave an
  action unmeasured. An unmeasured result is distinct from a measured zero.
  Carrying Packing requires recorded stage-1 tracking and player roles.

## Real-football benchmark

The figures below are calculated from [IMPECT Open Data v2.0 player KPIs](https://github.com/ImpectAPI/open-data/tree/main/data/player_kpis),
aggregated to one row per team per match in the 2023/24 Bundesliga.

| Metric | Mean | Median | 25th percentile | 75th percentile |
| --- | ---: | ---: | ---: | ---: |
| Packing | 360.5 | 348.4 | 302.6 | 404.9 |
| Raw Packing | 444.8 | 434.5 | 385.8 | 497.0 |
| Defenders Bypassed | 55.1 | 53.5 | 43.6 | 65.8 |
| Raw Defenders Bypassed | 76.2 | 75.0 | 62.0 | 90.0 |
| Packing Actions | 187.1 | 181 | 157 | 213 |

The mean combined Packing total was approximately 721 per match. Dividing the
per-team mean Packing by the mean action count gives about 1.93 bypassed
opponents per action.

### Team averages per match

| Team | Packing | Raw Packing | Defenders Bypassed |
| --- | ---: | ---: | ---: |
| Bayer Leverkusen | 495.7 | 585.0 | 66.3 |
| VfB Stuttgart | 458.5 | 553.7 | 67.9 |
| Bayern Munich | 440.0 | 528.4 | 60.4 |
| Borussia Dortmund | 417.2 | 502.0 | 58.7 |
| RB Leipzig | 384.2 | 466.8 | 62.6 |
| TSG Hoffenheim | 365.7 | 450.6 | 57.4 |
| Werder Bremen | 365.1 | 451.3 | 63.4 |
| **League average** | **360.5** | **444.8** | **55.1** |
| Eintracht Frankfurt | 359.2 | 445.4 | 51.8 |
| Borussia Mönchengladbach | 349.5 | 430.2 | 56.1 |
| VfL Wolfsburg | 339.2 | 421.4 | 48.6 |
| 1. FC Köln | 327.7 | 403.5 | 46.9 |
| Mainz 05 | 327.2 | 412.7 | 53.9 |
| Union Berlin | 324.9 | 415.5 | 52.2 |
| SC Freiburg | 318.4 | 393.8 | 47.8 |
| Darmstadt 98 | 310.5 | 387.8 | 48.2 |
| VfL Bochum | 309.1 | 396.3 | 51.7 |
| 1. FC Heidenheim | 301.9 | 389.7 | 47.2 |
| FC Augsburg | 294.2 | 372.3 | 51.5 |

IMPECT's verified KPIs account for how much pressure the receiver faces and
whether they secure possession. A long pass that bypasses five opponents can
earn partial credit if the receiver struggles to control the ball under
pressure. These adjustments can yield fractional scores. FMMatchLens counts
whole opponents from match geometry. The raw IMPECT figures are a closer
reference for this estimate, with differences in action coverage and
verification still affecting comparisons. The full commercial adjustment
method is proprietary. [IMPECT metric definitions](https://github.com/ImpectAPI/open-data/blob/main/data/kpi_definitions.json)

## Live matches and replay

Live matches and replay imports use the same tracking rules. Replay imports
process frames in batches of 400. A rolling window retains 512 ticks of pitch,
ball and player tracking for delayed events. A change to an assist or key-pass
flag reuses the existing measurement. If a correction requires frames that have expired from the
window, that action becomes unmeasured. Replay stores measurement changes by
frame and restores them from checkpoints when seeking. At full time, live
capture settles the last carry and releases its tracking window. The dashboard
receives team and player totals. Action details are collected on request.

Run the focused tests from the frontend directory with
`npm test -- tests/packing/packing.test.ts`.
