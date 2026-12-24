using FMMatchLens.Plugin.Domain;
using FMMatchLens.Plugin.Services;

internal static class EventDecoderChecks
{
    internal static void Run()
    {
        for (ushort minor = 2; minor <= ArchiveWireFormat.StructureMinor; minor++)
        {
            using var buffer = new MemoryStream();
            using var w = new BinaryWriter(buffer);
            for (var frame = 0; frame < 2; frame++)
            {
                w.Write((byte)(frame == 0 ? (minor >= 14 ? 1 : 3) : 0));
                Int(1); Int(frame == 0 ? 4 : 1); Int(frame == 0 ? 4 : 1); Int(0);
                if (minor >= 18)
                {
                    Int(frame == 0 ? 7 : 249); // kickoff sentinel -1 -> 6 -> 255
                    Int(frame == 0 ? 1 : -1); // stage 1 followed by an unknown stage
                }
                else Int(frame == 0 ? 1 : 0);
                w.Write((byte)0); UInt(0);
                if (frame == 0 && minor < 14) { w.Write(34f); w.Write(52.5f); }
                UInt(0x103); Int(1);
                UInt((uint)BitConverter.SingleToInt32Bits(frame == 0 ? 1.25f : 2.5f)
                    ^ (frame == 0 ? 0U : (uint)BitConverter.SingleToInt32Bits(1.25f)));
                Int(frame == 0 ? 10 : 5);
                if (minor >= 15) UInt(0);
                UInt(0);
                if (minor >= 15) UInt(0);
                if (frame == 0)
                {
                    UInt(1); UInt(0); Int(123); w.Write((byte)0); w.Write((short)0); w.Write((short)0);
                    if (minor >= 7) { UInt(0); UInt(361); }
                    var fields = minor >= 12 ? ((1UL << 44) - 1) & ~(1UL << 36)
                        : minor >= 8 ? ((1UL << 43) - 1) & ~(1UL << 36)
                        : minor >= 7 ? ((1UL << 42) - 1) & ~(1UL << 36)
                        : minor >= 6 ? (1UL << 42) - 1 : (1UL << 39) - 1;
                    for (var bit = 0; bit < 44; bit++) if ((fields & (1UL << bit)) != 0)
                    {
                        if (bit is 1 or 2) w.Write(false);
                        else if (bit == 0) UInt((uint)BitConverter.SingleToInt32Bits(6.5f));
                        else Int(bit == 43 ? -1 : 0);
                    }
                    if (minor >= 15) UInt(0);
                    if (minor >= 7) Int(0);
                }
                else
                {
                    Int(0); Int(0);
                    if (minor >= 7) w.Write((byte)15);
                    if (minor >= 7) { Int(0); Int(0); }
                    UInt(1); UInt((uint)BitConverter.SingleToInt32Bits(6.5f) ^ (uint)BitConverter.SingleToInt32Bits(7f));
                    if (minor >= 7) Int(0);
                }
                UInt(0); UInt(1);
                Int(frame); Int(4); w.Write(1f); w.Write(2f); w.Write((byte)0);
                Int(0); Int(123); Int(255); Int(0); Int(7); Int(frame == 0 ? 257 : 259);
                Int(0); Int(8); UInt(2); w.Write(1f); w.Write(2f); w.Write(3f); w.Write(4f);
                UInt(0); UInt(1); w.Write(0.5f); Int(4); Int(10); Int(2);
                UInt(0); UInt(0);
                if (minor >= 8) w.Write(false);
                if (minor >= 10) w.Write((byte)1);
            }
            var bytes = buffer.ToArray();
            Compare(bytes, minor);
            try { ArchiveFrameCodec.DecodeEvents(bytes[..^1], 2, minor, new()); throw new Exception("Truncated event chunk accepted"); }
            catch (Exception ex) when (ex is IOException or InvalidDataException) { }
            void Int(long value) => ArchiveBinary.WriteVarInt64(w, value);
            void UInt(ulong value) => ArchiveBinary.WriteVarUInt64(w, value);
        }
        Console.WriteLine("Event-only decoder version and truncation checks passed.");
    }

