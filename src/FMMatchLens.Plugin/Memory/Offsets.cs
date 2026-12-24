namespace FMMatchLens.Plugin.Memory;

internal static class Offsets
{
    public static class GameMatch
    {
        // Serialized 64-bit field: year=(raw>>17)&0x7FFF, dayOfYear=(raw>>8)&0x1FF.
        // Remaining bits are not part of the decoded calendar date.
        public const int MatchDate = 0x28;
        public const int Competition = 0x678;
        public const int CompetitionId = 0x684;
        public const int CompetitionPrimaryColour = 0x68C;
        public const int CompetitionSecondaryColour = 0x690;
        public const int CompetitionTertiaryColour = 0x694;
        public const int EventRewardBranch = 0xAD2;
        public const int BallPosition = 0x12A40; // inline structure, not a pointer
        public const int MomentumEventSource = 0x14EB8;
        public const int WaitingReceiver = 0x12E80;
        public const int HomeTeam = 0x15390;
        public const int AwayTeam = 0x15398;
        public const int PreviousBallHolder = 0x153A8;
        public const int CurrentBallHolder = 0x153B0;
        public const int PlayerOfMatch = 0x153C0; // MATCH_PLAYER*, populated by native award selection
        public const int Referee = 0x15400;
        // Native match stadium/geometry object, not the managed Unity Stadium.
        public const int Stadium = 0x15408;
        public const int StadiumColourObject = Stadium;
        public const int PossessionTeam = 0x15450;
        // RTTI-verified official objects; the former FM26 constants pointed to
        // auxiliary data and timestamps rather than these officials.
        public const int AssistantRefereeOne = 0x15360;
        public const int AssistantRefereeTwo = 0x15368;
        public const int FourthOfficialOne = 0x15370;
        public const int FourthOfficialTwo = 0x15378;
        public const int DisplayTick = 0x15474;
        public const int Tick = 0x154FC;
        // Native uint32 flags. Observed 0, 0x4, 0x01000000 and 0x01000004.
        // Bit 0x4 means simulation finished. The engine also tests 0x100, 0x200
        // and 0x00800000. Their full meanings are unconfirmed.
        public const int RatingBaseCondition = 0x15510;
        public const int LifecycleStateA = 0x15578;
        public const int LifecycleStateB = 0x15579;
        // SI.Match.MatchPeriod: 0 kickoff, 1 halftime, 2 extra-time kickoff,
        // 3 extra-time halftime, 4 penalties, 5 full time, 6 first half,
        // 7 second half, 8 extra-time first half, 9 extra-time second half.
        // The managed enum defines Invalid = -1 (raw byte 0xFF).
        public const int LifecycleStateC = 0x1557A;
        public const int LifecycleStateD = 0x1557B;
    }

    public static class BallPosition
    {
        public const int X = 0x170;
        public const int Y = 0x174;
        public const int Z = 0x178;
    }

    public static class Competition
    {
        public const int Uid = 0x0C;
        // [Competition + Name] -> string instance; +0x0 is the 4-byte length,
        // and UTF-8 text begins inline at +0x04.
        public const int Name = 0x40;
    }

    public static class MomentumEventSource
    {
        public const int EventsBegin = 0x08;
        public const int EventsEnd = 0x10;
        // Native reset defaults (34.3125f / 50.3250f), NOT venue dimensions.
        // Kept as layout references only. MomentumCalculator uses fixed constants;
        // archive/display dimensions must come from Stadium below.
        public const int HalfPitchWidth = 0xE0;
        public const int HalfPitchLength = 0xE4;
        public const int FirstHalfEndTick = 0xE8;
        public const int FullTimeEndTick = 0xEC;
        public const int ExtraTimeFirstHalfEndTick = 0xF0;
        public const int ExtraTimeFlag = 0xF4;
    }

    public static class Stadium
    {
        // Base: [GAME_MATCH + GameMatch.Stadium]. steam-26797085: traced through
        // native boundary checks and verified live on 105x68 and 100x68 pitches.
        public const int HalfPitchWidth = 0x278;
        public const int HalfPitchLength = 0x27C;
    }

    public static class MomentumEvent
    {
        public const int Size = 0x38;
        public const int TrajectoryPointsBegin = 0x00;
        public const int TrajectoryPointsEnd = 0x08;
        public const int TrajectoryPointsCapacity = 0x10;
        public const int TrajectoryPointSize = 0x08;
        public const int LateralPosition = 0x18;
        public const int LongitudinalPosition = 0x1C;
        public const int Tick = 0x22;
        // Display-clock minute/second at event start. In the second half these exclude
        // first-half stoppage ticks and resume at 45:xx instead of using raw event Tick.
        public const int EventMinute = 0x25; // byte; layout reference, not separately collected
        public const int EventSecond = 0x26; // byte
        // Zero-based index into Team.PlayerTable (+0x138)
        public const int PlayerSlot = 0x27;
        public const int Team = 0x28;
        // Uses the same team-roster slot space as PlayerSlot; 0xFF means that
        // the event has no receiver/destination player.
        public const int ReceiverPlayerSlot = 0x29;
        public const int EventType = 0x2A;
        public const int SequenceIndex = 0x2C;
        public const int Flags = 0x30;
        public const int CompletionTick = 0x32;
        public const int ReverseDirectionMask = 0x100;

        // Present on completed ball-action records, including unsuccessful passes
        // and saved shots. It does not by itself mean that the action succeeded.
        public const ushort BallActionFlag = 0x01;
        public const ushort CompletedFlag = BallActionFlag;
        public const ushort KeyPassFlag = 0x02;
        public const ushort AssistFlag = 0x04;
        public const ushort ThrowInFlag = 0x08;
        public const ushort AttackingFreeKickFlag = 0x10;
        public const ushort DefensiveFreeKickFlag = 0x20;
        public const ushort CornerFlag = 0x40; // only for cross or #52
        public const ushort ChanceTriggerFlagCandidate = 0x400;

