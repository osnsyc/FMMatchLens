using System.Security.Cryptography;
using System.Text;

namespace FMMatchLens.Plugin.Persistence.Migrations;

/// <summary>Published migrations are immutable; corrections require a new version.</summary>
internal abstract class DatabaseMigration
{
    public abstract int Version { get; }
    public abstract string Name { get; }
    public abstract string Sql { get; }
    // Normalize line endings so the same migration has the same checksum on all OSes.
    public string Checksum => Convert.ToHexString(SHA256.HashData(
        Encoding.UTF8.GetBytes(Sql.Replace("\r\n", "\n")))).ToLowerInvariant();
}
