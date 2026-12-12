using System.Text.Json;

namespace FMMatchLens.Plugin.Api.V1;

/// <summary>One baseline per page. [path, value] sets a value (including null), [path] removes an object property.</summary>
internal sealed class AnalysisEncoder
{
    private JsonElement _prior;
    private long _revision;
    private readonly List<object> _path = new();
    private readonly List<object[]> _patch = new();

    public object Encode(object frame, long revision)
    {
        var current = JsonSerializer.SerializeToElement(frame, ApiServer.Json);
        var baseline = _revision;
        _patch.Clear();
        if (baseline != 0) Diff(_prior, current);
        _revision = revision;
        _prior = current;
        // Pathological changes can cost more than a baseline. Restart the chain.
        if (baseline == 0 || _patch.Count > 1024) return current;
        return new { baseRevision = baseline, patch = _patch.ToArray() };
    }

    private void Diff(JsonElement old, JsonElement value)
    {
        if (old.ValueKind == value.ValueKind)
        {
            switch (value.ValueKind)
            {
                case JsonValueKind.True or JsonValueKind.False or JsonValueKind.Null:
                    return;
                case JsonValueKind.Number when value.GetDouble() == old.GetDouble():
                case JsonValueKind.String when value.ValueEquals(old.GetString()):
                    return;
                case JsonValueKind.Object:
                    // Walk stable DTO properties in order. Nullable properties
                    // with JsonIgnore occasionally enter or leave the shape.
                    var prior = old.EnumerateObject();
                    bool stable = true;
                    foreach (var field in value.EnumerateObject())
                    {
                        var name = field.Name;
                        _path.Add(name);
                        if (prior.MoveNext() && prior.Current.NameEquals(name)) Diff(prior.Current.Value, field.Value);
                        else
                        {
                            stable = false;
                            if (old.TryGetProperty(name, out var before)) Diff(before, field.Value);
                            else _patch.Add(new object[] { _path.ToArray(), field.Value });
                        }
                        _path.RemoveAt(_path.Count - 1);
                    }
                    if (stable && !prior.MoveNext()) return;
                    foreach (var previous in old.EnumerateObject())
                        if (!value.TryGetProperty(previous.Name, out _))
                            _patch.Add(new object[] { _path.Append(previous.Name).ToArray() });
                    return;
                case JsonValueKind.Array when old.GetArrayLength() == value.GetArrayLength():
                    var items = old.EnumerateArray();
                    int index = 0;
                    foreach (var next in value.EnumerateArray())
                    {
                        items.MoveNext();
                        _path.Add(index++);
                        Diff(items.Current, next);
                        _path.RemoveAt(_path.Count - 1);
                    }
                    return;
            }
        }
        _patch.Add(new object[] { _path.ToArray(), value });
    }
}