        public const byte ShotGoal = 1;
        public const byte ShotMissedTarget = 2;
        public const byte ShotHitWoodwork = 3;
        public const byte ShotSaved = 4;
        public const byte ShotBlocked = 5;
        // raw pass outcome 4; same selector as shot woodwork, unobserved in survey
        public const byte PassIncompleteD = 6;
        public const byte PassCompleted = 7;
        public const byte PassTurnedOver = 8;
        public const byte PassBlocked = 9;
        // generic unsuccessful/fallback pass result; not synonymous with interception
        public const byte PassIncompleteB = 10;
        // pass out of play: raw outcome 3, matching cross #16; survey endpoints all outside pitch
        public const byte PassIncompleteC = 11;
        public const byte CrossCompleted = 12;
        public const byte CrossIntercepted = 13;
        public const byte CrossBlocked = 14;
        // generic unsuccessful/fallback cross result, matching pass #10 selector
        public const byte CrossIncompleteC = 15;
        public const byte CrossOutOfPlay = 16;
        // raw cross outcome 4; matching pass #6 selector, unobserved in survey
        public const byte CrossIncompleteE = 17;
        public const byte Fouled = 18;
        // default raw foul result; yellow/red/offside have separate selectors
        public const byte FoulCommittedA = 19;
        public const byte FoulCommittedYellowCard = 20;
        public const byte FoulCommittedRedCard = 21;
        public const byte PenaltyKick = 22;
        public const byte Offside = 23;
        public const byte BallHandledOrKnockedAway = 24;
        public const byte DefensiveBlock = 25; //shot, pass or cross block
        public const byte TackleWon = 26;
        public const byte TackleLost = 27;
        public const byte AerialWon = 28;
        public const byte AerialLost = 29;
        public const byte UnknownEvent30 = 30;
        public const byte Interception = 31;
        public const byte UnknownEvent32 = 32;
        public const byte UnknownEvent33 = 33;
        public const byte DribbleCompleted = 34;
        public const byte ClearCutChance = 35;
        public const byte HalfChance = 36;
        public const byte GoalkeeperSaveHeld = 37;
        public const byte GoalkeeperSaveParried = 38;
        public const byte GoalkeeperSaveTipped = 39;
        public const byte UnknownEvent40 = 40;
        public const byte UnknownEvent41 = 41;
        public const byte UnknownEvent42 = 42;
        public const byte UnknownEvent43 = 43;
        public const byte UnknownEvent44 = 44;
        public const byte KeyTackle = 45;
        public const byte UnknownEvent46 = 46;
        public const byte HeaderAction = 47;
        public const byte UnknownEvent48 = 48;
        public const byte OwnGoal = 49;
        public const byte UnknownEvent50 = 50;
        public const byte UnknownEvent51 = 51;
        public const byte PossessionGained = 52;
        public const byte PossessionLost = 53;
        // raw type 4: ball contact/trajectory handling; does not establish possession
        public const byte Touch = 54;
        public const byte UnknownEvent55 = 55;
    }

    // Native momentum conversion consumes this input while producing a MomentumEvent.
    // These are not offsets inside the 0x38 output record and are not collected
    // through a second native read path.
    public static class RawMomentumEvent
    {
        public const int Tick = 0x44; // int32; output event retains the low uint16
        public const int Flags = 0x64; // uint32; input and output flag bits differ
        public const int EventType = 0x68; // byte; converted before writing the output type
        // byte; converter may instead derive this selector from the linked action chain
        public const int Result = 0x69;
        public const int Team = 0x6A; // byte
        public const int PlayerSlot = 0x6B; // byte
        public const int EventMinute = 0x6C; // byte
        public const int EventSecond = 0x6D; // byte
    }

    public static class MomentumEventTrajectoryPoint
    {
        public const int LateralPosition = 0x00;
        public const int LongitudinalPosition = 0x04;
    }

    public static class Team
    {
        // Pointer to the team's manager wrapper. Manager.Person resolves to the
        // shared Person subobject for both human managers and AI staff.
        // The wrapper also holds the tactical context, including Tactics.Context.ActiveTweaks.
        public const int Manager = 0x638;
        // Inline table of MATCH_PLAYER pointers. MomentumEvent player slots are
        // zero-based indexes into this table.
        public const int PlayerTable = 0x138;
        // Total entries can include players outside this match's squad. Those
        // entries may alias another player's Stats or have no Stats at all.
        public const int PlayerTableCount = 0x735;
        // One-byte matchday count: the selected prefix of PlayerTable, including
        // starters and substitutes. Use it for frames, metadata and event slots.
        public const int PlayerCount = 0x736;
        public const int UniqueId = 0x2C;
        public const int BackgroundColour = 0x30;
        public const int ForegroundColour = 0x34;
        public const int OutlineColour = 0x38;
        public const int ContainerUniqueId = 0x94;
        public const int LogoNumber = 0x133;
        public const int DbTeam = 0xB0;
        // Unverified legacy location inside PlayerTable, not a validated list.
        public const int PlayerListUnconfirmed = 0x200;
        public const int TeamBase = 0x698;
    }

    public static class Manager
    {
        public const int Person = 0x28;
    }

    public static class Rtti
    {
        // MSVC object layout: [person] is the vftable, [vftable-8] points to
        // RTTI metadata, whose +4 field is the complete-object/subobject offset.
        public const int Metadata = -0x08;
        public const int SubobjectOffset = 0x04;
        public const uint HumanManagerPersonOffset = 0x440;
        public const uint StaffPersonOffset = 0x100;
    }

    public static class StadiumColour
    {
        // Base is [GameMatch + GameMatch.StadiumColourObject], NOT DbTeam.Stadium.
        // Sampled ARGB values are plausible; independent UI color matching is pending.
        public const int PrimaryColour = 0x148;
        public const int SecondaryColour = 0x14C;
    }

    public static class DbTeam
    {
        public const int Uid = 0x0C;
        // Database TEAM_TYPE byte (not runtime MATCH_TEAM). steam-26797085:
        // FUN_18069BF80 reads [[object + 0xB0] + 0x28] as a byte;
        // FUN_1811C58C0 branches on the database team's +0x28 type byte.
        public const int Type = 0x28;
        public const int Club = 0x30;
        public const int Competition = 0x50;
        public const int Stadium = 0x78;
        public const int Schedule = 0xA0;
    }

    public static class Schedule
    {
        // Inline 0x28 records, not pointers. CurrentMatch can retain unplayed
        // score sentinels while the corresponding live GAME_MATCH is running.
        public const int PreviousMatch = 0x00;
        public const int CurrentMatch = 0x28;
    }

    public static class ScheduleMatch
    {
        public const int Size = 0x28;
        public const int FixtureName = 0x00; // pointer; FIXTURE_NAME@db RTTI
        public const int Team = 0x08;
        public const int Opponent = 0x10;
        // uint32 FM date: year = raw >> 16, one-based day-of-year = raw & 0x1FF.
        public const int Date = 0x18;
        // Confirmed score pair. Home/away versus team/opponent orientation still
        // needs an away-team historical sample before assigning semantic names.
        public const int FirstScore = 0x20;
        public const int SecondScore = 0x21;
        public const int Venue = 0x22; // byte, relative to Team
        public const byte HomeVenue = 1;
        public const byte AwayVenue = 2;
        public const byte UnplayedScore = 0xFF;
    }

    public static class FixtureName
    {
        // Base is [ScheduleMatch + FixtureName]. Nullable STAGE_NAME@db pointers,
        // verified on steam-26797085 with Champions League and Carabao Cup samples.
        // Names describe stages, rounds and legs; they do not give a league matchday number.
        public const int StageName = 0x20; // e.g. League Phase, Champions Path; can also name a final
        public const int RoundName = 0x28; // e.g. Third Round, Quarter Final
        public const int LegName = 0x30; // e.g. First Leg, Second Leg
    }

    public static class StageName
    {
        // [STAGE_NAME + Name] -> native string; inline UTF-8 text at +0x04.
        public const int Name = 0x18;
    }

    public static class Club
    {
        public const int Uid = 0x0C;
        public const int Name = 0xC0;
        public const int ShortName = 0xC8;
    }

