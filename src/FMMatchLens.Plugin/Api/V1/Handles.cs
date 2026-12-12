using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using FMMatchLens.Contracts;

namespace FMMatchLens.Plugin.Api.V1;

internal sealed class Signed64 : JsonConverter<long>
{
    public override long Read(ref Utf8JsonReader r, Type t, JsonSerializerOptions o) => r.TokenType == JsonTokenType.String
        ? long.Parse(r.GetString()!, CultureInfo.InvariantCulture) : r.GetInt64();
    public override void Write(Utf8JsonWriter w, long v, JsonSerializerOptions o) => w.WriteStringValue(v.ToString(CultureInfo.InvariantCulture));
}

internal sealed class Unsigned64 : JsonConverter<ulong>
{
    public override ulong Read(ref Utf8JsonReader r, Type t, JsonSerializerOptions o) => r.TokenType == JsonTokenType.String
        ? ulong.Parse(r.GetString()!, CultureInfo.InvariantCulture) : r.GetUInt64();
    public override void Write(Utf8JsonWriter w, ulong v, JsonSerializerOptions o) => w.WriteStringValue(v.ToString(CultureInfo.InvariantCulture));
}

// Opaque handles are scoped to a session and expire independently of client connections.
internal sealed class Handles<T>(int capacity, long ttl)
{
    private readonly Dictionary<string, (string Session, long Expires, T Value)> _items = new();
    private readonly Queue<string> _order = new();

    public string Add(string session, long now, T value)
    {
        lock (_items)
        {
            while (_order.Count >= capacity || _order.Count > 0 && _items[_order.Peek()].Expires <= now)
                _items.Remove(_order.Dequeue());
            var key = Convert.ToHexString(RandomNumberGenerator.GetBytes(24));
            _items.Add(key, (session, now + ttl, value));
            _order.Enqueue(key);
            return key;
        }
    }

    public T Get(string session, long now, string key)
    {
        lock (_items)
        {
            if (key.Length != 48 || !key.All(Uri.IsHexDigit)) throw new ApiFault(400, "invalid_cursor");
            if (!_items.TryGetValue(key, out var entry) || entry.Expires <= now) throw new ApiFault(410, "cursor_expired");
            if (entry.Session != session) throw new ApiFault(409, "session_changed");
            return entry.Value;
        }
    }
}
