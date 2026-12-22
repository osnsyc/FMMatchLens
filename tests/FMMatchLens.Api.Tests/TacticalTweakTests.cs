using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Memory;
using FMMatchLens.Plugin.Services;
using Xunit;

public sealed class TacticalTweakTests
{
    [Fact]
    public void ArchivePreservesTweakChangesAcrossChunks()
    {
        const string matchId = "tactical-tweaks";
        var player = LiveFixture.Raw(1).Players[0];
        var team = new TacticalTeamData("partial", null, null, null, null,
            [new(player.Slot, player.PlayerId, null, null, null)]);
        var individual = new TacticalTweakState(14, 0, 1, 7, [new(8, 4)], [], player.Slot);
        var away = team with { ActiveTweaks = [new(0, 255, 0, 0, [], [new(2, 1)], null)], Players = [] };
        var applied = new TacticalSnapshot(1, 1000, team with { ActiveTweaks = [individual] }, away) { Revision = 1 };
        var same = applied with { Home = team with { ActiveTweaks = [individual with { AbsoluteOverrides = [new(8, 4)] }] } };
        Assert.True(TacticalSnapshotEquality.Same(applied, same));
        var changed = applied with
        {
            ObservedTick = 3, Revision = 2,
            Home = team with { ActiveTweaks = [individual with { AbsoluteOverrides = [new(8, 3)] }] },
        };
        Assert.False(TacticalSnapshotEquality.Same(applied, changed));
        var removed = changed with { ObservedTick = 5, Revision = 3, Home = team with { ActiveTweaks = [] } };
        var unavailable = removed with { ObservedTick = 6, Revision = 4, Home = team };
        Assert.False(TacticalSnapshotEquality.Same(removed, unavailable));
        TacticalSnapshot[] snapshots = [applied, applied, changed, changed, removed, unavailable];

        var path = Path.Combine(Path.GetTempPath(), $"lens-tweaks-{Guid.NewGuid():N}.fmlens");
        try
        {
            using (var writer = new ArchiveWriter(path, matchId, 1000, ArchiveWriteOptions.Default with { ChunkTicks = 3 }))
            {
                for (var i = 0; i < snapshots.Length; i++)
                {
                    var tick = i + 1;
                    writer.Append(new RealtimeTickFrame(tick, matchId, tick, tick, 1, 1000 + tick,
                        null, null, 0, 0, 0, 34, 52.5f, [], [], [], default, default, [player])
                    {
                        Tactics = snapshots[i],
                    });
                }
                writer.Complete(2000);
            }
            Assert.True(ArchiveReader.TryScan(path, 0, null, 1, int.MaxValue, true, out var scan, strict: true));
            Assert.Equal(6, scan.Frames.Count);
            for (var i = 0; i < snapshots.Length; i++)
                Assert.True(TacticalSnapshotEquality.Same(snapshots[i], scan.Frames[i].Tactics!));
            Assert.Same(scan.Frames[0].Tactics, scan.Frames[1].Tactics);
            Assert.Same(scan.Frames[0].Tactics!.Away.ActiveTweaks, scan.Frames[2].Tactics!.Away.ActiveTweaks);
            Assert.NotSame(scan.Frames[2].Tactics, scan.Frames[3].Tactics);
            Assert.Empty(scan.Frames[4].Tactics!.Home.ActiveTweaks!);
            Assert.Null(scan.Frames[5].Tactics!.Home.ActiveTweaks);
            if (Environment.GetEnvironmentVariable("FMML_TWEAK_FIXTURE") is { Length: > 0 } fixture)
            {
                var fixtures = JsonNode.Parse(File.ReadAllText(fixture))!.AsObject();
                fixtures["tacticalTweaks"] = new JsonObject
                {
                    ["body"] = Convert.ToBase64String(File.ReadAllBytes(path)),
                };
                File.WriteAllText(fixture, fixtures.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n");
            }
        }
        finally
        {
            File.Delete(path);
        }

        using var stream = new MemoryStream();
        using var output = new BinaryWriter(stream);
        ArchiveFrameCodec.WriteTactics(output, null, applied, true, new ArchiveTacticsBinaryCodec(false));
        stream.Position = 0;
        using var input = new BinaryReader(stream);
        var legacy = ArchiveFrameCodec.ReadTactics(input, null, true, new ArchiveTacticsBinaryCodec(false))!;
        Assert.Null(legacy.Home.ActiveTweaks);
        Assert.Null(legacy.Away.ActiveTweaks);
    }

    [Fact]
    public void TacticalSamplerReadsBothTeamsAtItsExistingCadence()
    {
        if (!OperatingSystem.IsWindows()) return;
        var allocations = new List<nint>();
        nint Allocate(int length)
        {
            var address = Marshal.AllocHGlobal(length);
            allocations.Add(address);
            Marshal.Copy(new byte[length], 0, address, length);
            return address;
        }

        try
        {
            var home = Allocate(0x640);
            var away = Allocate(0x640);
            var homeContext = Allocate(0x2F18);
            var awayContext = Allocate(0x2F18);
            var player = Allocate(0x2400);
            var records = Allocate(0x48);
            var pairs = Allocate(2);
            var shifts = Allocate(4);
            Marshal.WriteIntPtr(home, 0x638, homeContext);
            Marshal.WriteIntPtr(away, 0x638, awayContext);
            Marshal.WriteIntPtr(home, 0x138 + 4 * IntPtr.Size, player);
            var vector = homeContext + 0x2F00;
            WriteVector(vector, records, 0x48);
            Marshal.WriteByte(records, 0x00, 14);
            Marshal.WriteByte(records, 0x01, 4);
            Marshal.WriteByte(records, 0x08, 1);
            Marshal.WriteByte(records, 0x40, 17);
            WriteVector(records + 0x10, pairs, 2);
            Marshal.WriteByte(pairs, 0, 7);
            Marshal.WriteByte(pairs, 1, 1);
            WriteVector(records + 0x28, shifts, 4);
            Marshal.Copy(new byte[] { 2, 1, 5, 0 }, 0, shifts, 4);

            var frame = LiveFixture.Raw(1);
            var pointers = new[] { player };
            var sampler = new GameMatchTickHook.TacticalStateSampler();
            var first = sampler.Capture(home, away, frame, pointers)!;
            var tweak = Assert.Single(first.Home.ActiveTweaks!);
            Assert.Equal(14, tweak.Id);
            Assert.Equal(4, tweak.TargetSelectionIndex);
            Assert.Equal(17, tweak.AdditionalState);
            Assert.Equal(frame.Players[0].Slot, tweak.PlayerSlot);
            Assert.Equal(7, Assert.Single(tweak.AbsoluteOverrides).Instruction);
            Assert.Equal(1, Assert.Single(tweak.AbsoluteOverrides).Value);
            Assert.Equal(new TacticalTweakInstruction[] { new(2, 1), new(5, 0) }, tweak.ShiftOverrides);
            Assert.Empty(first.Away.ActiveTweaks!);

            Marshal.WriteByte(pairs, 1, 2);
            frame.Tick = 240;
            Assert.Same(first, sampler.Capture(home, away, frame, pointers));
            frame.Tick = 241;
            var changed = sampler.Capture(home, away, frame, pointers)!;
            Assert.Equal(first.Revision + 1, changed.Revision);
            Assert.Equal(2, Assert.Single(Assert.Single(changed.Home.ActiveTweaks!).AbsoluteOverrides).Value);
            Assert.Equal(1, Assert.Single(tweak.AbsoluteOverrides).Value);

            Marshal.WriteIntPtr(vector, 8, records);
            frame.Tick = 481;
            Assert.Empty(sampler.Capture(home, away, frame, pointers)!.Home.ActiveTweaks!);
            Marshal.WriteIntPtr(vector, 8, records + 1);
            frame.Tick = 721;
            Assert.Null(sampler.Capture(home, away, frame, pointers)!.Home.ActiveTweaks);
        }
        finally
        {
            foreach (var address in allocations) Marshal.FreeHGlobal(address);
        }
    }

    private static void WriteVector(nint address, nint begin, int bytes)
    {
        Marshal.WriteIntPtr(address, begin);
        Marshal.WriteIntPtr(address, IntPtr.Size, begin + bytes);
        Marshal.WriteIntPtr(address, 2 * IntPtr.Size, begin + bytes);
    }
}