    public static class TeamBase
    {
        // PlayerStats*, not MATCH_PLAYER*.
        public const int PlayerStatsCount = 0x00; // u8
        // Packed uint32 ARGB, traced from the selected-match kit cache by
        // FUN_184963fe0 (steam-26340721); independently sampled in a live match.
        // These are TeamBase offsets, not Unity PlayerKitSetup Color offsets.
        public const int IconForegroundColor = 0x04;
        public const int IconOutlineColor = 0x08;
        public const int IconBackgroundColor = 0x0C;
        public const int IconNumberColor = 0x10;
        public const int GoalkeeperShirtForegroundColorDuplicate = 0x14;
        public const int GoalkeeperShirtOutlineColorDuplicate = 0x18;
        public const int GoalkeeperShirtBackgroundColorDuplicate = 0x1C;
        public const int GoalkeeperShirtNumberColorDuplicate = 0x20;
        public const int GoalkeeperShirtNumberOutlineColorDuplicate = 0x24;
        public const int TitleForegroundColor = 0x28;
        public const int TitleOutlineColor = 0x2C;
        public const int TitleBackgroundColor = 0x30;
        public const int ShirtForegroundColor = 0x34;
        public const int ShirtOutlineColor = 0x38;
        public const int ShirtBackgroundColor = 0x3C;
        public const int ShirtNumberColor = 0x40;
        public const int ShirtNumberOutlineColor = 0x44;
        public const int GoalkeeperShirtForegroundColor = 0x48;
        public const int GoalkeeperShirtOutlineColor = 0x4C;
        public const int GoalkeeperShirtBackgroundColor = 0x50;
        public const int GoalkeeperShirtNumberColor = 0x54;
        public const int GoalkeeperShirtNumberOutlineColor = 0x58;
        // Byte fields, confirmed by KitReference UI properties. Back type:
        // 0 = same, 1 = square for number, 2 = plain (same resource, style 1).
        public const int ShirtStyle = 0x1A4;
        public const int GoalkeeperShirtStyle = 0x1A5;
        public const int ShirtBackType = 0x1A7;
        public const int GoalkeeperShirtBackType = 0x1A8;
        public const int Xg = 0x60;
        public const int OpenPlayXa = 0x70; // float; paired with PlayerStats.OpenPlayXa
        public const int PossessionTime = 0x7C;
        public const int Unknown84 = 0x84;
        public const int Crosses = 0xD4;
        public const int CrossesCompleted = 0xD6;
        public const int Passes = 0xD8;
        public const int PassesCompleted = 0xDA;
        public const int Clearances = 0xDC; // i16
        public const int TacklesAttempted = 0xDE;
        public const int TacklesWon = 0xE0;
        public const int Aerials = 0xE4;
        public const int AerialsWon = 0xE6;
        public const int AerialsLost = 0xE8; // i16
        public const int Interceptions = 0xEA; // i16
        // Distance classes, paired with PlayerStats +0xC2..+0xC7.
        public const int ShortPassesAttempted = 0x124; // i16
        public const int ShortPassesCompleted = 0x126; // i16
        public const int MediumPassesAttempted = 0x128; // i16
        public const int MediumPassesCompleted = 0x12A; // i16
        public const int LongPassesAttempted = 0x12C; // i16
        public const int LongPassesCompleted = 0x12E; // i16
        public const int SwitchesAttempted = 0x130; // i16; separate subset of passes
        public const int SwitchesCompleted = 0x132; // i16
        public const int PressesAttempted = 0x134; // i16
        public const int PressesWon = 0x136; // i16
        public const int FlaggedClearances = 0x13C; // i16; raw clearances with flag 0x1000
        public const int ProgressivePasses = 0x142;
        public const int LongShots = 0x15B; // u8; distance > context threshold (18.3 m)
        public const int BlocksAllTypes = 0x15F; // u8; broader than shot blocks
        public const int Goals = 0x160;
        public const int PenaltyAttempts = 0x163; // u8
        public const int Penalties = 0x164; // u8
        public const int Shots = 0x16F;
        public const int ShotsOnTarget = 0x170;
        public const int FirstHalfShots = 0x171;
        public const int SecondHalfShots = 0x172;
        public const int ExtraTimeFirstHalfShotsCandidate = 0x173;
        public const int ExtraTimeSecondHalfShotsCandidate = 0x174;
        public const int BlockedShots = 0x175;
        public const int ClearCutChances = 0x176;
        public const int HalfChances = 0x177; // u8; raw23/result22, Momentum type 36
        public const int HitWoodwork = 0x17A; // u8
        public const int OwnGoals = 0x17C; // u8; goals scored into own net
        public const int SavesHeld = 0x17E; // u8
        public const int SavesParried = 0x17F; // u8
        public const int SavesTipped = 0x180; // u8
        public const int PenaltiesFaced = 0x181; // u8
        public const int PenaltiesSavedByOpponent = 0x182; // u8; counted on the shooting team
        // Native pass writer classifies the event's longitudinal
        // origin into thirds. Attempts include both successful and failed passes.
        public const int PassesDefensiveThird = 0x184; // i16
        public const int PassesMiddleThird = 0x186; // i16
        public const int FinalThirdPasses = 0x188; // i16
        public const int PassesCompletedDefensiveThird = 0x18A; // i16
        public const int PassesCompletedMiddleThird = 0x18C; // i16
        public const int PassesCompletedAttackingThird = 0x18E; // i16
        public const int DefensiveBlocks = 0x19C; // u8; shot blocks, paired with PlayerStats +0xA0
        public const int Corners = 0x19D;
        public const int FreeKicks = 0x19E; // u8; both defensive and attacking free kicks
        public const int ThrowIns = 0x19F; // u8
        public const int Fouls = 0x1A0;
        public const int Offsides = 0x1A1;
        public const int YellowCards = 0x1A2;
        public const int RedCards = 0x1A3;
        // Six longitudinal zones, ordered own goal -> opponent goal.
        // Getter selects the zone; event writers add
        // tackles attempted, interceptions, clearances (both variants), fouls
        // and blocks of passes/crosses/shots.
        public const int DefensiveActionsZone0 = 0x208; // i32
        public const int DefensiveActionsZone1 = 0x20C; // i32
        public const int DefensiveActionsZone2 = 0x210; // i32
        public const int DefensiveActionsZone3 = 0x214; // i32
        public const int DefensiveActionsZone4 = 0x218; // i32
        public const int DefensiveActionsZone5 = 0x21C; // i32
        // Same six-zone ordering as DefensiveActionsZone0..5; totals are sums.
        public const int PossessionWonZone0 = 0x220; // i32
        public const int PossessionWonZone1 = 0x224; // i32
        public const int PossessionWonZone2 = 0x228; // i32
        public const int PossessionWonZone3 = 0x22C; // i32
        public const int PossessionWonZone4 = 0x230; // i32
        public const int PossessionWonZone5 = 0x234; // i32
        public const int PossessionLostZone0 = 0x238; // i32
        public const int PossessionLostZone1 = 0x23C; // i32
        public const int PossessionLostZone2 = 0x240; // i32
        public const int PossessionLostZone3 = 0x244; // i32
        public const int PossessionLostZone4 = 0x248; // i32
        public const int PossessionLostZone5 = 0x24C; // i32
        public const int PlayerStatsTable = 0x250; // pointer to PlayerStats* array
    }

