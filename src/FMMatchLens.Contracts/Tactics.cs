namespace FMMatchLens.Contracts;

public sealed record TacticsSnapshot(int ObservedTick, long CapturedUnixMilliseconds,
    TeamTactics Home, TeamTactics Away);
public sealed record TeamTactics(string Status, TacticConfiguration? Processing, TacticConfiguration? Command,
    IReadOnlyList<byte>? PersonalOpposition, IReadOnlyList<OppositionPosition>? PositionOpposition,
    IReadOnlyList<TacticalPlayer> Players)
{
    public IReadOnlyList<TacticalTweak>? ActiveTweaks { get; init; }
}
public sealed record TacticalTweak(byte Id, byte TargetSelectionIndex, byte Axis, byte AdditionalState,
    IReadOnlyList<TweakInstruction> AbsoluteOverrides, IReadOnlyList<TweakInstruction> ShiftOverrides, int? PlayerSlot);
public readonly record struct TweakInstruction(byte Instruction, byte Value);
public sealed record TacticConfiguration(IReadOnlyList<byte> TeamInstructions, uint StyleKey, string? Name,
    byte AdditionalState, byte Mentality, IReadOnlyList<byte> PhaseSlotMapping,
    IReadOnlyList<TacticPosition> InPossession, IReadOnlyList<TacticPosition> OutOfPossession,
    IReadOnlyList<PersonalOverride>? InPossessionOverrides, IReadOnlyList<PersonalOverride>? OutOfPossessionOverrides);
public sealed record TacticPosition(uint PositionMask, byte Auxiliary, byte Flags, string RoleDuty,
    IReadOnlyList<RoleInstructions>? Instructions, IReadOnlyList<Applicability>? Applicability);
public sealed record RoleInstructions(string RoleKey, string Bits, uint MarkPosition, int MarkPlayer);
public sealed record Applicability(int InstructionId, string RoleMask);
public sealed record PersonalOverride(uint PersonKey, IReadOnlyList<TacticPosition> Positions);
public sealed record OppositionPosition(uint PositionKey, uint PackedInstructions);
public sealed record TacticalPlayer(int Slot, long PlayerId, int? RosterSlot, int? TacticSlot, uint? OppositionPositionKey);
