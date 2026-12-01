using Microsoft.Data.Sqlite;

namespace FMMatchLens.Plugin.Persistence;

internal sealed class SqliteConnectionFactory
{
    private readonly string _connectionString;
    public DatabaseOptions Options { get; }

    public SqliteConnectionFactory(DatabaseOptions options)
    {
        Options = options;
        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = options.DatabasePath,
            Pooling = false,
            DefaultTimeout = options.BusyTimeoutSeconds
        }.ToString();
    }

    public SqliteConnection Open()
    {
        SqliteNativeLibrary.EnsureLoaded();
        var connection = new SqliteConnection(_connectionString);
        try
        {
            connection.Open();
            SqliteCommands.Execute(connection, "PRAGMA foreign_keys=ON;");
            return connection;
        }
        catch { connection.Dispose(); throw; }
    }
}