    public static class MatchPlayer
    {
        public const int OppositionPositionKey = 0x1270;
        public const int TacticalRosterSlot = 0x23B3;
        public const int TacticalFormationSlot = 0x23DD;
        public const int Person = 0x28;
        // Pointer to an inline FM UTF-8 string instance. The byte length is at
        // +0x0 and zero-terminated text begins at +0x4.
        public const int ShirtName = 0x38;
        // Per-tick movement position; +0x80/+0x84 can hold a sparse path anchor.
        public const int PositionXAlt = 0x80;
        public const int PositionYAlt = 0x84;
        public const int PositionX = 0x140;
        public const int PositionY = 0x144;
        public const int Match = 0x160;
        public const int PositionHistory = 0x170;
        public const int UnknownFloatArray = 0x180;
        public const int TimerStartTick = 0x200;
        public const int TimerEndTick = 0x208;
        public const int RatingContext288 = 0x288;
        public const int RatingContext290 = 0x290;
        public const int RatingContext298 = 0x298;
        public const int MatchTick = 0x2B4;
        public const int ShirtNumber = 0x122C;
        public const int InPossessionPosition = 0x1300;
        public const int InPossessionRoleDuty = 0x1340;
        public const int OutOfPossessionPosition = 0x1390;
        public const int OutOfPossessionRoleDuty = 0x13D0;
        public const int Stats = 0x1E10;
        // Match UI inputs, distinct from ActualPlayer profile fields.
        public const int Condition = 0x2204; // int32; UI integer percentage = raw / 10000
        public const int Sharpness = 0x1220; // int16; verified UI Sharpness getter, raw / 100 (truncate)
        public const int Morale = 0x1233; // int8; verified UI getter clamps signed value to 1..20
        public const int RatingEventsBegin = 0x2038;
        public const int RatingEventsEnd = 0x2040;
        public const int CategoryHistoryBegin = 0x2050;
        public const int CategoryHistoryEnd = 0x2058;
        public const int SpecialW2C = 0x207D;
        public const int SpecialW2E = 0x207E;
        public const int SpecialW2D = 0x207F;
        public const int InternalW25 = 0x214C;
        public const int InternalW24 = 0x21D8;
        public const int RawInternalRating = 0x22E8;
        public const int SpecialW2F = 0x23D6;
        public const int SpecialW30 = 0x23D7;
        public const int SpecialW31 = 0x23D8;
    }

    public static class RatingContext
    {
        // Raw team-context inputs used by the W04/W05 event-reward branch.
        // Their football semantics and the exact mode-dependent expression are
        // still candidates, so retain the original bytes without relabelling.
        public const int EventAdjustmentCandidate = 0x122;
        public const int SpecialCondition = 0x731;
        public const int EventCounterCandidate = 0x732;
        public const int MatchBackgroundInput = 0x34B4;
    }

    public static class RatingEvent
    {
        public const int Size = 0x10;
        // Native rating scoring consumes these same 16 raw bytes.
        // Context and Flag remain raw inputs; their full football semantics
        // are not inferred from the field locations.
        public const int CategoryMask = 0x00; // uint64
        public const int Tick = 0x08; // int32, not an overlapping uint64 timestamp
        public const int Type = 0x0C; // byte
        public const int Context = 0x0D; // byte
        public const int Flag = 0x0E; // byte
    }

    public static class RatingCategoryHistory
    {
        public const int Size = 0x28;
        public const int EncodedCategory = 0x00; // uint16
        public const int Duration = 0x20; // int32, ticks
        public const ushort ExcludedMask = 0x2000;
    }

    public static class PositionHistory
    {
        public const int PositionX = 0x0;
        public const int PositionY = 0x4;
        public const int PositionZ = 0x8; //unconfirmed
        public const int Flags = 0xC; //unconfirmed
        public const int Speed = 0x10; //speed
        public const int Angle = 0x14; // u16; (PositionX=0, PositionY=1)=0, clockwise+
    }

    public static class Person
    {
        public const int ActualPlayerDelta = -0x288;
        public const int DatabaseIndex = 0x08;
        // The low 23 bits encode the record index; all ones denotes an invalid record.
        public const int InvalidPackedDatabaseIndex = 0x7FFFFF;
        public const int Uid = 0x0C;
        // Legacy candidates: neither a gender bit/mask nor its encoding has
        // been verified for FM27. Do not infer gender from these raw bytes.
        public const int FemaleBit = 0x10;
        public const int Gender = 0x19;
        public const int FirstName = 0x50;
        public const int SecondName = 0x58;
        public const int CommonName = 0x60;
        public const int Nation = 0x68;
        public const int City = 0x80;
        // uint32 FM date: year = raw >> 16, one-based day-of-year = raw & 0x1FF.
        public const int DateOfBirth = 0x88;
        public const int FullContract = 0xA8;

