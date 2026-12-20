using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Xunit;

namespace TaskTune.Tests;

/// <summary>
/// Preflight integrity checks verifying that every SQL migration script matches
/// the authoritative LF-normalized SHA-256 checksum in MIGRATION_REGISTRY.md
/// and preserves sequence ordering (including the intentional 005 gap).
/// </summary>
public sealed class MigrationPreflightTests
{
    private static string FindRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir != null)
        {
            if (File.Exists(Path.Combine(dir.FullName, "AGENTS.md")))
                return dir.FullName;
            dir = dir.Parent;
        }
        throw new DirectoryNotFoundException("Could not locate repository root containing AGENTS.md.");
    }

    [Fact]
    public void MigrationFiles_MatchRegistryChecksumsAndOrdering()
    {
        var root = FindRepoRoot();
        var registryPath = Path.Combine(root, "docs", "engineering", "MIGRATION_REGISTRY.md");
        var setupPath = Path.Combine(root, "tasktune-backend", "Script Database", "setup_database.sql");
        var migrationsDir = Path.Combine(root, "tasktune-backend", "Script Database", "Migrations");

        Assert.True(File.Exists(registryPath), $"Missing {registryPath}");
        Assert.True(File.Exists(setupPath), $"Missing {setupPath}");
        Assert.True(Directory.Exists(migrationsDir), $"Missing {migrationsDir}");

        var registryText = File.ReadAllText(registryPath);
        var rowRegex = new Regex(@"\|\s*`?(?<seq>\d{3})[^|]*`?\s*\|\s*`(?<file>[^`]+\.sql)`\s*\|[^|]*\|[^|]*\|[^|]*\|[^|]*\|\s*`(?<sha>[0-9A-Fa-f]{64})`\s*\|");
        var matches = rowRegex.Matches(registryText);
        Assert.True(matches.Count >= 21, $"Expected at least 21 SQL entries in MIGRATION_REGISTRY.md, found {matches.Count}.");

        var registeredFiles = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var sequences = new List<int>();

        foreach (Match m in matches)
        {
            var seq = int.Parse(m.Groups["seq"].Value);
            var fileRef = m.Groups["file"].Value;
            var expectedSha = m.Groups["sha"].Value.ToUpperInvariant();
            sequences.Add(seq);

            var resolvedPath = fileRef.Contains("setup_database.sql", StringComparison.OrdinalIgnoreCase)
                ? setupPath
                : Path.Combine(migrationsDir, Path.GetFileName(fileRef));

            Assert.True(File.Exists(resolvedPath), $"Registered migration file missing: {resolvedPath}");
            if (!fileRef.Contains("setup_database.sql", StringComparison.OrdinalIgnoreCase))
                registeredFiles.Add(Path.GetFileName(resolvedPath));

            var raw = File.ReadAllText(resolvedPath, Encoding.UTF8).Replace("\r\n", "\n");
            var actualSha = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(raw))).ToUpperInvariant();
            Assert.Equal(expectedSha, actualSha);
        }

        // Verify every .sql file in Migrations/ is registered (no untracked or rogue scripts)
        var diskFiles = Directory.GetFiles(migrationsDir, "*.sql")
            .Select(p => Path.GetFileName(p)!)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        Assert.Equal(registeredFiles, diskFiles);

        // Verify sequence ordering and intentional 005 gap
        Assert.DoesNotContain(5, sequences);
        Assert.Equal(sequences.OrderBy(x => x).ToList(), sequences);
    }
}
