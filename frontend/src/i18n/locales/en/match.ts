import playerStatLabels from "./playerStatLabels"

export default {
  derivedStats: {
    title: "Derived stats",
    headers: {
      "xt": "Net xT",
      "xtPositive": "Positive xT",
      "xtPass": "Pass xT",
      "xtPassPositive": "Pass xT+",
      "xtCross": "Cross xT",
      "xtCrossPositive": "Cross xT+",
      "xtCarry": "Carry xT",
      "xtCarryPositive": "Carry xT+",
      matched: "Counted passes",
      passRate: "Press. pass %",
      pressedPasses: "Press. att.",
      pressedPassesCompleted: "Press. cmp.",
      freePasses: "Unpr. att.",
      freePassesCompleted: "Unpr. cmp.",
      free: "Unpr. cmp. %",
      success: "Press. cmp. %",
    },
    metrics: {
      "xt": "Total xT",
      "xtPositive": "Positive xT",
      "xtPass": "Pass xT",
      "xtPassPositive": "Positive pass xT",
      "xtCross": "Cross xT",
      "xtCrossPositive": "Positive cross xT",
      "xtCarry": "Carry xT",
      "xtCarryPositive": "Positive carry xT",
      packing: "Packing",
      packingPass: "Passing Packing",
      packingCarry: "Carrying Packing",
      packingActions: "Packing Actions",
      packingDefenders: "Defenders Bypassed",
      matched: "Counted passes",
      passRate: "Passes under pressure %",
      pressedPasses: "Passes under pressure",
      pressedPassesCompleted: "Completed passes under pressure",
      freePasses: "Passes without pressure",
      freePassesCompleted: "Completed passes without pressure",
      free: "Completion without pressure",
      success: "Completion under pressure",
    },
  },
  xg: {
  timeline: "Timeline",
  map: "Shot Map", // FM27 text ID 514222
  noShots: "No xG shots yet",
  shotXg: "xG",
},
  inPossessionRoleNames: {
  GK: "Goalkeeper", // FM27 text ID 688068
  BPGK: "Ball-Playing Goalkeeper", // FM27 text ID 688113
  NNGK: "No-Nonsense Goalkeeper", // FM27 text ID 688114
  FB: "Full-Back", // FM27 text ID 688077
  WB: "Wing-Back", // FM27 text ID 688080
  NNFB: "No-Nonsense Full-Back", // FM27 text ID 688135
  AWB: "Advanced Wing-Back", // FM27 text ID 688136
  IWB: "Inside Wing-Back", // FM27 text ID 688142
  IFB: "Inside Full-Back", // FM27 text ID 688107
  PWB: "Playmaking Wing-Back", // FM27 text ID 688143
  CD: "Centre-Back", // FM27 text ID 688071
  L: "Libero",
  BPD: "Ball-Playing Centre-Back", // FM27 text ID 688116
  NCB: "No-Nonsense Centre-Back", // FM27 text ID 688129
  WCB: "Wide Centre-Back", // FM27 text ID 688117
  OCB: "Overlapping Centre-Back", // FM27 text ID 688118
  MP: "Midfield Playmaker", // FM27 text ID 688146
  DM: "Defensive Midfielder", // FM27 text ID 688083
  CM: "Central Midfielder", // FM27 text ID 688088
  DLP: "Deep-Lying Playmaker", // FM27 text ID 688119
  BBM: "Box-To-Box Midfielder", // FM27 text ID 688121
  BWM: "Ball Winning Midfielder", // FM27 text ID 688120
  A: "Anchor", // FM27 text ID 688132
  HB: "Half Back", // FM27 text ID 688133
  EG: "Enganche", // FM27 text ID 688137
  RGA: "Regista", // FM27 text ID 688134
  BBP: "Box-To-Box Playmaker", // FM27 text ID 688145
  MEZ: "Mezzala", // FM27 text ID 688122
  SV: "Segundo Volante", // FM27 text ID 688124
  WM: "Wide Midfielder", // FM27 text ID 688108
  W: "Winger", // FM27 text ID 688102
  AM: "Attacking Midfielder", // FM27 text ID 688095
  CHM: "Channel Midfielder", // FM27 text ID 688111
  AP: "Advanced Playmaker", // FM27 text ID 688125
  IF: "Inside Forward", // FM27 text ID 688109
  IW: "Inside Winger", // FM27 text ID 688110
  DW: "Defensive Winger", // FM27 text ID 688130
  T: "Free Role", // FM27 text ID 688131
  WTF: "Wide Target Forward", // FM27 text ID 688138
  WP: "Playmaking Winger", // FM27 text ID 688141
  WF: "Wide Forward", // FM27 text ID 696156
  WCM: "Wide Central Midfielder", // FM27 text ID 688123
  DLF: "Deep-Lying Forward", // FM27 text ID 688112
  CF: "Centre Forward", // FM27 text ID 688103
  TM: "Target Forward", // FM27 text ID 688126
  P: "Poacher", // FM27 text ID 688127
  CFW: "Complete Forward", // FM27 text ID 688128
  CHF: "Channel Forward", // FM27 text ID 688635
  F9: "False Nine", // FM27 text ID 688139
  SS: "Shadow Striker",
},
  outOfPossessionRoleNames: {
  GK: "Goalkeeper", // FM27 text ID 688068
  SK: "Sweeper Keeper", // FM27 text ID 688070
  LK: "Line-Holding Goalkeeper", // FM27 text ID 688069
  CB: "Centre-Back", // FM27 text ID 688071
  SCB: "Stopping Centre-Back", // FM27 text ID 688073
  CCB: "Covering Centre-Back", // FM27 text ID 688072
  WCB: "Wide Centre-Back", // FM27 text ID 688076
  SWCB: "Stopping Wide Centre-Back", // FM27 text ID 688075
  CWCB: "Covering Wide Centre-Back", // FM27 text ID 688074
  FB: "Full-Back", // FM27 text ID 688077
  PFB: "Pressing Full-Back", // FM27 text ID 688079
  HFB: "Holding Full-Back", // FM27 text ID 688078
  WB: "Wing-Back", // FM27 text ID 688080
  PWB: "Pressing Wing-Back", // FM27 text ID 688082
  HWB: "Holding Wing-Back", // FM27 text ID 688081
  DM: "Defensive Midfielder", // FM27 text ID 688083
  DDM: "Dropping Defensive Midfielder", // FM27 text ID 688084
  PDM: "Pressing Defensive Midfielder", // FM27 text ID 688085
  SDM: "Screening Defensive Midfielder", // FM27 text ID 688086
  WCDM: "Wide Covering Defensive Midfielder", // FM27 text ID 688087
  CM: "Central Midfielder", // FM27 text ID 688088
  PCM: "Pressing Central Midfielder", // FM27 text ID 688089
  SCM: "Screening Central Midfielder", // FM27 text ID 688090
  WCCM: "Wide Covering Central Midfielder", // FM27 text ID 688091
  AM: "Attacking Midfielder", // FM27 text ID 688095
  TAM: "Tracking Attacking Midfielder", // FM27 text ID 688098
  COAM: "Central Outlet Attacking Midfielder", // FM27 text ID 688096
  SOAM: "Splitting Outlet Attacking Midfielder", // FM27 text ID 688097
  WM: "Wide Midfielder", // FM27 text ID 688093
  TWM: "Tracking Wide Midfielder", // FM27 text ID 688092
  WOWM: "Wide Outlet Wide Midfielder", // FM27 text ID 688094 (FM27:)
  W: "Winger", // FM27 text ID 688102
  TW: "Tracking Winger", // FM27 text ID 688100
  IOW: "Inverting-Outlet Winger",
  WOW: "Wide Outlet Winger", // FM27 text ID 688101
  CF: "Centre Forward", // FM27 text ID 688103
  TCF: "Tracking Centre Forward", // FM27 text ID 688104
  COCF: "Central Outlet Centre Forward", // FM27 text ID 688105
  SOCF: "Splitting Outlet Centre Forward", // FM27 text ID 688106
},
  ratingBreakdown: {
  title: "Rating Breakdown",
  groups: {
    TimeAdjustment: "Time adj.",
    PenaltyShootout: "Shootout",
  },
},
  playerProfile: {
  age: "Age", // FM27 text ID 227770
  bodyType: "Body Type",
  guideValue: "Value", // FM27 text ID 227806
  weeklyWage: "Wage", // FM27 text ID 227799
  height: "Height", // FM27 text ID 227956
  overallPhysicalCondition: "Overall Physical Condition", // FM27 text ID 394524
  matchSharpness: "Match Sharpness", // FM27 text ID 327000
  morale: "Morale", // FM27 text ID 227839
  internationalRecordValue: "{{apps}} apps · {{goals}} goals",
  youthInternationalRecordValue:
    "Youth · {{apps}} apps · {{goals}} goals",
  noInternationalRecord: "No appearances",
  noAttributes: "Player attributes are not available",
  scoutingRange: "Scouted attribute range",
  radarLabel: "Player attribute radar",
  leftFoot: "Left Foot", // FM27 text ID 230000
  rightFoot: "Right Foot", // FM27 text ID 230001
  footStrength: {
    veryStrong: "Very Strong", // FM27 text ID 228137
    strong: "Strong", // FM27 text ID 228138
    fairlyStrong: "Fairly Strong", // FM27 text ID 228139
    reasonable: "Reasonable", // FM27 text ID 228140
    weak: "Weak", // FM27 text ID 228141
    veryWeak: "Very Weak", // FM27 text ID 228142
  },
  playerTraits: "Player Traits", // FM27 text ID 402385
  noPlayerTraits: "No player traits",
  scoutingRequired: "Scouting required",
  // FM27 IDs were checked against the English template and compiled language table.
  traits: {
    runsWithBallDownLeft: "Runs With Ball Down Left", // FM27 text ID 228089
    runsWithBallDownRight: "Runs With Ball Down Right", // FM27 text ID 228090
    runsWithBallDownCenter: "Runs With Ball Through Centre", // FM27 text ID 228091
    getsIntoOppositionArea: "Gets Into Opposition Area", // FM27 text ID 228092
    movesIntoChannels: "Moves Into Channels", // FM27 text ID 228093
    getsForwardWheneverPossible: "Gets Forward Whenever Possible", // FM27 text ID 228094
    playsShortSimplePasses: "Plays Short Simple Passes", // FM27 text ID 228095
    triesKillerBallsOften: "Tries Killer Balls Often", // FM27 text ID 228096
    shootsFromDistance: "Shoots From Distance", // FM27 text ID 228097
    shootsWithPower: "Shoots With Power", // FM27 text ID 228098
    placesShots: "Places Shots", // FM27 text ID 228099
    curlsBall: "Curls Ball", // FM27 text ID 228100
    likesToRoundKeeper: "Likes To Round Keeper", // FM27 text ID 228101
    likesToTryToBreakOffsideTrap: "Likes To Try To Break Offside Trap", // FM27 text ID 293451
    usesOutsideOfFoot: "Uses Outside Of Foot", // FM27 text ID 228103
    marksOpponentTightly: "Marks Opponent Tightly", // FM27 text ID 228104
    windsUpOpponents: "Winds Up Opponents", // FM27 text ID 228105
    arguesWithOfficials: "Argues With Officials", // FM27 text ID 228106
    playsWithBackToGoal: "Plays With Back To Goal", // FM27 text ID 228107
    comesDeepToGetBall: "Comes Deep To Get Ball", // FM27 text ID 228108
    playsOneTwos: "Plays One-Twos", // FM27 text ID 228109
    likesToLobKeeper: "Likes To Lob Keeper", // FM27 text ID 228110
    dictatesTempo: "Dictates Tempo", // FM27 text ID 228111
    attemptsOverheadKicks: "Attempts Overhead Kicks", // FM27 text ID 228112
    looksForPassRatherThanAttemptingToScore:
      "Looks For Pass Rather Than Attempting To Score", // FM27 text ID 228113
    playsNoThroughBalls: "Plays No Through Balls", // FM27 text ID 228114
    stopsPlay: "Stops Play", // FM27 text ID 228115
    knocksBallPastOpponent: "Knocks Ball Past Opponent", // FM27 text ID 228116
    movesBallToRightFootBeforeDribbleAttempt:
      "Moves Ball To Right Foot Before Dribble Attempt", // FM27 text ID 228117
    movesBallToLeftFootBeforeDribbleAttempt:
      "Moves Ball To Left Foot Before Dribble Attempt", // FM27 text ID 228118
    dwellsOnBall: "Dwells On Ball", // FM27 text ID 228119
    arrivesLateInOpponentsArea: "Arrives Late In Opponents' Area", // FM27 text ID 228120
    triesToPlayWayOutOfTrouble: "Tries To Play Way Out Of Trouble", // FM27 text ID 228121
    staysBackAtAllTimes: "Stays Back At All Times", // FM27 text ID 228122
    avoidsUsingWeakerFoot: "Avoids Using Weaker Foot", // FM27 text ID 228123
    triesTricks: "Tries Tricks", // FM27 text ID 228124
    triesLongRangeFreeKicks: "Tries Long Range Free Kicks", // FM27 text ID 228125
    divesIntoTackles: "Dives Into Tackles", // FM27 text ID 228126
    doesNotDiveIntoTackles: "Does Not Dive Into Tackles", // FM27 text ID 228127
    cutsInsideFromBothWings: "Cuts Inside From Both Wings", // FM27 text ID 385464
    hugsLine: "Hugs Line", // FM27 text ID 228129
    getsCrowdGoing: "Gets Crowd Going", // FM27 text ID 228130
    triesFirstTimeShots: "Tries First Time Shots", // FM27 text ID 228131
    triesLongRangePasses: "Tries Long Range Passes", // FM27 text ID 228132
    likesBallPlayedIntoFeet: "Likes Ball Played Into Feet", // FM27 text ID 228133
    hitsFreeKickWithPower: "Hits Free Kicks With Power", // FM27 text ID 228134
    likesToBeatManRepeatedly: "Likes To Beat Opponent Repeatedly", // FM27 text ID 540060
    likesToSwitchBallToOtherFlank: "Likes To Switch Ball To Wide Areas", // FM27 text ID 501865
    possessesLongFlatThrow: "Possesses Long Flat Throw", // FM27 text ID 297401
    runsWithBallOften: "Runs With Ball Often", // FM27 text ID 297402
    runsWithBallRarely: "Runs With Ball Rarely", // FM27 text ID 297403
    doesNotMoveIntoChannels: "Does not Move Into Channels", // FM27 text ID 453955
    usesLongThrowToStartCounterAttacks:
      "Uses Long Throw To Start Counter Attacks", // FM27 text ID 364828
    refrainsFromTakingLongShots: "Refrains From Taking Long Shots", // FM27 text ID 364719
    cutsInsideFromLeftWing: "Cuts Inside From Left Wing", // FM27 text ID 390384
    cutsInsideFromRightWing: "Cuts Inside From Right Wing", // FM27 text ID 390385
    crossesEarly: "Crosses Early", // FM27 text ID 441254
    bringsBallOutOfDefense: "Brings Ball Out of Defence", // FM27 text ID 452062
    playsBallWithFeet: "Plays Ball With Feet", // FM27 text ID 482636
  },
  bodyTypes: {
    1: "Ectomorph",
    2: "Ecto-Mesomorph",
    3: "Mesomorph",
    4: "Meso-Endomorph",
    5: "Endomorph",
  },
  attributeGroups: {
    goalkeeping: "Goalkeeping", // FM27 text ID 242549
    technical: "Technical", // FM27 text ID 242548
    mental: "Mental", // FM27 text ID 285381
    physical: "Physical", // FM27 text ID 285375
  },
  attributes: {
    Crossing: "Crossing", // FM27 text ID 227798
    Dribbling: "Dribbling", // FM27 text ID 227805
    Finishing: "Finishing", // FM27 text ID 227810
    "First Touch": "First Touch", // FM27 text ID 227894
    Heading: "Heading", // FM27 text ID 227818
    "Long Shots": "Long Shots", // FM27 text ID 227834
    Marking: "Marking", // FM27 text ID 227838
    Passing: "Passing", // FM27 text ID 227881
    "Penalty Taking": "Penalty Taking", // FM27 text ID 227883
    Tackling: "Tackling", // FM27 text ID 227902
    Technique: "Technique", // FM27 text ID 227904
    Corners: "Corners", // FM27 text ID 227896
    "Free Kicks": "Free Kick Taking", // FM27 text ID 227892
    "Long Throws": "Long Throws", // FM27 text ID 227836
    Aggression: "Aggression", // FM27 text ID 227772
    Anticipation: "Anticipation", // FM27 text ID 227776
    Bravery: "Bravery", // FM27 text ID 227782
    Composure: "Composure", // FM27 text ID 227914
    Concentration: "Concentration", // FM27 text ID 227916
    Decisions: "Decisions", // FM27 text ID 227801
    Determination: "Determination", // FM27 text ID 227803
    Flair: "Flair", // FM27 text ID 227812
    Leadership: "Leadership", // FM27 text ID 650266
    "Off The Ball": "Off The Ball", // FM27 text ID 227877
    Positioning: "Positioning", // FM27 text ID 227886
    Teamwork: "Teamwork", // FM27 text ID 227910
    Vision: "Vision", // FM27 text ID 650270
    "Work Rate": "Work Rate", // FM27 text ID 227912
    Acceleration: "Acceleration", // FM27 text ID 227769
    Agility: "Agility", // FM27 text ID 227774
    Balance: "Balance", // FM27 text ID 227780
    "Jumping Reach": "Jumping Reach", // FM27 text ID 650274
    "Natural Fitness": "Natural Fitness", // FM27 text ID 227830
    Pace: "Pace", // FM27 text ID 227879
    Stamina: "Stamina", // FM27 text ID 227898
    Strength: "Strength", // FM27 text ID 227900
    "Aerial Reach": "Aerial Reach", // FM27 text ID 650248
    "Command Of Area": "Command Of Area", // FM27 text ID 650249
    Communication: "Communication", // FM27 text ID 227791
    Eccentricity: "Eccentricity", // FM27 text ID 227808
    Handling: "Handling", // FM27 text ID 227816
    Kicking: "Kicking", // FM27 text ID 227832
    "One On Ones": "One On Ones", // FM27 text ID 227861
    Punching: "Punching (Tendency)", // FM27 text ID 227908
    Reflexes: "Reflexes", // FM27 text ID 227888
    "Rushing Out": "Rushing Out (Tendency)", // FM27 text ID 227890
    Throwing: "Throwing", // FM27 text ID 227906
  },
  radarAxes: {
    shotStopping: "Shot Stopping", // FM27 text ID 316981
    physical: "Physical", // FM27 text ID 285375
    speed: "Speed", // FM27 text ID 285376
    mental: "Mental", // FM27 text ID 285381
    communication: "Communication", // FM27 text ID 227791
    eccentricity: "Eccentricity", // FM27 text ID 227808
    aerial: "Aerial", // FM27 text ID 285380
    distribution: "Distribution",
    defending: "Defending", // FM27 text ID 285374
    vision: "Vision", // FM27 text ID 650270
    attacking: "Attacking", // FM27 text ID 285378
    technique: "Technical", // FM27 text ID 285379
  },
},
  playerData: {
    packing: {
      packing: "Opponents bypassed by passing or carrying, excluding goalkeepers. Compare distances to the goal centre before and after each action. Receiving is counted separately.",
      packingPass: "Opponents bypassed by successful passes and crosses, using the event's start and end locations and the opponents' positions at both ticks. Excludes throw-ins.",
      packingCarry: "Opponents bypassed during continuous possession as the carrier advances towards goal and moves at least one metre.",
      packingActions: "Passes and carries bypassing at least one opponent. Each action counts once.",
      packingDefenders: "Bypassed players among the five outfield opponents nearest their goal when the action started. Included in Packing.",
      packingReceiving: "Opponents bypassed by passes received. Separate from player and team Packing totals.",
    },
    chains: {
      xgChain: "Combined expected goals of possessions the player took part in. Includes corners and free kicks, excludes penalties.",
      xgBuildup: "Combined expected goals of possessions with a contribution other than a shot or key pass. Includes corners and free kicks, excludes penalties.",
      chainsInvolved: "Possessions the player contributed to. Each counts once, excluding penalties and shootouts.",
      shotChains: "Possessions involving this player that produced a shot. Rebounds in the same possession count once.",
      goalChains: "Possessions involving this player that produced a goal, including opposition own goals.",
      chainShotRate: "Shot chains divided by all possessions involving the player. Undefined without any involvement.",
      xgChainShare: "Player xGChain divided by team combined xG while on the pitch. Uses the lineup at the last shot of each possession and excludes penalties.",
      buildupShare: "Player xGBuildup divided by team combined xG while on the pitch. Multiple players can contribute, so shares may sum to more than 100%.",
      xgPerChain: "Player xGChain divided by all possessions involving the player, including those without shots.",
      openPlayXgChain: "Open-play xGChain, excluding set pieces and unclassified possessions.",
      openPlayXgBuildup: "Open-play xGBuildup, excluding set pieces and unclassified possessions.",
      preAssist: "The pass before an assist. Requires two linked completed passes or crosses ending with a confirmed assist to the scorer.",
      active: "Possession in progress · provisional",
      pending: "Awaiting xG",
    },
  open: "View Player Data",
  openTeam: "View all {{team}} player data",
  customizeKeyStats: "Overview columns",
  moveColumn: "Move {{column}} column",
  moveColumnHint: "Drag or press ← / →",
  editColumns: "Edit columns",
  resetColumns: "Restore defaults",
  doneEditingColumns: "Done",
  summary: "Player Data · {{count}} Players",
  teamBest: "Team Best",
  matchBest: "Match Best",
  scopes: {
    match: "Match",
    friendly: "Friendly", // FM27 text ID 227507
    league: "League", // FM27 text ID 341386
    cup: "Cup", // FM27 text ID 243512
    otherCompetition: "Other",
    international: "International",
    clubTotal: "Club Total",
    unknown: "Unknown",
    internationalTotal: "International Total",
  },
  ...playerStatLabels,

},
  playerDetails: {
  title: "{{player}} Match Details",
  open: "View {{player}} match details",
  minutesPlayed: "Minutes", // FM27 text ID 319556 (FM27: Minutes played)
  heatmap: "Player Heatmap",
  noHeatmap: "No position data",
  noRatingBreakdown: "No rating breakdown data",
  attackDirection: "Attack direction",
  groups: {
    attack: "Attack",
    passing: "Passing",
    defence: "Defence",
    goalkeeping: "Goalkeeping",
  },
  metrics: {
    goalsExpected: "Goals / xG",
    assistsExpected: "Assists / xA",
    shooting: "On target / shots · accuracy",
    dribblesChances: "Dribbles / clear-cut chances",
    passSummary: "Completed / passes · accuracy",
    crossSummary: "Completed / crosses · accuracy",
    keyProgressivePasses: "Key / progressive passes",
    tackleSummary: "Won / tackles · success",
    aerialSummary: "Won / aerials · success",
    defensiveActions: "Interceptions / clearances / blocks",
    pressesPossessionWon: "Presses won / possession won",
    saveSummary: "Saves",
    saveTypes: "Held / parried / tipped",
    concededShotsFaced: "Conceded / shots faced",
  },
  movement: {
    title: "Movement Analysis",
    distance: "Distance",
    sprints: "Sprints",
    maximumSpeed: "Maximum Speed",
    distribution: "Speed-zone distribution",
    speed: "Speed",
    zones: {
      walking: { label: "Walking", detail: "Below 7 km/h" },
      running: { label: "Running", detail: "7–20 km/h" },
      highSpeedRunning: { label: "High-speed", detail: "20–25 km/h" },
      sprinting: { label: "Sprinting", detail: "25 km/h or above" },
    },
  },
},
  stats: {
  openPlayXa: "op-xA", // FM27 text ID 552427
  clearances: "Clearances", // FM27 text ID 539021
  aerialsLost: "Headers Lost", // FM27 text ID 562786
  interceptions: "Interceptions", // FM27 text ID 513474
  pressesAttempted: "Press att.", // FM27 text ID 554494 (FM27: Pressures Attempted)
  pressesWon: "Press won", // FM27 text ID 554496 (FM27: Pressures completed)
  flaggedClearances: "Flagged clr.",
  longShots: "Long Shots", // FM27 text ID 284437
  blocksAllTypes: "All blocks",
  penaltyAttempts: "Pens att.", // FM27 text ID 421385 (FM27: Penalties Taken)
  penalties: "Pens scored",
  halfChances: "Half Chances", // FM27 text ID 320446
  hitWoodwork: "Hit Woodwork", // FM27 text ID 291388
  ownGoals: "Own Goal", // FM27 text ID 680762
  savesHeld: "Saves Held", // FM27 text ID 322136
  savesParried: "Saves Parried", // FM27 text ID 322137
  savesTipped: "Saves Tipped", // FM27 text ID 322138
  penaltiesFaced: "Pens Faced", // FM27 text ID 492096
  penaltiesSavedByOpponent: "Pens saved (opp.)",
  defensiveBlocks: "Shots Blocked", // FM27 text ID 322139
  freeKicks: "Free Kicks", // FM27 text ID 227892
  throwIns: "Throw-Ins", // FM27 text ID 247384
  oppda: "OPPDA", // FM27 text ID 559677
  possessionWon: "Poss. won", // FM27 text ID 513437 (FM27: Possession Won)
  possessionLost: "Poss. lost", // FM27 text ID 513436 (FM27: Possession Lost)
  keyHeaders: "Key Headers", // FM27 text ID 388191
  shortPassesAttempted: "Short Pass Att", // FM27 text ID 713168
  shortPassesCompleted: "Short Pass Cmp", // FM27 text ID 713163
  mediumPassesAttempted: "Med Pass Att", // FM27 text ID 713161
  mediumPassesCompleted: "Med Pass Cmp", // FM27 text ID 713159
  longPassesAttempted: "Long Pass Att", // FM27 text ID 713155
  longPassesCompleted: "Long Pass Cmp", // FM27 text ID 713153
  switchesAttempted: "Switch Att", // FM27 text ID 713172
  switchesCompleted: "Switches Cmp", // FM27 text ID 713170
  passesDefensiveThird: "Def. 3rd passes",
  passesCompletedDefensiveThird: "Def. 3rd cmp.",
  passesMiddleThird: "Mid. 3rd passes",
  passesCompletedMiddleThird: "Mid. 3rd cmp.",
  passesCompletedAttackingThird: "Att. 3rd cmp.",

  editOrder: "Edit",
  defaultOrder: "Default",
  cancelOrder: "Cancel",
  finishOrder: "Done",
  moveMetric: "Move {{metric}}",
  goalsConceded: "Goals Conceded", // FM27 text ID 252897
  chancesCreated: "Chances Created", // FM27 text ID 447685
  shotsOutsideBox: "Shots Outside Box",
  sprints: "Sprints", // FM27 text ID 552424

  all: "All",
  attack: "Attack",
  defence: "Defence",
  possession: "Possession",
  goals: "Goals", // FM27 text ID 252895
  xg: "xG", // FM27 text ID 513483 (FM27: Expected Goals)
  expectedGoals: "xGoals", // FM27 text ID 513483 (FM27: Expected Goals)
  shots: "Shots", // FM27 text ID 247381
  shotsOnTarget: "Shots On Target", // FM27 text ID 248762
  firstHalfShots: "First-half Shots",
  secondHalfShots: "Second-half Shots",
  shotsOffTarget: "Off Target", // FM27 text ID 247383
  blockedShots: "Blocked Shots", // FM27 text ID 284436
  clearCutChances: "Clear Cut Chances", // FM27 text ID 284438
  passes: "Passes", // FM27 text ID 249416
  completedPasses: "Completed Passes",
  passAccuracy: "Pass Completion Ratio", // FM27 text ID 227863
  progressivePasses: "Progressive Passes", // FM27 text ID 557917
  finalThirdPasses: "Final Third Passes", // FM27 text ID 559676
  keyPasses: "Key Passes", // FM27 text ID 318355
  openPlayKeyPasses: "Open-play Key Passes",
  openPlayCrossesAttempted: "Open-play Crosses",
  openPlayCrossesCompleted: "Open Play Crosses completed", // FM27 text ID 562795
  highCrossesAttempted: "High Crosses",
  highCrossesCompleted: "Completed High Crosses",
  lowCrossesAttempted: "Low Crosses",
  lowCrossesCompleted: "Completed Low Crosses",
  errorsLeadingToGoal: "Mistakes Leading To Goal", // FM27 text ID 405482
  crosses: "Crosses attempted", // FM27 text ID 297348
  crossesCompleted: "Crosses Completed", // FM27 text ID 687957
  crossAccuracy: "Cross Completion Ratio", // FM27 text ID 318352
  dribbles: "Dribbles",
  assists: "Assists",
  xa: "xA", // FM27 text ID 552426
  corners: "Corners", // FM27 text ID 227896
  offsides: "Offsides", // FM27 text ID 589012
  tacklesAttempted: "Tackles attempted", // FM27 text ID 513475
  tacklesWon: "Tackles Won", // FM27 text ID 247389
  tackleSuccess: "Tackle Success",
  keyTackles: "Key Tackles", // FM27 text ID 318358
  aerials: "Headers Attempted", // FM27 text ID 513455
  aerialsWon: "Headers Won", // FM27 text ID 388897
  aerialSuccess: "Headers Won Percentage", // FM27 text ID 447692
  fouls: "Fouls", // FM27 text ID 513515
  yellowCards: "Yellow cards", // FM27 text ID 227869
  redCards: "Red cards", // FM27 text ID 227871
  defensiveFreeKicks: "Defensive Free Kicks",
  attackingFreeKicks: "Attacking Free Kicks",
  distance: "Distance", // FM27 text ID 289453 (FM27: Distance Covered)
  rating: "Rating", // FM27 text ID 227849
  shotsFaced: "Shots Faced", // FM27 text ID 382623
  completed: "Completed",
  tackles: "Tackles", // FM27 text ID 249417
  blocked: "Blocked",
},
  dataMap: {
  metricPresets: {
    label: "Preset {{number}}",
    unsaved: "{{preset}} (unsaved)",
    save: "Save",
    reset: "Reset",
  },
  pressureCountdown: {
    label: "Pressure Stats",
    badges: {
      P: "Played under pressure",
      S: "Played without pressure",
    },
  },
  pitchControl: {
    label: "Pitch Control",
  },
  convexHull: {
    label: "Convex Hull",
  },
  ballRender: {
    label: "3D Ball",
  },
  liveMotion: {
    enable: "Live",
    backToEvents: "Events",
    status: {
      buffering: "Buffering",
      playing: "Live motion",
      paused: "Replay paused",
      waiting: "Waiting for data",
      disconnected: "Disconnected",
      ended: "Match ended",
      suspended: "Display suspended"
    }
  },
  eventFilter: "Event filter",
  selectPlayers: "Select players from either squad",
  filters: {
    all: "All",
    home: "Home", // FM27 text ID 247373 (FM27: Home Team)
    away: "Away", // FM27 text ID 247374 (FM27: Away Team)
    individual: "Individual",
  },
  showNumbers: "Player numbers",
  displaySettings: "Option",
  pitchTexture: {
    label: "Pitch texture",
    stripes: "Stripes",
    checkerboard: "Checkerboard",
    solid: "Solid color",
  },
  noMetrics: "Select at least one metric",
  noData: "No data points",
  selectAll: "Select All",
  clearAll: "Clear All",
  invertGroup: "Invert Group",
  noSelection: "No data selected",
  unknownPlayer: "Unknown player",
  eventTimeline: "Event timeline",
  previousEvent: "Previous event",
  nextEvent: "Next event",
  backToTop: "Back to top",
  noTimelineEvents: "No match events",
  groups: {
    shots: "Shots", // FM27 text ID 291479
    distribution: "Distribution", // FM27 text ID 348042
    defensive: "Defensive",
    possession: "Possession", // FM27 text ID 686843
    discipline: "Discipline",
    goalkeeping: "Goalkeeping",
  },
  events: {
    goals: "Goals", // FM27 text ID 296400 (FM27: Shot - Goal)
    shotsOnTarget: "Shots saved", // FM27 text ID 296403 (FM27: Shot - Saved)
    shotsOffTarget: "Shots off target", // FM27 text ID 383637
    hitWoodwork: "Hit Woodwork", // FM27 text ID 296402 (FM27: Shot - )
    blockedShots: "Blocked shots", // FM27 text ID 296404 (FM27: Shot - Blocked)
    passesCompleted: "Completed passes", // FM27 text ID 296405 (FM27: Pass - Completed)
    passesIncomplete: "Incomplete passes",
    keyPasses: "Key passes", // FM27 text ID 393375 (FM27: Pass - Key)
    crossesCompleted: "Completed crosses", // FM27 text ID 296409 (FM27: Cross - Completed)
    crossesIncomplete: "Incomplete crosses",
    tacklesWon: "Tackle Won", // FM27 text ID 296415
    tacklesLost: "Tackle Lost", // FM27 text ID 296416
    aerialsWon: "Header Won", // FM27 text ID 393283
    aerialsLost: "Header Lost", // FM27 text ID 393282
    interceptions: "Interception", // FM27 text ID 296420
    clearances: "Clearances",
    defensiveBlocks: "Shot blocks",
    dribblesCompleted: "Dribble", // FM27 text ID 393209
    possessionGained: "Gained Possession", // FM27 text ID 420786
    possessionLost: "Lost Possession", // FM27 text ID 420788
    touches: "Specific touch nodes",
    foulsCommitted: "Foul", // FM27 text ID 296414
    fouled: "Fouled", // FM27 text ID 305638
    offsides: "Offside", // FM27 text ID 306952
    goalkeeperSavesHeld: "Saves held", // FM27 text ID 319881 (FM27: Save - Held)
    goalkeeperSavesParried: "Saves parried", // FM27 text ID 319882 (FM27: Save - Parried)
  },
  annotations: {
    corner: "Corner", // FM27 text ID 309014
    passTurnedOver: "Pass turned over",
    passBlocked: "Blocked", // FM27 text ID 296408 (FM27: Pass - Blocked)
    crossIntercepted: "Intercepted", // FM27 text ID 296410 (FM27: Cross - Intercepted)
    crossBlocked: "Blocked", // FM27 text ID 296412 (FM27: Cross - Blocked)
    crossOutOfPlay: "Out of Play", // FM27 text ID 296411 (FM27: Cross - )
    goalkeeperSaveHeld: "Save held", // FM27 text ID 319881 (FM27: Save - Held)
    goalkeeperSaveParried: "Save parried", // FM27 text ID 319882 (FM27: Save - Parried)
    goalkeeperSaveTipped: "Save tipped", // FM27 text ID 319883 (FM27: Save - Tipped)
    attackingFreeKick: "Attacking Free Kick", // FM27 text ID 306956
    defensiveFreeKick: "Defensive Free Kick", // FM27 text ID 306957
    clearCutChance: "Clear Cut Chance", // FM27 text ID 306953
    halfChance: "Half Chance", // FM27 text ID 306954
    yellowCard: "Yellow Card", // FM27 text ID 349232
    redCard: "Red Card", // FM27 text ID 349065
    penaltyKick: "Penalty", // FM27 text ID 319743
    ownGoal: "Own Goal", // FM27 text ID 708071
    keyTackle: "Key Tackle", // FM27 text ID 393314
  },
},
}