        // 64-bit player-trait bitfield spanning Person + 0xC0 through Person + 0xC7.
        public const int Traits = 0xC0;
        // Bit 0 (+0xC0 bit 0, mask 0x01): Runs With Ball Down Left
        public const ulong RunsWithBallDownLeft = 1UL << 0;
        // Bit 1 (+0xC0 bit 1, mask 0x02): Runs With Ball Down Right
        public const ulong RunsWithBallDownRight = 1UL << 1;
        // Bit 2 (+0xC0 bit 2, mask 0x04): Runs With Ball Down Center
        public const ulong RunsWithBallDownCenter = 1UL << 2;
        // Bit 3 (+0xC0 bit 3, mask 0x08): Gets Into Opposition Area
        public const ulong GetsIntoOppositionArea = 1UL << 3;
        // Bit 4 (+0xC0 bit 4, mask 0x10): Moves Into Channels
        public const ulong MovesIntoChannels = 1UL << 4;
        // Bit 5 (+0xC0 bit 5, mask 0x20): Gets Forward Whenever Possible
        public const ulong GetsForwardWheneverPossible = 1UL << 5;
        // Bit 6 (+0xC0 bit 6, mask 0x40): Plays Short Simple Passes
        public const ulong PlaysShortSimplePasses = 1UL << 6;
        // Bit 7 (+0xC0 bit 7, mask 0x80): Tries Killer Balls Often
        public const ulong TriesKillerBallsOften = 1UL << 7;
        // Bit 8 (+0xC1 bit 0, mask 0x01): Shoots From Distance
        public const ulong ShootsFromDistance = 1UL << 8;
        // Bit 9 (+0xC1 bit 1, mask 0x02): Shoots With Power
        public const ulong ShootsWithPower = 1UL << 9;
        // Bit 10 (+0xC1 bit 2, mask 0x04): Places Shots
        public const ulong PlacesShots = 1UL << 10;
        // Bit 11 (+0xC1 bit 3, mask 0x08): Curls Ball
        public const ulong CurlsBall = 1UL << 11;
        // Bit 12 (+0xC1 bit 4, mask 0x10): Likes To Round Keeper
        public const ulong LikesToRoundKeeper = 1UL << 12;
        // Bit 13 (+0xC1 bit 5, mask 0x20): Likes To Try To Break Offside Trap
        public const ulong LikesToTryToBreakOffsideTrap = 1UL << 13;
        // Bit 14 (+0xC1 bit 6, mask 0x40): Uses Outside Of Foot
        public const ulong UsesOutsideOfFoot = 1UL << 14;
        // Bit 15 (+0xC1 bit 7, mask 0x80): Marks Opponent Tightly
        public const ulong MarksOpponentTightly = 1UL << 15;
        // Bit 16 (+0xC2 bit 0, mask 0x01): Winds Up Opponents
        public const ulong WindsUpOpponents = 1UL << 16;
        // Bit 17 (+0xC2 bit 1, mask 0x02): Argues With Officials
        public const ulong ArguesWithOfficials = 1UL << 17;
        // Bit 18 (+0xC2 bit 2, mask 0x04): Plays With Back To Goal
        public const ulong PlaysWithBackToGoal = 1UL << 18;
        // Bit 19 (+0xC2 bit 3, mask 0x08): Comes Deep To Get Ball
        public const ulong ComesDeepToGetBall = 1UL << 19;
        // Bit 20 (+0xC2 bit 4, mask 0x10): Plays One-Twos
        public const ulong PlaysOneTwos = 1UL << 20;
        // Bit 21 (+0xC2 bit 5, mask 0x20): Likes To Lob Keeper
        public const ulong LikesToLobKeeper = 1UL << 21;
        // Bit 22 (+0xC2 bit 6, mask 0x40): Dictates Tempo
        public const ulong DictatesTempo = 1UL << 22;
        // Bit 23 (+0xC2 bit 7, mask 0x80): Attempts Overhead Kicks
        public const ulong AttemptsOverheadKicks = 1UL << 23;
        // Bit 24 (+0xC3 bit 0, mask 0x01): Looks For Pass Rather Than Attempting To Score
        public const ulong LooksForPassRatherThanAttemptingToScore = 1UL << 24;
        // Bit 25 (+0xC3 bit 1, mask 0x02): Plays No Through Balls
        public const ulong PlaysNoThroughBalls = 1UL << 25;
        // Bit 26 (+0xC3 bit 2, mask 0x04): Stops Play
        public const ulong StopsPlay = 1UL << 26;
        // Bit 27 (+0xC3 bit 3, mask 0x08): Knocks Ball Past Opponent
        public const ulong KnocksBallPastOpponent = 1UL << 27;
        // Bit 28 (+0xC3 bit 4, mask 0x10): Moves Ball To Right Foot Before Dribble Attempt
        public const ulong MovesBallToRightFootBeforeDribbleAttempt = 1UL << 28;
        // Bit 29 (+0xC3 bit 5, mask 0x20): Moves Ball To Left Foot Before Dribble Attempt
        public const ulong MovesBallToLeftFootBeforeDribbleAttempt = 1UL << 29;
        // Bit 30 (+0xC3 bit 6, mask 0x40): Dwells On Ball
        public const ulong DwellsOnBall = 1UL << 30;
        // Bit 31 (+0xC3 bit 7, mask 0x80): Arrives Late In Opponents' Area
        public const ulong ArrivesLateInOpponentsArea = 1UL << 31;
        // Bit 32 (+0xC4 bit 0, mask 0x01): Tries To Play Way Out Of Trouble
        public const ulong TriesToPlayWayOutOfTrouble = 1UL << 32;
        // Bit 33 (+0xC4 bit 1, mask 0x02): Stays Back At All Times
        public const ulong StaysBackAtAllTimes = 1UL << 33;
        // Bit 34 (+0xC4 bit 2, mask 0x04): Avoids Using Weaker Foot
        public const ulong AvoidsUsingWeakerFoot = 1UL << 34;
        // Bit 35 (+0xC4 bit 3, mask 0x08): Tries Tricks
        public const ulong TriesTricks = 1UL << 35;
        // Bit 36 (+0xC4 bit 4, mask 0x10): Tries Long Range Free Kicks
        public const ulong TriesLongRangeFreeKicks = 1UL << 36;
        // Bit 37 (+0xC4 bit 5, mask 0x20): Dives Into Tackles
        public const ulong DivesIntoTackles = 1UL << 37;
        // Bit 38 (+0xC4 bit 6, mask 0x40): Does Not Dive Into Tackles
        public const ulong DoesNotDiveIntoTackles = 1UL << 38;
        // Bit 39 (+0xC4 bit 7, mask 0x80): Cuts Inside From Both Wings
        public const ulong CutsInsideFromBothWings = 1UL << 39;
        // Bit 40 (+0xC5 bit 0, mask 0x01): Hugs Line
        public const ulong HugsLine = 1UL << 40;
        // Bit 41 (+0xC5 bit 1, mask 0x02): Gets Crowd Going
        public const ulong GetsCrowdGoing = 1UL << 41;
        // Bit 42 (+0xC5 bit 2, mask 0x04): Tries First Time Shots
        public const ulong TriesFirstTimeShots = 1UL << 42;
        // Bit 43 (+0xC5 bit 3, mask 0x08): Tries Long Range Passes
        public const ulong TriesLongRangePasses = 1UL << 43;
        // Bit 44 (+0xC5 bit 4, mask 0x10): Likes Ball Played Into Feet
        public const ulong LikesBallPlayedIntoFeet = 1UL << 44;
        // Bit 45 (+0xC5 bit 5, mask 0x20): Hits Free Kick With Power
        public const ulong HitsFreeKickWithPower = 1UL << 45;
        // Bit 46 (+0xC5 bit 6, mask 0x40): Likes To Beat Man Repeatedly
        public const ulong LikesToBeatManRepeatedly = 1UL << 46;
        // Bit 47 (+0xC5 bit 7, mask 0x80): Likes To Switch Ball To Other Flank
        public const ulong LikesToSwitchBallToOtherFlank = 1UL << 47;
        // Bit 48 (+0xC6 bit 0, mask 0x01): Unknown / undefined
        public const ulong UnknownTraitBit48 = 1UL << 48;
        // Bit 49 (+0xC6 bit 1, mask 0x02): Unknown / undefined
        public const ulong UnknownTraitBit49 = 1UL << 49;
        // Bit 50 (+0xC6 bit 2, mask 0x04): Possesses Long Flat Throw
        public const ulong PossessesLongFlatThrow = 1UL << 50;
        // Bit 51 (+0xC6 bit 3, mask 0x08): Runs With Ball Often
        public const ulong RunsWithBallOften = 1UL << 51;
        // Bit 52 (+0xC6 bit 4, mask 0x10): Runs With Ball Rarely
        public const ulong RunsWithBallRarely = 1UL << 52;
        // Bit 53 (+0xC6 bit 5, mask 0x20): Unknown / undefined
        public const ulong UnknownTraitBit53 = 1UL << 53;
        // Bit 54 (+0xC6 bit 6, mask 0x40): Does Not Move Into Channels
        public const ulong DoesNotMoveIntoChannels = 1UL << 54;
        // Bit 55 (+0xC6 bit 7, mask 0x80): Uses Long Throw To Start Counter Attacks
        public const ulong UsesLongThrowToStartCounterAttacks = 1UL << 55;
        // Bit 56 (+0xC7 bit 0, mask 0x01): Refrains From Taking Long Shots
        public const ulong RefrainsFromTakingLongShots = 1UL << 56;
        // Bit 57 (+0xC7 bit 1, mask 0x02): Cuts Inside From Left Wing
        public const ulong CutsInsideFromLeftWing = 1UL << 57;
        // Bit 58 (+0xC7 bit 2, mask 0x04): Cuts Inside From Right Wing
        public const ulong CutsInsideFromRightWing = 1UL << 58;
        // Bit 59 (+0xC7 bit 3, mask 0x08): Crosses Early
        public const ulong CrossesEarly = 1UL << 59;
        // Bit 60 (+0xC7 bit 4, mask 0x10): Brings Ball Out Of Defense
        public const ulong BringsBallOutOfDefense = 1UL << 60;
        // Bit 61 (+0xC7 bit 5, mask 0x20): Unknown / undefined
        public const ulong UnknownTraitBit61 = 1UL << 61;
        // Bit 62 (+0xC7 bit 6, mask 0x40): Unknown / undefined
        public const ulong UnknownTraitBit62 = 1UL << 62;
        // Bit 63 (+0xC7 bit 7, mask 0x80): Plays Ball With Feet
        public const ulong PlaysBallWithFeet = 1UL << 63;

