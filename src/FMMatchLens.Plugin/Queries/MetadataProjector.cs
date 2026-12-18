using System.Globalization;
using FMMatchLens.Contracts;
using FMMatchLens.Plugin.Domain;
using Side = FMMatchLens.Contracts.TeamSide;

namespace FMMatchLens.Plugin.Queries;

internal sealed partial class MatchView
{
    private static AssetReference? Asset(string entity, uint? uid, string? path) =>
        uid is > 0 ? new(entity, uid.Value, !string.IsNullOrWhiteSpace(path)) : null;

    private static MetadataSnapshot ProjectMetadata(RealtimeMatchMetadata metadata)
    {
        var players = new List<MetadataPlayerSnapshot>();
        foreach (var p in metadata.Players)
        {
            var attributes = p.Attributes is { } a ? new PlayerAttributesSnapshot(
                KnownAttributes(a.Technical), KnownAttributes(a.Mental), KnownAttributes(a.Physical),
                KnownAttributes(a.Goalkeeping), ulong.TryParse(a.Traits, NumberStyles.AllowHexSpecifier,
                    CultureInfo.InvariantCulture, out var traits) ? traits : null) : null;
            var details = new PlayerMetadataSnapshot(p.FirstName, p.SecondName, p.CommonName,
                p.ShirtName,
                p.SquadNumber, p.Position, Asset("person", p.Uid, p.PortraitPath),
                p.Profile is { } profile ? ProjectPlayerProfileSnapshot(profile) : null, attributes,
                Tactical(p.InPossession), Tactical(p.OutOfPossession), p.PositionFamiliarities, p.AttributeRanges)
            {
                TransferValueText = p.TransferValueText,
                WeeklyWageText = p.WeeklyWageText
            };
            players.Add(new(p.Slot, p.PlayerId, p.Uid is > 0 ? p.Uid : null, (Side)p.Team, p.DisplayName, p.ShirtNumber, details));
        }
        var competition = metadata.Competition is { } c
            ? new CompetitionSnapshot(c.Uid, c.Name, Asset("comp", c.Uid, c.LogoPath), c.PrimaryColour, c.SecondaryColour, c.TertiaryColour) : null;
        return new(new(metadata.MatchDate, competition, metadata.StageName, metadata.RoundName, metadata.LegName,
            metadata.PomUid == 0 ? null : metadata.PomUid, metadata.HalfPitchWidth, metadata.HalfPitchLength),
            new(Side.Home, metadata.Home.Uid, metadata.Home.Name, TeamMetadata(metadata.Home)),
            new(Side.Away, metadata.Away.Uid, metadata.Away.Name, TeamMetadata(metadata.Away)), players.AsReadOnly());
    }

    private static IReadOnlyDictionary<string, int> KnownAttributes(IReadOnlyDictionary<string, int> values) =>
        values.Where(p => p.Value is > 0 and <= 100).ToDictionary(p => p.Key, p => p.Value, StringComparer.Ordinal);

    private static TacticalAssignmentSnapshot? Tactical(PlayerTacticalAssignment? value) => value is { } v
        ? new(v.PositionMask, v.Position, v.RoleDuty, v.Role, v.RoleAbbreviation, v.Duty) : null;

    private static TeamMetadataSnapshot TeamMetadata(RealtimeTeamMetadata v) => new(v.ClubUid,
        v.BackgroundColour, v.ForegroundColour, v.OutlineColour, Asset("club", v.ClubUid, v.LogoPath),
        v.Manager is { } m ? new(m.Uid, m.FirstName, m.SecondName, m.IsHumanControlled) : null,
        v.IconForegroundColor,
        v.IconBackgroundColor,
        v.ShirtBackgroundColor,
        v.ShirtForegroundColor,
        v.ShirtOutlineColor,
        v.GoalkeeperShirtBackgroundColor,
        v.GoalkeeperShirtForegroundColor,
        v.GoalkeeperShirtOutlineColor,
        v.ShirtStyle,
        v.ShirtBackType,
        v.GoalkeeperShirtStyle,
        v.GoalkeeperShirtBackType,
        v.ShirtNumberColor,
        v.ShirtNumberOutlineColor,
        v.GoalkeeperShirtNumberColor,
        v.GoalkeeperShirtNumberOutlineColor);
}
