using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Memory;
using FMMatchLens.Plugin.Services;

internal sealed class LiveFixture : IDisposable
{
    private readonly DirectoryInfo _root = Directory.CreateTempSubdirectory("lens-api-");
    public readonly GameGraphicsResolver Graphics = new(null);
    public readonly MatchArchiveStore Store;
    public readonly RealtimeMatchTimeline Timeline;

    public LiveFixture(bool database = false, EnqueueScoutingCapture? captureScouting = null)
    {
        Store = new MatchArchiveStore(Path.Combine(_root.FullName, "matches"), enableSqliteDatabase: database,
            captureScouting: captureScouting);
        Timeline = new RealtimeMatchTimeline(Store, Graphics);
    }

    public static RawRealtimeTickFrame Raw(int tick, int count = 1)
    {
        var raw = new RawRealtimeTickFrame(0)
        {
            MatchAddress = 1, Tick = tick, DisplayTick = tick, Sequence = tick + 1000,
            HalfPitchWidth = 34, HalfPitchLength = 52.5f, PlayerCount = (byte)count,
            PossessionTeam = TeamSide.Home, BallHolderPlayerId = 42, BallXCentimeters = 125
        };
        for (var i = 0; i < count; i++)
            raw.Players[i] = default(PlayerTickData) with
            {
                Slot = i, PlayerId = 42 + i, Team = i == 0 ? TeamSide.Home : TeamSide.Away,
                X = i, Y = 3, Rating = 7.2f, IsBallHolder = i == 0, IsOnPitch = true
            };
        return raw;
    }

    public void Dispose()
    {
        Store.Dispose();
        Graphics.Dispose();
        _root.Delete(true);
    }
}