        public const int InternationalApps = 0x134;  //byte
        public const int InternationalGoals = 0x136; //byte
        public const int YouthApps = 0x138;          //byte
        public const int YouthGoals = 0x13A;         //byte
    }

    public static class Nation
    {
        public const int Uid = 0x0C;
        public const int NationName = 0x18;
        public const int NationalityName = 0x30;
    }

    public static class FullContract
    {
        public const int WeeklyWage = 0x20;
        public const int Expiry = 0x48;
        public const int StatusFlags = 0x57;
        public const int SquadNumber = 0x5D;
    }

    public static class Name
    {
        public const int CharacterBuffer = 0x0;
        public const int Text = 0x4;
        public const int MaxLength = 64;
    }

    public static class ActualPlayer
    {
        // +0x08 is the MSVC vbptr, not a player ID; use Person.Uid.
        // Its upper 32 bits at +0x0C are not a separate identity field.
        public const int SeasonStats = 0x108;
        public const int PositionGk = 0x150;
        public const int Crossing = 0x15F;
        public const int Dribbling = 0x160;
        public const int Finishing = 0x161;
        public const int Heading = 0x162;
        public const int LongShots = 0x163;
        public const int Marking = 0x164;
        public const int OffTheBall = 0x165;
        public const int Passing = 0x166;
        public const int PenaltyTaking = 0x167;
        public const int Tackling = 0x168;
        public const int Vision = 0x169;
        public const int Handling = 0x16A;
        public const int AerialReach = 0x16B;
        public const int CommandOfArea = 0x16C;
        public const int Communication = 0x16D;
        public const int Kicking = 0x16E;
        public const int Throwing = 0x16F;
        public const int Anticipation = 0x170;
        public const int Decisions = 0x171;
        public const int OneOnOnes = 0x172;
        public const int Positioning = 0x173;
        public const int Reflexes = 0x174;
        public const int FirstTouch = 0x175;
        public const int Technique = 0x176;
        public const int LeftFoot = 0x177;
        public const int RightFoot = 0x178;
        public const int Flair = 0x179;
        public const int Corners = 0x17A;
        public const int Teamwork = 0x17B;
        public const int WorkRate = 0x17C;
        public const int LongThrows = 0x17D;
        public const int Eccentricity = 0x17E;
        public const int RushingOut = 0x17F;
        public const int Punching = 0x180;
        public const int Acceleration = 0x181;
        public const int FreeKicks = 0x182;
        public const int Strength = 0x183;
        public const int Stamina = 0x184;
        public const int Pace = 0x185;
        public const int JumpingReach = 0x186;
        public const int Leadership = 0x187;
        public const int Balance = 0x189;
        public const int Bravery = 0x18A;
        public const int Aggression = 0x18C;
        public const int Agility = 0x18D;
        public const int NaturalFitness = 0x191;
        public const int Determination = 0x192;
        public const int Composure = 0x193;
        public const int Concentration = 0x194;
        public const int Height = 0x22E;
        // 1 Ectomorph 2 Ecto-Mesomorph 3 Mesomorph 4 Meso-Endomorph 5 Endomorph
        public const int BodyType = 0x230;
        public const int GuideValueGbp = 0x234; //u32
        public const int TransferValue = 0x238; //u32
        public const int MatchSharpness = 0x258; //u16, init
        public const int Fatigue = 0x25A; //u16, init
        public const int Condition = 0x25C; //u16, init
        public const int CurrentReputation = 0x260;
        public const int CurrentAbility = 0x264;
        public const int PotentialAbility = 0x266;
        public const int Morale = 0x26C; //u8
    }

    public static class SeasonStats
    {
        // FM27 pointer/aggregation samples support this layout; category labels
        // and every counter still need independent player-profile UI checks.
        // Each field points to a SeasonStatsSlot object.
        public const int Friendly = 0x20;
        public const int League = 0x28;
        public const int Cup = 0x30;
        public const int OtherCompetition = 0x38;
        public const int International = 0x40;
        // Club Total = League + Cup + OtherCompetition.
        public const int ClubTotal = 0x48;
        public const int Unknown = 0x50;
        public const int InternationalTotal = 0x58;
    }

    public static class SeasonStatsSlot
    {
        // Native scope-slot allocation in steam-26797085 is 0x20 bytes.
        public const int Size = 0x20;
        public const int DetailedStats = 0x00; // ptr to SeasonDetailedStats
        public const int RatingSumTimes10 = 0x08; // u16
        public const int Minutes = 0x0A; // u16
        public const int Starts = 0x0C; // u8, 
        public const int SubstituteAppearances = 0x0D; // u8, 
        public const int Appearances = 0x0E; // u8; appearances qualifying for a rating
        public const int Goals = 0x0F; // u8, 
        public const int Assists = 0x10; // u8, 
        public const int GoalsConceded = 0x11; // u8, goalkeeper
        public const int PenaltyAttempts = 0x12; // u8, 
        public const int PenaltiesScored = 0x13; // u8, 
        public const int PlayerOfMatchAwards = 0x14; // u8, 
        public const int RedCards = 0x15; // u8, 
        public const int YellowCards = 0x16; // u8, 
        public const int CleanSheets = 0x17; // u8, 
        // +0x18 has a native stat-ID 0x51 accessor, but its meaning and match
        // writer remain unconfirmed. Do not treat +0x18..+0x1F as new counters.
    }

