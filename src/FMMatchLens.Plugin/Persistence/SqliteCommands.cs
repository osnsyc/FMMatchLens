using Microsoft.Data.Sqlite;
namespace FMMatchLens.Plugin.Persistence;
internal static class SqliteCommands
{
    internal static SqliteCommand Command(SqliteConnection db, string sql, params (string, object?)[] args)
    {
        var command = db.CreateCommand();
        command.CommandText = sql;
        foreach (var (key, value) in args) command.Parameters.AddWithValue(key, value ?? DBNull.Value);
        return command;
    }
    internal static object? Scalar(SqliteConnection db, string sql, params (string, object?)[] args)
    { using var command = Command(db, sql, args); return command.ExecuteScalar(); }
    internal static void Execute(SqliteConnection db, string sql, params (string, object?)[] args)
    { using var command = Command(db, sql, args); command.ExecuteNonQuery(); }

}
