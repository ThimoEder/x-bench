import { BrowserWindow, ipcMain } from "electron";
import { route } from "../host.js";
import { sameHostOrigin } from "../browser/browserRules.js";

const MIN_WIDTH = 300;
const MIN_HEIGHT = 400;

export function createDeviceWindows({ origin, backgroundColor }) {
  const windows = new Map();
  let page = null;

  function publish() {
    const contents = page?.webContents;
    if (contents && !contents.isDestroyed()) contents.send("device:windows", [...windows.keys()]);
  }

  function fromPage(event) {
    return Boolean(page) && event.sender === page.webContents && sameHostOrigin(event.sender.getURL(), origin());
  }

  function load(window, id) {
    window.loadURL(`${origin()}/device?id=${encodeURIComponent(id)}`).catch((error) => {
      if (error.code === "ERR_ABORTED" || window.isDestroyed()) return;
      console.error(`Could not load the device window (${error.message}).`);
      window.destroy();
    });
  }

  function open(id, size) {
    const shown = windows.get(id);
    if (shown) {
      if (shown.isMinimized()) shown.restore();
      shown.focus();
      return;
    }
    const length = (value, least) => (Number.isFinite(value) ? Math.max(least, Math.round(value)) : least);
    const window = new BrowserWindow({
      width: length(size?.width, MIN_WIDTH),
      height: length(size?.height, MIN_HEIGHT),
      useContentSize: true,
      minWidth: MIN_WIDTH,
      minHeight: MIN_HEIGHT,
      fullscreenable: false,
      acceptFirstMouse: true,
      backgroundColor: backgroundColor(),
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, navigateOnDragDrop: false },
    });
    windows.set(id, window);
    window.on("closed", () => {
      windows.delete(id);
      publish();
    });
    const contents = window.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event) => {
      if (route(event.url, origin()) !== "inside") event.preventDefault();
    });
    contents.on("render-process-gone", () => window.destroy());
    load(window, id);
    publish();
  }

  ipcMain.on("device:windows", (event) => {
    if (fromPage(event)) publish();
  });
  ipcMain.on("device:detach", (event, id, size) => {
    if (fromPage(event) && typeof id === "string" && id) open(id, size);
  });
  ipcMain.on("device:return", (event, id) => {
    if (fromPage(event)) windows.get(id)?.close();
  });

  return {
    attach(_window, view) {
      page = view;
    },
    reload() {
      for (const [id, window] of windows) load(window, id);
    },
  };
}