    private static void Compare(byte[] bytes, ushort minor)
    {
        var reference = new MomentumEventAccumulator();
        var frames = ArchiveFrameCodec.Decode(bytes, "test", 2, minor, null);
        foreach (var frame in frames)
            foreach (var e in frame.MomentumEvents) reference.Observe(frame.Tick, e);
        var actual = new MomentumEventAccumulator();
        var range = ArchiveFrameCodec.DecodeEvents(bytes, 2, minor, actual, preview: true);
        if (range.First != 4 || range.Last != 5) throw new Exception("Event-only decoder range mismatch");
        if (range.Preview!.Home != frames[^1].Home || range.Preview.Players[0].Rating != frames[^1].Players[0].Rating)
            throw new Exception("Compact preview projection mismatch");
        if (minor < 18 && (frames.Any(frame => frame.Period != 1 || frame.MatchPeriod.HasValue ||
            frame.ExecutedStage.HasValue) || range.Preview.Period != 1))
            throw new Exception($"Legacy period changed in archive 2.{minor}");
        if (minor >= 18)
        {
            if (frames[0].MatchPeriod != 6 || frames[0].ExecutedStage != 1 ||
                range.Preview.MatchPeriod != 255 || range.Preview.ExecutedStage is not null)
                throw new Exception("Raw match period and optional stage did not survive decoding");
            var model = new RatingResearchMatchData(0x01000004, 6, 2, 650, 0, 0);
            var input = new[]
            {
                frames[0] with { Players = Array.Empty<PlayerTickData>(), RatingResearch = model, MatchPeriod = 0 },
                frames[1] with { Players = Array.Empty<PlayerTickData>(), RatingResearch = model, MatchPeriod = 4 },
            };
            var roundTrip = ArchiveFrameCodec.Decode(ArchiveFrameCodec.Encode(input), "test", 2, minor,
                new RatingModelMetadata(650, 0, 0));
            if (roundTrip[0].RatingResearch?.MatchPhase != 0 || roundTrip[1].RatingResearch?.MatchPhase != 4 ||
                roundTrip[1].RatingResearch?.RatingBaseCondition != 0x01000004 ||
                roundTrip[0].ExecutedStage != 1 || roundTrip[1].ExecutedStage is not null)
                throw new Exception("Per-frame match period must drive rating phase without changing rating flags or stage");
        }
        AssertSame(reference.Snapshot(), actual.Snapshot());
    }

    internal static void VerifyArchive(string path)
    {
        var reference = new MomentumEventAccumulator();
        if (!ArchiveReader.TryScan(path, 0, null, 1, int.MaxValue, true, out _,
                frame => { foreach (var e in frame.MomentumEvents) reference.Observe(frame.Tick, e); }, strict: true))
            throw new Exception("Reference decoder failed");
        AssertSame(reference.Snapshot(), ArchiveReader.ReadEvents(path));
        var extractor = new FMMatchLens.Plugin.Persistence.Indexing.ArchiveIndexExtractor();
        var baseline = extractor.Extract(path, Path.GetFileName(path));
        var combined = extractor.Extract(path, Path.GetFileName(path), true, out var events);
        AssertSame(reference.Snapshot(), events!);
        if (baseline.Preview != combined.Preview || baseline.Summary != combined.Summary)
            throw new Exception("Combined scan summary/preview mismatch");
        Console.WriteLine($"Verified event-only and combined decoding: {reference.Snapshot().Count} events, {path}");
    }

    private static void AssertSame(IReadOnlyList<LogicalMomentumEvent> expected, IReadOnlyList<LogicalMomentumEvent> actual)
    {
        if (expected.Count != actual.Count) throw new Exception("Event count mismatch");
        for (var i = 0; i < expected.Count; i++)
            if (expected[i].Event.EventIndex != actual[i].Event.EventIndex
                || !MomentumEventReconciler.SameSemanticContent(expected[i].Event, actual[i].Event))
                throw new Exception($"Event-only decoder mismatch at sequence {expected[i].SequenceIndex}");
    }
}
