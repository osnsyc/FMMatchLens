using System.Collections.ObjectModel;
using System.Text.Json.Serialization;

namespace FMMatchLens.Contracts;

public sealed record MatchMetadataSnapshot(string? MatchDate, CompetitionSnapshot? Competition,
    string? Stage, string? Round, string? Leg, uint? PlayerOfMatchUid, float? HalfPitchWidth, float? HalfPitchLength);

public sealed record CompetitionSnapshot(uint? Uid, string? Name, AssetReference? Logo,
    uint? PrimaryColour, uint? SecondaryColour, uint? TertiaryColour);

public sealed record ManagerSnapshot(uint? Uid, string? FirstName, string? SecondName, bool IsHumanControlled);

/// <summary>Colours are packed uint32 ARGB.</summary>
public sealed record TeamMetadataSnapshot(uint? ClubUid, uint? BackgroundColour, uint? ForegroundColour,
    uint? OutlineColour, AssetReference? Logo, ManagerSnapshot? Manager,
    uint? IconForegroundColor,
    uint? IconBackgroundColor,
    uint? ShirtBackgroundColor,
    uint? ShirtForegroundColor,
    uint? ShirtOutlineColor,
    uint? GoalkeeperShirtBackgroundColor,
    uint? GoalkeeperShirtForegroundColor,
    uint? GoalkeeperShirtOutlineColor,
    byte? ShirtStyle,
    byte? ShirtBackType,
    byte? GoalkeeperShirtStyle,
    byte? GoalkeeperShirtBackType,
    uint? ShirtNumberColor,
    uint? ShirtNumberOutlineColor,
    uint? GoalkeeperShirtNumberColor,
    uint? GoalkeeperShirtNumberOutlineColor);

public sealed record TacticalAssignmentSnapshot(uint PositionMask, string Position, ulong RoleDuty,
    string Role, string RoleAbbreviation, string? Duty);

/// <summary>Scouting bounds use the game's 1–20 scale. A received null represents a hidden bound.</summary>
public sealed record PlayerAttributeRange(int? Min, int? Max, bool LowerReceived, bool UpperReceived);

/// <summary>Session metadata, cached separately from per-tick statistics. Unavailable entries stay null.</summary>
public sealed class PlayerMetadataSnapshot
{
    public string? FirstName { get; }
    public string? SecondName { get; }
    public string? CommonName { get; }
    public string? ShirtName { get; }
    public int? SquadNumber { get; }
    public string? Position { get; }
    public AssetReference? Portrait { get; }
    public PlayerProfileSnapshot? Profile { get; }
    public PlayerAttributesSnapshot? Attributes { get; }
    public TacticalAssignmentSnapshot? InPossession { get; }
    public TacticalAssignmentSnapshot? OutOfPossession { get; }
    public IReadOnlyDictionary<string, int>? PositionFamiliarities { get; }
    public IReadOnlyDictionary<string, PlayerAttributeRange>? AttributeRanges { get; }
    /// <summary>The transfer value text displayed by the game for the current viewer.</summary>
    public string? TransferValueText { get; init; }
    /// <summary>The contractual wage text displayed by the game for the current viewer.</summary>
    public string? WeeklyWageText { get; init; }

    public PlayerMetadataSnapshot(string? firstName, string? secondName, string? commonName,
        string? shirtName, int? squadNumber, string? position, AssetReference? portrait,
        PlayerProfileSnapshot? profile, PlayerAttributesSnapshot? attributes,
        TacticalAssignmentSnapshot? inPossession, TacticalAssignmentSnapshot? outOfPossession,
        IReadOnlyDictionary<string, int>? positionFamiliarities)
        : this(firstName, secondName, commonName, shirtName, squadNumber, position, portrait, profile,
            attributes, inPossession, outOfPossession, positionFamiliarities, null)
    {
    }

    [JsonConstructor]
    public PlayerMetadataSnapshot(string? firstName, string? secondName, string? commonName,
        string? shirtName, int? squadNumber, string? position, AssetReference? portrait,
        PlayerProfileSnapshot? profile, PlayerAttributesSnapshot? attributes,
        TacticalAssignmentSnapshot? inPossession, TacticalAssignmentSnapshot? outOfPossession,
        IReadOnlyDictionary<string, int>? positionFamiliarities,
        IReadOnlyDictionary<string, PlayerAttributeRange>? attributeRanges)
    {
        FirstName = firstName; SecondName = secondName; CommonName = commonName;
        ShirtName = shirtName; SquadNumber = squadNumber; Position = position; Portrait = portrait;
        Profile = profile; Attributes = attributes; InPossession = inPossession; OutOfPossession = outOfPossession;
        PositionFamiliarities = positionFamiliarities is null ? null : Freeze(positionFamiliarities);
        AttributeRanges = attributeRanges is null ? null : new ReadOnlyDictionary<string, PlayerAttributeRange>(
            attributeRanges.ToDictionary(p => p.Key, p => p.Value, StringComparer.Ordinal));
    }

    internal static IReadOnlyDictionary<string, int> Freeze(IReadOnlyDictionary<string, int> source) =>
        new ReadOnlyDictionary<string, int>(source.ToDictionary(p => p.Key, p => p.Value, StringComparer.Ordinal));
}

/// <summary>Values retain captured 0..100 attribute units; absent/zero entries are omitted by the provider.</summary>
public sealed class PlayerAttributesSnapshot
{
    public IReadOnlyDictionary<string, int> Technical { get; }
    public IReadOnlyDictionary<string, int> Mental { get; }
    public IReadOnlyDictionary<string, int> Physical { get; }
    public IReadOnlyDictionary<string, int> Goalkeeping { get; }
    public ulong? Traits { get; }

    public PlayerAttributesSnapshot(IReadOnlyDictionary<string, int> technical,
        IReadOnlyDictionary<string, int> mental, IReadOnlyDictionary<string, int> physical,
        IReadOnlyDictionary<string, int> goalkeeping, ulong? traits)
    {
        Technical = PlayerMetadataSnapshot.Freeze(technical); Mental = PlayerMetadataSnapshot.Freeze(mental);
        Physical = PlayerMetadataSnapshot.Freeze(physical); Goalkeeping = PlayerMetadataSnapshot.Freeze(goalkeeping);
        Traits = traits;
    }
}

public sealed class EventTrajectorySnapshot
{
    public IReadOnlyList<Position3> Points { get; }
    public EventTrajectorySnapshot(IEnumerable<Position3> points) => Points = Array.AsReadOnly(points.ToArray());
}
