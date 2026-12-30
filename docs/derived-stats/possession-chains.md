# Possession chains

Open either team's player data for the current match and select **Derived stats**.
Click a header to sort. The **Derived stats** group in the overview column editor
also offers these metrics. Season totals are outside the scope of this analysis.

## Reading the table

| Column | What it measures |
| --- | --- |
| Chains | Distinct eligible possessions the player took part in, including those without a shot. |
| Shot Chains | Participations that produced at least one shot. Rebounds in the same possession count once. |
| Goal Chains | Participations ending in a goal, including a forced own goal. |
| xGChain | Sum of the combined xG of the player's possessions. |
| xGBuildup | Same sum restricted to possessions where the player contributed at least one action other than a shot or key pass. |
| Chain Shot % | Shot Chains divided by Chains. This describes how often a possession led to a shot. |
| xG/Chain | xGChain divided by Chains. Read alongside Chains to judge the sample size. |
| xGChain % | xGChain divided by the team's combined possession xG while the player was on the pitch. |
| Buildup % | xGBuildup divided by the same on-pitch team total. |
| OP xGChain | xGChain restricted to confirmed open play. |
| OP xGBuildup | xGBuildup restricted to confirmed open play. |
| Pre-Assists | Completed passes or crosses directly setting up an assist. The recipients must link to the assister and scorer, and the final pass needs an assist flag. A receiver may dribble before the next action. |

## FMMatchLens rules, version 2

- The dashboard keeps the latest observed revision of each event sequence and
  orders events by occurrence tick, then by sequence number. Passes, crosses,
  completed dribbles, held saves, shots and possession-gained markers can
  establish control. Clearances, interceptions, won tackles and won aerial
  duels need a confirming action. Isolated touches, deflections and parried
  saves supply context.
- A confirmed change of control, an explicit restart, offside, a cross out of
  play, a goal or a period boundary can end a possession. A throw-in starts
  a new possession even if the same team takes it. Match events can encode
  the throw as a completed or incomplete pass with the throw-in flag. Fouls
  without a confirmed restart can leave the next phase unclassified.
- The main columns include possessions from throw-ins, corners, free kicks
  and unclassified phases. Penalties and shootouts are excluded. The open-play
  columns use confirmed open play.
- Credit each player once per possession for qualifying actions through its
  last observed shot. A player who passes earlier and later shoots can earn
  both values. Receiving a pass alone does not earn credit.
- Combine shots as `1 − ∏(1 − xG)`. For example, 0.30 and 0.50 in one possession
  yield 0.65 for each participant. The original shot xG totals stay unchanged.
  Because several players can earn the same value, shares can sum to over 100%.
- The lineup at the last shot determines the on-pitch team total. This accounts
  for substitutions even if xG arrives late. A dash indicates an unavailable
  value, including an undefined ratio or incomplete lineup or xG data for a
  share. A player can have a genuine 0% share.
- A star marks provisional xG values and an ellipsis indicates pending shot
  data. Later event revisions can change a completed possession, including
  its assist attribution. Replay shows the information available at the selected
  frame. Archives without usable event sequences cannot supply these metrics.

## xGChain Network

Click the map title or press the default **Alt+H** shortcut to cycle through
Heatmap, Pass Map, Press Map and xGChain Network. Right-click the title to pick
a view directly. Press **H** to compare both teams. The network uses the
shared team and time controls. The phase control defaults to open play (oP).

The design follows the [StatsBomb xGChain passing network](https://blogarchive.statsbomb.com/articles/soccer/explaining-xgchain-passing-networks/).
The player and possession values follow the FMMatchLens rules above. The
following choices are specific to this dashboard.

- During play, each team shows the current lineup. At full time the map selects
  one goalkeeper and up to ten outfield players by time on the pitch. It uses
  entry and exit ticks when available, falls back to minutes in older archives
  and favours starters in a tie. Each on-field dismissal removes one place.
  A card shown on the bench leaves the size of the lineup unchanged.
- The full match, half and last 15 minutes controls change the statistics while
  keeping the same lineup. A player's totals include actions with teammates
  who have since left the pitch. Arrows show only pairs where
  both players are in the displayed lineup.
- Circle centres use the mean location of control actions and successful
  receptions. Radius scales from 11 to 23 pitch drawing units with the number
  of samples in the selected interval, using a shared scale across both teams.
  A reception alone adds no
  player credit. A dashed ring uses the player's heatmap mean when there are
  no qualifying actions, falling back to the full-match mean if needed. The map
  skips players without any measured position. Nearby badges move apart for
  readability. Both teams attack upwards on vertical pitches.
- Arrow width shows the number of completed passes and crosses in one direction,
  excluding throw-ins even when logged as successful passes.
  An arrow's colour shows the sum of combined xG for distinct shot possessions
  featuring that direction. Two A → B passes in a 0.40 possession count twice
  for frequency and add 0.40 to the link. B → A earns its own credit. Passes
  after the final shot retain their frequency but earn no value from earlier
  shots. Summing links would count a possession multiple times.
- Rings and arrows use the six heatmap colours. The lower bounds are 0, 0.10,
  0.25, 0.50, 1 and 2 xGChain. Values of 2 and above use the final colour.
  The scale appears at the top of each pitch. Hover cards show individual
  values to three decimals.
- The overview combines the top 12 positive links by value with the top 12 by
  frequency. Hover for details, select a player for all their incoming and
  outgoing connections, or select a visible direction to isolate it. Select the
  pitch background to clear.
- The half filter uses the actual period, including added time. The rolling
  15-minute window uses elapsed match ticks, with only actions and shots inside
  the interval contributing. A possession spanning the boundary is scored
  from its remaining shots. The view uses the current replay snapshot, so
  revisions and backward seeks replace prior results.
