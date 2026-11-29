import { withHost } from "../backend/hosts";
import { createClientUpdater, acknowledgeDesktopUpdate } from "../backend/clientUpdates";
import { configureDaemonImageAuth } from "./daemonImageAuth";
import { app, session, BrowserWindow, ipcMain, Menu, nativeTheme, screen, shell, type Rectangle } from "electron";
import { imageContextMenu } from "./imageContextMenu";
import path from "node:path";
import { createApplicationService } from "../backend/applicationService";
import { closePreferencesStore, getWindowBoundsPreference, initializePreferencesStore, setWindowBoundsPreference } from "../backend/preferencesStore";
import { startManagedZotigodIfNeeded, stopManagedZotigod } from "./daemonManager";
import { resolveDevServerUrl } from "./devServerUrl";
import { DesktopDiagnostics } from "./diagnostics";
import { PerformanceLog } from "../backend/performanceLog";
import { startLogging } from "../backend/logging";
import { loadInstalledLocalHost } from "./localHostConfig";

startLogging("desktop");
if (app.isPackaged) loadInstalledLocalHost(path.join(process.resourcesPath, "local-host.json"));
const devServerUrl = resolveDevServerUrl();
const appName = "Zotigo";
const defaultWindowWidth = 1280;
const defaultWindowHeight = 800;
const minimumWindowWidth = 1120;
const minimumWindowHeight = 680;

let mainWindow: BrowserWindow | null = null;
let quitting = false;
let diagnostics: DesktopDiagnostics | undefined;
let diagnosticsClosing = false;
let diagnosticsClosed = false;
let applicationService: ReturnType<typeof createApplicationService>;
const hostApplications = new Map<string, ReturnType<typeof createApplicationService>>();

app.setName(appName);
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();
app.on("second-instance", () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
});

async function createMainWindow(): Promise<void> {
  const bounds = initialWindowBounds();
  // Match the native sidebar material to the renderer’s dark palette.
  if (process.platform === "darwin") nativeTheme.themeSource = "dark";

  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: minimumWindowWidth,
    minHeight: minimumWindowHeight,
    title: appName,
    icon: path.join(app.getAppPath(), app.isPackaged ? "dist" : "public", "brand/zotigo-app.png"),
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 16, y: 16 },
    backgroundColor: "#00000000",
    transparent: true,
    vibrancy: "sidebar",
    visualEffectState: "active",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.on("close", (event) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      setWindowBoundsPreference(mainWindow.getNormalBounds());
    }
    if (!quitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.webContents.on("before-input-event", (event, input) => {
    const modifier = process.platform === "darwin" ? input.meta : input.control;
    if (input.type !== "keyDown" || !modifier || input.alt || input.shift || input.key.toLowerCase() !== "w") return;
    event.preventDefault();
    if (!input.isAutoRepeat) mainWindow?.webContents.send("window:close-request");
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  const window = mainWindow;
  // A reload or crash can discard the renderer without running React cleanup.
  // did-navigate is a committed main-frame navigation, excluding hash changes.
  const releaseSubscriptions = () => {
    if (mainWindow === window) disposeHostSubscriptions();
  };
  window.webContents.on("did-navigate", releaseSubscriptions);
  window.webContents.on("destroyed", releaseSubscriptions);
  window.webContents.on("context-menu", async (_event, params) => {
    if (params.mediaType !== "image") return;
    let locale = "en";
    try {
      locale = await window.webContents.executeJavaScript("document.documentElement.lang");
    } catch { /* The renderer may have closed or navigated. */ }
    if (window.isDestroyed() || window.webContents.isDestroyed()) return;
    Menu.buildFromTemplate(imageContextMenu(params, window.webContents, locale)).popup({ window });
  });
  mainWindow.on("unresponsive", () => diagnostics?.mark("window-unresponsive"));
  mainWindow.on("responsive", () => diagnostics?.mark("window-responsive"));
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    releaseSubscriptions();
    diagnostics?.mark("renderer-gone", { reason: details.reason, exitCode: details.exitCode });
    console.error("renderer_gone reason=%s exit_code=%d", details.reason, details.exitCode);
  });
  mainWindow.webContents.on("did-fail-load", (_event, code, description) => {
    console.error("renderer_load_failed code=%d description=%s", code, description);
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (url === mainWindow?.webContents.getURL()) return;
    event.preventDefault();
    if (isSafeExternalUrl(url)) void shell.openExternal(url);
  });

  if (app.isPackaged || app.commandLine.hasSwitch("use-built-renderer")) {
    await mainWindow.loadFile(path.join(__dirname, "../../dist/index.html"));
  } else {
    await mainWindow.loadURL(devServerUrl);
  }
}

