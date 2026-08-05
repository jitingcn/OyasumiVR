using Serilog;

namespace overlay_sidecar;

/// <summary>
/// Limits Chromium BrowserMetrics-*.pma accumulation (GitHub #168).
/// CEF may still create these files; we relocate/prune them so they cannot fill the disk.
/// </summary>
public static class CefBrowserMetricsPruner
{
  private static Timer? _timer;

  public static string LegacyBrowserMetricsPath =>
    Path.Combine(
      Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
      "CEF", "User Data", "BrowserMetrics");

  public static string GetRootCachePath() =>
    Path.Combine(
      Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
      "OyasumiVR", "cef");

  public static string GetBrowserMetricsPath(string rootCachePath) =>
    Path.Combine(rootCachePath, "BrowserMetrics");

  /// <summary>
  /// Best-effort delete of all files in a BrowserMetrics directory.
  /// Locked files (in use by CEF) are skipped.
  /// </summary>
  public static int ClearDirectory(string browserMetricsDir)
  {
    if (!Directory.Exists(browserMetricsDir)) return 0;

    var removed = 0;
    foreach (var file in Directory.EnumerateFiles(browserMetricsDir))
    {
      try
      {
        File.Delete(file);
        removed++;
      }
      catch (Exception e)
      {
        Log.Debug("Could not delete BrowserMetrics file {file}: {error}", file, e.Message);
      }
    }

    if (removed > 0)
      Log.Information("Cleared {count} file(s) from {dir}", removed, browserMetricsDir);

    return removed;
  }

  /// <summary>
  /// Keep at most <paramref name="maxFiles"/> newest files; delete the rest (skip locked).
  /// </summary>
  public static int PruneToMaxFiles(string browserMetricsDir, int maxFiles = 1)
  {
    if (!Directory.Exists(browserMetricsDir) || maxFiles < 0) return 0;

    var files = new DirectoryInfo(browserMetricsDir)
      .EnumerateFiles()
      .OrderByDescending(f => f.LastWriteTimeUtc)
      .ToList();

    if (files.Count <= maxFiles) return 0;

    var removed = 0;
    foreach (var file in files.Skip(maxFiles))
    {
      try
      {
        file.Delete();
        removed++;
      }
      catch (Exception e)
      {
        Log.Debug("Could not prune BrowserMetrics file {file}: {error}", file.FullName, e.Message);
      }
    }

    if (removed > 0)
      Log.Information("Pruned {count} BrowserMetrics file(s) in {dir} (max={max})", removed,
        browserMetricsDir, maxFiles);

    return removed;
  }

  public static void StartPeriodicCleanup(string browserMetricsDir, TimeSpan interval, int maxFiles = 1)
  {
    _timer?.Dispose();
    _timer = new Timer(_ =>
    {
      try
      {
        PruneToMaxFiles(browserMetricsDir, maxFiles);
      }
      catch (Exception e)
      {
        Log.Debug("BrowserMetrics prune tick failed: {error}", e.Message);
      }
    }, null, interval, interval);
  }
}
