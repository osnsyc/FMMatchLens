using System.Text;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Domain;

namespace FMMatchLens.Plugin.Queries;

internal sealed partial class MatchView
{
    private static IReadOnlyList<T> Freeze<T>(IEnumerable<T> items) => Array.AsReadOnly(items.ToArray());

    internal static TacticsSnapshot ProjectTactics(TacticalSnapshot s) =>
        new(s.ObservedTick, s.CapturedUnixMilliseconds, ProjectTeam(s.Home), ProjectTeam(s.Away));

    private static TeamTactics ProjectTeam(TacticalTeamData t) =>
        new(t.Status, Config(t.Processing), Config(t.Command),
            t.PersonalOpposition == null ? null : Freeze(t.PersonalOpposition),
            t.PositionOpposition == null ? null : Freeze(t.PositionOpposition.Select(p =>
                new OppositionPosition(p.PositionKey, p.PackedInstructions))),
            Freeze(t.Players.Select(p => new TacticalPlayer(p.Slot, p.PlayerId, p.RosterSlot, p.TacticSlot, p.OppositionPositionKey))))
        {
            ActiveTweaks = t.ActiveTweaks is null ? null : Freeze(t.ActiveTweaks.Select(tweak => new TacticalTweak(
                tweak.Id, tweak.TargetSelectionIndex, tweak.Axis, tweak.AdditionalState,
                Freeze(tweak.AbsoluteOverrides.Select(i => new TweakInstruction(i.Instruction, i.Value))),
                Freeze(tweak.ShiftOverrides.Select(i => new TweakInstruction(i.Instruction, i.Value))),
                tweak.PlayerSlot))),
        };

    private static TacticConfiguration? Config(TacticalConfiguration? c) => c == null ? null :
        new(Freeze(c.TeamInstructions), c.StyleKey, c.NameUtf8 == null ? null : Encoding.UTF8.GetString(c.NameUtf8),
            c.AdditionalState, c.Mentality, Freeze(c.PhaseSlotMapping),
            Positions(c.InPossession), Positions(c.OutOfPossession),
            Overrides(c.InPossessionOverrides), Overrides(c.OutOfPossessionOverrides));

    private static IReadOnlyList<PersonalOverride>? Overrides(TacticalPersonalOverride[]? items) =>
        items == null ? null : Freeze(items.Select(o => new PersonalOverride(o.PersonKey, Positions(o.Positions))));

    private static IReadOnlyList<TacticPosition> Positions(TacticalPosition[] positions) =>
        Freeze(positions.Select(p => new TacticPosition(p.PositionMask, p.Auxiliary, p.Flags, p.RoleDuty,
            p.Instructions == null ? null : Freeze(p.Instructions.Select(i =>
                new RoleInstructions(i.RoleKey, i.Bits, i.MarkPosition, i.MarkPlayer))),
            p.Applicability == null ? null : Freeze(p.Applicability.Select(a =>
                new Applicability(a.InstructionId, a.RoleMask))))));
}
