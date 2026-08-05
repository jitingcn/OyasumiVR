// See https://aka.ms/new-console-template for more information

using System.Diagnostics;
using CefSharp;
using CefSharp.OffScreen;
using Serilog;

namespace overlay_sidecar;

public static class Program {
  public static bool GpuAccelerated = true;
  public static SidecarMode Mode = SidecarMode.Release;

  public static void Main(string[] args)
  {
    LogConfigurator.Init();
    var coreGrpcPort = (int)Globals.CORE_GRPC_DEV_PORT;
    var mainProcessId = 0;

    // Parse args
    if (args.Length > 0 && args[0] == "dev")
    {
      Mode = SidecarMode.Dev;
    }

    Log.Information("Starting OyasumiVR overlay sidecar in " + (Mode == SidecarMode.Dev ? "dev" : "release") +
                      " mode.");

    if (Mode == SidecarMode.Release)
    {
      if (args.Length < 1 || !int.TryParse(args[0], out coreGrpcPort))
      {
        Log.Error("Usage: oyasumivr-overlay-sidecar.exe <core grpc port> <core process id>");
        return;
      }

      if (args.Length < 2 || !int.TryParse(args[1], out mainProcessId))
      {
        Log.Error("Usage: oyasumivr-overlay-sidecar.exe <core grpc port> <core process id>");
        return;
      }
    }

    if (args.Any(arg => arg == "--disable-gpu-acceleration"))
    {
      Log.Information("Launching with GPU acceleration disabled");
      GpuAccelerated = false;
    }

    // Initialize
    WatchMainProcess(mainProcessId);
    InitCef();
    IpcManager.Instance.Init(coreGrpcPort);
    OvrManager.Instance.Init();
  }

  private static void InitCef()
  {
    // Own CEF root so BrowserMetrics do not land in the shared
    // %LocalAppData%\CEF\User Data path (GitHub #168).
    var rootCachePath = CefBrowserMetricsPruner.GetRootCachePath();
    Directory.CreateDirectory(rootCachePath);
    var browserMetricsPath = CefBrowserMetricsPruner.GetBrowserMetricsPath(rootCachePath);

    // Clear leftover metrics before CEF starts (including the legacy shared path).
    CefBrowserMetricsPruner.ClearDirectory(CefBrowserMetricsPruner.LegacyBrowserMetricsPath);
    CefBrowserMetricsPruner.ClearDirectory(browserMetricsPath);

    var settings = new CefSettings();

    // Incognito profile data; installation-level files still use RootCachePath.
    settings.CachePath = "";
    settings.RootCachePath = rootCachePath;
    settings.PersistSessionCookies = false;
    // Best-effort; flags alone do not stop .pma creation on current CEF.
    settings.CefCommandLineArgs.Add("disable-metrics");
    settings.CefCommandLineArgs.Add("disable-background-networking");
    settings.CefCommandLineArgs.Add("disable-domain-reliability");
    settings.CefCommandLineArgs.Add("disable-features",
      "PersistentHistograms,UkmSamplingRate,ChromeMetrics,MetricsReporting");
    settings.CefCommandLineArgs.Add("disable-crash-reporter", "true");
    settings.CefCommandLineArgs.Add("disable-spell-checking", "true");

    if (InReleaseMode())
    {
      settings.LogSeverity = LogSeverity.Disable;
      var cefDebugLogPath = Path.Combine(Path.GetDirectoryName(Environment.ProcessPath)!, @"debug.log");
      if (File.Exists(cefDebugLogPath)) File.Delete(cefDebugLogPath);
    }

    Cef.Initialize(settings);

    // Cap growth while the sidecar stays alive.
    CefBrowserMetricsPruner.StartPeriodicCleanup(browserMetricsPath, TimeSpan.FromSeconds(30));
  }

  private static void WatchMainProcess(int mainPid)
  {
    if (InDevMode()) return;
    Process? mainProcess = null;
    try
    {
      mainProcess = Process.GetProcessById(mainPid);
    }
    catch (ArgumentException)
    {
      Log.Error("Could not find main process to watch (pid=" + mainPid + "). Stopping overlay sidecar.");
      Environment.Exit(1);
      return;
    }

    new Thread(() =>
    {
      while (true)
      {
        if (mainProcess.HasExited)
        {
          Log.Information("Main process has exited. Stopping overlay sidecar.");
          Environment.Exit(0);
          return;
        }

        Thread.Sleep(1000);
      }
    }).Start();
  }

  public static bool InDevMode()
  {
    return Mode == SidecarMode.Dev;
  }

  public static bool InReleaseMode()
  {
    return Mode == SidecarMode.Release;
  }

  public enum SidecarMode {
    Release,
    Dev
  }
}