    public static class SeasonDetailedStats
    {
        // Post-match settlement: steam-26797085 FUN_1837cff60 -> FUN_1830bd4f0.
        // Stat IDs 0x00..0x43 address 68 two-byte words. Some words are
        // reused for goalkeeper/outfield statistics; aliases require that role.
        public const int Size = 0x88;
        public const int TeamGoals = 0x00; // u16
        public const int TeamGoalsConceded = 0x02; // u16
        public const int Wins = 0x04; // u16
        public const int Losses = 0x06; // u16
        public const int PassesAttempted = 0x08; // u16
        public const int PassesCompleted = 0x0A; // u16
        public const int TacklesAttempted = 0x0C; // u16; outfield
        public const int PenaltiesFaced = 0x0C; // u16; goalkeeper, PlayerStats +0xA1
        public const int TacklesWon = 0x0E; // u16; outfield
        public const int PenaltiesSaved = 0x0E; // u16; goalkeeper, PlayerStats +0xA2
        public const int AerialsAttempted = 0x10; // u16; outfield
        public const int SavesHeld = 0x10; // u16; goalkeeper, PlayerStats +0x9D
        public const int AerialsWon = 0x12; // u16; outfield
        public const int SavesParried = 0x12; // u16; goalkeeper, PlayerStats +0x9E
        public const int Dribbles = 0x14; // u16
        public const int Fouls = 0x16; // u16
        public const int Fouled = 0x18; // u16
        public const int Shots = 0x1A; // u16
        public const int ShotsOnTarget = 0x1C; // u16
        public const int ExpectedGoalsFacedTimes100 = 0x26; // u16; rounded PlayerStats.XgFaced * 100 per match
        public const int ErrorsLeadingToGoal = 0x28; // u16
        public const int DistanceKmTimes10 = 0x2E; // u16
        public const int Offsides = 0x30; // u16
        // +0x32/+0x34 hold cross subtypes for outfield players, goalkeeper
        // saves/xGOT faced for keepers.
        public const int SavesTipped = 0x32; // u16; goalkeeper, PlayerStats +0x9F
        public const int ExpectedGoalsOnTargetFacedTimes100 = 0x34; // u16; goalkeeper, rounded PlayerStats +0x30 * 100
        public const int KeyPasses = 0x36; // u16
        public const int KeyTackles = 0x38; // u16
        public const int KeyHeaders = 0x3A; // u16; PlayerStats +0xD2
        public const int Interceptions = 0x3C; // u16
        public const int ChancesCreated = 0x3E; // u16
        public const int Blocks = 0x40; // u16; outfield, PlayerStats.BlocksAllTypes +0xDE
        public const int ShotsFaced = 0x40; // u16; goalkeeper, PlayerStats +0xE1
        public const int DirectFreeKickGoals = 0x42; // u16; PlayerStats +0xE2
        public const int PossessionLost = 0x44; // u16
        public const int PossessionWon = 0x46; // u16
        public const int ExpectedGoalsTimes100 = 0x48; // u16
        public const int ExpectedAssistsTimes100 = 0x4A; // u16
        public const int Clearances = 0x4C; // u16
        public const int SecondYellowCards = 0x4E; // u16; PlayerStats.YellowCards == 2 per match
        public const int FreeKickShots = 0x50; // u16; PlayerStats +0xF8
        public const int GoalsOutsideBox = 0x52; // u16
        public const int OpenPlayCrossesAttempted = 0x5A; // u16
        public const int ShotsOutsideBox = 0x5C; // u16
        public const int GoalsPreventedTimes100 = 0x5E; // i16; rounded (PlayerStats.XgFaced - GoalsConceded) * 100 per match
        public const int Sprints = 0x60; // u16
        public const int ProgressivePasses = 0x64; // u16
        public const int PressesAttempted = 0x66; // u16
        public const int PressesWon = 0x68; // u16
        public const int OpenPlayKeyPasses = 0x6A; // u16
        public const int NonPenaltyExpectedGoalsTimes100 = 0x6C; // u16
        public const int GoalsMinusExpectedGoalsTimes100 = 0x6E; // i16; rounded (PlayerStats.Goals - Xg) * 100 per match
        public const int CrossesAttempted = 0x70; // u16
        public const int CrossesCompleted = 0x72; // u16
        public const int DefensiveBlocks = 0x74; // u16; PlayerStats +0xA0, distinct from Blocks
        public const int AerialsLost = 0x76; // u16
        public const int ShortPassesAttempted = 0x78; // u16; PlayerStats +0xC2
        public const int ShortPassesCompleted = 0x7A; // u16; PlayerStats +0xC3
        public const int MediumPassesAttempted = 0x7C; // u16; PlayerStats +0xC4
        public const int MediumPassesCompleted = 0x7E; // u16; PlayerStats +0xC5
        public const int LongPassesAttempted = 0x80; // u16; PlayerStats +0xC6
        public const int LongPassesCompleted = 0x82; // u16; PlayerStats +0xC7
        public const int SwitchesAttempted = 0x84; // u16; PlayerStats +0xC8
        public const int SwitchesCompleted = 0x86; // u16; PlayerStats +0xC9
    }

    public static class Tactics
    {
        public const int FormationSlotCount = 11;
        public const int PersonalOppositionCount = 26;
        public const int PersonalOppositionRecordSize = 3;
        public const int PositionOppositionCapacity = 25;

        public static class Context
        {
            public const int ProcessingConfiguration = 0x1808;
            public const int CommandConfiguration = 0x2758;
            public const int PersonalOpposition = 0x16E8;
            public const int PositionOppositionCount = 0x1738;
            public const int PositionOppositionEntries = 0x173C;
            // Applied team and individual tweaks. Inline Tactics.Vector header.
            // Statically verified on Steam 27154886 and 27314995; see docs/TacticalTweak.md.
            public const int ActiveTweaks = 0x2F00;
        }

        public static class TacticalTweak
        {
            public const int Size = 0x48;
            public const int Id = 0x00; // u8; 0..20, 0xFF=invalid
            // u8; 0xFF for team scope. The individual consumer uses this as a player-table index.
            public const int TargetSelectionIndex = 0x01;
            public const int Axis = 0x08; // u8; 0=team, 1=individual
            public const int AbsoluteOverrides = 0x10; // inline vector of 2-byte pairs
            public const int ShiftOverrides = 0x28; // inline vector of 2-byte pairs
            public const int AdditionalStateUnconfirmed = 0x40; // u8; preserve raw value
        }

        public static class TweakAbsoluteOverride
        {
            public const int Size = 2;
            public const int Instruction = 0; // u8; translated native key
            public const int Value = 1; // u8; translated native value
        }

        public static class TweakShiftOverride
        {
            public const int Size = 2;
            public const int Instruction = 0; // u8; translated native key
            public const int Direction = 1; // u8; 0=up, 1=down
        }

        public static class Configuration
        {
            public const int Size = 0x7A8;
            public const int TeamInstructions = 0xE0;
            public const int TeamInstructionsSize = 16;
            public const int Name = 0xF8;
            public const int StyleKey = 0x100;
            public const int AdditionalState = 0x104;
            public const int Mentality = 0x105;
            public const int InPossession = 0x118;
            public const int OutOfPossession = 0x438;
            public const int InPossessionOverrides = 0x758;
            public const int OutOfPossessionOverrides = 0x768;
            public const int PhaseSlotMapping = 0x79C;
        }

        public static class Position
        {
            public const int Size = 0x48;
            public const int PositionMask = 0;
            public const int Auxiliary = 4;
            public const int Instructions = 8;
            public const int Flags = 0x20;
            public const int Applicability = 0x28;
            public const int RoleDuty = 0x40;
        }

        public static class RoleInstructions
        {
            public const int Size = 0x18;
            public const int RoleKey = 0;
            public const int Bits = 8;
            public const int MarkPosition = 0x10;
            public const int MarkPlayer = 0x14;
        }

        public static class Applicability
        {
            public const int Size = 0x10;
            public const int InstructionId = 0;
            public const int RoleMask = 8;
        }

        public static class OverrideTree
        {
            public const int Header = 0;
            public const int Count = 8;
            public const int HeaderSize = 0x20;
            public const int Root = 8;
            public const int NodeSize = 0x40;
            public const int Left = 0;
            public const int Right = 0x10;
            public const int Sentinel = 0x19;
            public const int PersonKey = 0x20;
            public const int Positions = 0x28;
        }

        public static class Vector
        {
            public const int Size = 24;
            public const int Begin = 0;
            public const int End = 8;
            public const int Capacity = 16;
        }