function initialWindowBounds(): Rectangle {
  const savedBounds = getWindowBoundsPreference();
  const displays = screen.getAllDisplays();
  const savedBoundsVisible = savedBounds && displays.some((display) => hasVisibleWindowArea(savedBounds, display.workArea));
  const display = savedBoundsVisible ? screen.getDisplayMatching(savedBounds) : screen.getPrimaryDisplay();
  const workArea = display.workArea;
  const width = Math.min(Math.max(savedBounds?.width ?? defaultWindowWidth, minimumWindowWidth), workArea.width);
  const height = Math.min(Math.max(savedBounds?.height ?? defaultWindowHeight, minimumWindowHeight), workArea.height);

  if (!savedBoundsVisible || !savedBounds) {
    return {
      x: workArea.x + Math.floor((workArea.width - width) / 2),
      y: workArea.y + Math.floor((workArea.height - height) / 2),
      width,
      height,
    };
  }

  return {
    x: clamp(savedBounds.x, workArea.x, workArea.x + workArea.width - width),
    y: clamp(savedBounds.y, workArea.y, workArea.y + workArea.height - height),
    width,
    height,
  };
}

function hasVisibleWindowArea(bounds: Rectangle, workArea: Rectangle): boolean {
  const visibleWidth = Math.min(bounds.x + bounds.width, workArea.x + workArea.width) - Math.max(bounds.x, workArea.x);
  const visibleHeight = Math.min(bounds.y + bounds.height, workArea.y + workArea.height) - Math.max(bounds.y, workArea.y);
  return visibleWidth >= 64 && visibleHeight >= 64;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

if (hasSingleInstanceLock) app.whenReady().then(async () => {
  configureDaemonImageAuth(session.defaultSession);
  const userDataPath = app.getPath("userData");
  initializePreferencesStore(userDataPath);
  const performanceLog = new PerformanceLog(path.join(userDataPath, "diagnostics"), app.getVersion());
  try { await performanceLog.initialize(); } catch { performanceLog.error = true; }
  diagnostics = new DesktopDiagnostics(performanceLog);
  diagnostics.register(() => mainWindow);
  registerIpcHandlers();
  if (!app.isPackaged) {
    await startManagedZotigodIfNeeded(app.getAppPath(), userDataPath);
  }
  await createMainWindow();
  acknowledgeDesktopUpdate(app.getAppPath());

  app.on("activate", () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      void createMainWindow();
    } else {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
});

app.on("window-all-closed", () => { /* Closing windows does not quit the app. */ });

app.on("before-quit", (event) => {
  if (diagnostics && !diagnosticsClosed) {
    event.preventDefault();
    if (!diagnosticsClosing) {
      diagnosticsClosing = true;
      void diagnostics.shutdown(mainWindow).finally(() => { diagnosticsClosed = true; app.quit(); });
    }
    return;
  }
  quitting = true;
  disposeHostSubscriptions();
  stopManagedZotigod();
});

app.on("will-quit", () => {
  closePreferencesStore();
});

function disposeHostSubscriptions(): void {
  for (const application of hostApplications.values()) application.dispose();
}

function registerIpcHandlers(): void {
  ipcMain.handle("window:close", (event) => {
    if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) throw new Error("Untrusted application caller");
    mainWindow.close();
  });
  const createForHost = (hostId: string) => createApplicationService({
    updateClient: createClientUpdater("desktop", app.getAppPath(), () => app.quit()),
    openExternal: (url) => shell.openExternal(url),
    openPath: async (path) => {
      const error = await shell.openPath(path);
      if (error) throw new Error(error);
    },
    downloadImage: (url) => { mainWindow?.webContents.downloadURL(url); },
  }, (envelope) => {
    if (envelope.status) diagnostics?.mark("session-connection", { host: diagnostics.host(hostId), status: envelope.status });
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("sessions:event", { ...envelope, hostId });
  }, undefined, (envelope) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("files:event", { ...envelope, hostId });
  });
  applicationService = createForHost("local");
  hostApplications.set("local", applicationService);
  for (const channel of applicationService.channels) {
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
        return { ok: false, error: "Untrusted application caller" };
      }
      const request = args[0] as { hostId?: unknown; args?: unknown };
      if (!request || typeof request.hostId !== "string" || !Array.isArray(request.args)) return { ok: false, error: "Invalid host request" };
      const hostId = request.hostId; const values = request.args;
      const started = performance.now();
      const host = diagnostics?.host(hostId);
      let ok = false;
      try {
        if (channel.startsWith("hosts:") && channel !== "hosts:inspect") { const result = await applicationService.invoke(channel, values); ok = result.ok; return result; }
        const result = await withHost(hostId, () => {
          let application = hostApplications.get(hostId);
          if (!application) { application = createForHost(hostId); hostApplications.set(hostId, application); }
          return application.invoke(channel, values);
        });
        ok = result.ok; return result;
      } catch { return { ok: false, error: "Host is no longer available." }; }
      finally { diagnostics?.mark("application-request", { channel, host, ok, elapsedMs: Math.round(performance.now() - started) }); }
    });
  }
}

function isSafeExternalUrl(url: string): boolean {
  try {
    return ["http:", "https:", "mailto:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}