        public static class Text
        {
            public const int Length = 0;
            public const int Utf8 = 4;
        }

        public static class OppositionPosition
        {
            public const int Size = 8;
            public const int PositionKey = 0;
            public const int Instructions = 4;
        }
    }

    public static class PlayerStats
    {
        // Observed to repeat between different players, even within one team.
        // This is not a database identity; use MatchPlayer.Person -> Person.Uid.
        public const int NonUniqueMatchStatKey = 0x18;
        public const int Xg = 0x1C;
        public const int Npxg = 0x20;
        public const int Xa = 0x24;
        public const int OpenPlayXa = 0x28;
        public const int XgFaced = 0x2C; // float; opposing shots' original xG
        public const int XgOnTargetFaced = 0x30; // float
        public const int SubbedOnTick = 0x54; // i32; GAME_MATCH.Tick at entry, -1 if unset
        public const int LeftPitchTick = 0x58; // i32; departure/dismissal event tick, -1 if unset
        public const int StarterSubstituteFlag = 0x5C;
        public const int DistanceM = 0x68;
        public const int PositionMask = 0x74; // u32; UI Position
        public const int PositionsPlayedMask = 0x78; // u32; used to group match stats by position
        public const int RatingTimes100 = 0x86;
        // public const int TeamSideUnconfirmed = 0x87;
        // 255 health, 13 slight injury, 10 knee injury, 8 5w-6w injury, 11 foot injury
        // public const int InjuryStateOrSeverityCandidate = 0x88;
        // Legacy stats bytes, no longer sampled since archive 2.12. Condition can
        // include an upper-limit correction; sharpness rounds rather than truncates.
        // Retained for research/old archive interpretation; use MatchPlayer inputs.
        public const int OverallPhysicalCondition = 0x8D;
        public const int MatchSharpness = 0x8E;
        public const int Goals = 0x8F;
        public const int GoalsConceded = 0x90;
        public const int PenaltyAttempts = 0x91;
        public const int Penalties = 0x92;
        public const int OwnGoals = 0x93;
        public const int Shots = 0x94;
        public const int ShotsOnTarget = 0x95;
        public const int BlockedShotsUnconfirmed = 0x96;
        public const int LongShots = 0x97; // u8; distance > context threshold (18.3 m); distinct from +0xF7
        public const int ClearCutChances = 0x98;
        public const int HalfChances = 0x99; // u8
        public const int HitWoodwork = 0x9A;
        public const int TeamSelectionIndex = 0x9C; // u8; UI PlayerTeamSelectionIndex
        public const int SavesHeld = 0x9D;
        public const int SavesParried = 0x9E;
        public const int SavesTipped = 0x9F;
        public const int DefensiveBlocks = 0xA0;
        public const int PenaltiesFaced = 0xA1;
        public const int PenaltiesSaved = 0xA2;
        public const int Assists = 0xA3;
        public const int ChancesCreated = 0xA4;
        public const int Dribbles = 0xA5;
        public const int Fouls = 0xA7;
        public const int Fouled = 0xA8;
        public const int Offsides = 0xA9;
        public const int YellowCards = 0xAA;
        public const int RedCards = 0xAB;
        public const int SubbedOffMinute = 0xAE; // u8; native period-adjusted substitution minute
        public const int SubbedOnMinute = 0xB3; // u8; 0 for starters and unused substitutes
        public const int InjuredOffMinute = 0xB4; // u8; forced injury exit
        public const int YellowCardMinute = 0xB5; // u8; booking minute, distinct from dismissal
        public const int SentOffMinute = 0xB6; // u8; dismissal, including second yellow
        public const int Crosses = 0xB9;
        public const int CrossesCompleted = 0xBA;
        public const int Passes = 0xBE;
        public const int PassesCompleted = 0xBF;
        public const int KeyPasses = 0xC0;
        public const int OpenPlayKeyPasses = 0xC1;
        // UI short/medium/long distance classes; independent of +0xE8..+0xEE candidates.
        public const int ShortPassesAttempted = 0xC2; // u8, dsit<15
        public const int ShortPassesCompleted = 0xC3; // u8
        public const int MediumPassesAttempted = 0xC4; // u8, 15<=dist<=29
        public const int MediumPassesCompleted = 0xC5; // u8
        public const int LongPassesAttempted = 0xC6; // u8, dist>29
        public const int LongPassesCompleted = 0xC7; // u8
        public const int SwitchesAttempted = 0xC8; // u8, independent of C2,C4,C6
        public const int SwitchesCompleted = 0xC9; // u8
        // FM27 inserts eight bytes after +0xBD; retain candidate semantics
        // for fields whose football meaning was already unconfirmed.
        public const int TacklesAttempted = 0xCA;
        public const int TacklesWon = 0xCB;
        public const int KeyTackles = 0xCC;
        public const int Aerials = 0xCE;
        public const int AerialsWon = 0xCF;
        public const int AerialsLost = 0xD0;
        public const int KeyHeaders = 0xD2; // u8
        public const int Interceptions = 0xD3;
        public const int GoalMistakes = 0xD4;
        public const int TeamGoalsWhileOnPitch = 0xD5;
        public const int TeamConcededWhileOnPitch = 0xD6;
        public const int ThrowIns = 0xD7;
        public const int Corners = 0xD8;
        public const int DefensiveFreeKicks = 0xD9;
        public const int AttackingFreeKicks = 0xDA;
        public const int PossessionWon = 0xDB;
        public const int PossessionLost = 0xDC;
        public const int Clearances = 0xDD;
        // Native blocked-pass/cross/shot paths update this aggregate; shots
        // additionally increment DefensiveBlocks (+0xA0).
        public const int BlocksAllTypes = 0xDE; // u8
        public const int ShotsFaced = 0xE1;
        public const int DirectFreeKickGoals = 0xE2; // u8
        // Open-play trajectory groups; corners and free-kick crosses are excluded.
        // High crosses: E3/E5; low (including ground) crosses: E4/E6.
        public const int HighCrossesAttempted = 0xE3;
        public const int LowCrossesAttempted = 0xE4;
        public const int HighCrossesCompleted = 0xE5;
        public const int LowCrossesCompleted = 0xE6;
        // Legacy names: these are 16-bit trajectory-flag groups, NOT the UI
        // short/medium/long distance classes at +0xC2..+0xC7.
        // flags&0x218 must be zero; 0x800 -> EA/EE, else 0x400 -> E8/EC.
        public const int ShortPassesAttemptedCandidate = 0xE8;
        public const int LongPassesAttemptedCandidate = 0xEA;
        public const int ShortPassesCompletedCandidate = 0xEC;
        public const int LongPassesCompletedCandidate = 0xEE;
        public const int PressesAttempted = 0xF0;
        public const int PressesWon = 0xF1;
        public const int FlaggedClearances = 0xF4; // u8; separate from +0xDD
        public const int ProgressivePasses = 0xF5;
        public const int GoalsOutsideBox = 0xF6; // u8
        public const int ShotsOutsideBox = 0xF7;
        public const int FreeKickShots = 0xF8; // u8
        public const int Sprints = 0xF9;

        // Inclusive of the highest-address player stat above (a byte at +0xF9).
        public const int RatingInputReadableSize = 0xFA;
    }
}
