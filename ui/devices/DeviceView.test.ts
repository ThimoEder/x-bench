import { after, afterEach, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { installDom } from "../testing/dom.ts";
import type { Size } from "../../server/devices/deviceMath.ts";
import type { DeviceViewProps } from "./DeviceView.tsx";

const dom = installDom();
const sockets: string[] = [];
Reflect.set(globalThis, "location", window.location);
Reflect.set(globalThis, "WebSocket", class {
  constructor(url: string) {
    sockets.push(url);
  }
  close() {}
});
Reflect.set(globalThis, "ResizeObserver", class {
  observe() {}
  disconnect() {}
});
const { createRoot } = await import("react-dom/client");
const { DeviceView } = await import("./DeviceView.tsx");

const PHONE = { id: "phone-1", name: "iPhone 17", platform: "ios", state: "booted" };
const PIXEL = { id: "phone-2", name: "Pixel 9", platform: "android", state: "device" };
const EMULATOR = { ...PIXEL, id: "emulator-5554" };
const mounted: Root[] = [];

afterEach(async () => {
  await act(async () => {
    for (const root of mounted.splice(0)) root.unmount();
  });
  document.body.replaceChildren();
  Reflect.deleteProperty(window, "xBenchDesktop");
  sockets.length = 0;
});

after(async () => {
  await dom.happyDOM.abort();
  dom.close();
});

const wait = (ms: number) => new Promise((resolve) => {
  setTimeout(resolve, ms);
});

async function mount(devices: Record<string, unknown>[], props: Partial<DeviceViewProps> = {}) {
  Reflect.set(globalThis, "fetch", async () => new Response(new Blob(["jpeg"]), { headers: { "x-screen-width": "402", "x-screen-height": "874" } }));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  mounted.push(root);
  const call = async (path: string) => (path === "/api/devices" ? { devices } : {});
  await act(async () => {
    root.render(createElement(DeviceView, { call, active: true, ...props }));
    await wait(30);
  });
  const button = (name: string) => [...container.querySelectorAll<HTMLElement>("button")].find((item) => (item.getAttribute("aria-label") ?? item.textContent) === name);
  return { container, button };
}

async function mountMenu(t: TestContext, running: (typeof PHONE)[], failure = "") {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const shown: string[] = [];
  let devices = running;
  const call = async (path: string, body?: Record<string, unknown>) => {
    if (path === "/api/devices") return { devices };
    if (path === "/api/devices/shutdown") {
      if (failure) throw new Error(failure);
      devices = devices.filter((device) => device.id !== body?.id || device.name !== body?.name);
    }
    return {};
  };
  const { container, button } = await mount(running, { call, device: "phone-1", onDevice: (id) => shown.push(id) });
  async function close(name: string) {
    if (!container.querySelector(".device-menu-list")) await act(async () => button("Device")?.click());
    await act(async () => {
      button(`Close ${name}`)?.click();
      await wait(30);
    });
  }
  async function run(next: (typeof PHONE)[]) {
    devices = next;
    await act(async () => {
      t.mock.timers.tick(3000);
      await wait(30);
    });
  }
  return { shown, close, run, label: () => button("Device")?.textContent, stage: () => container.querySelector(".device-stage")?.textContent ?? "" };
}

test("closing the device on screen shows another running one, then the empty state", async (t) => {
  const view = await mountMenu(t, [PHONE, EMULATOR]);
  assert.equal(view.label(), "iPhone 17");
  await view.close("iPhone 17");
  assert.equal(view.label(), "Pixel 9");
  assert.equal(view.shown.at(-1), "emulator-5554");
  await view.close("Pixel 9");
  assert.equal(view.label(), "No device running");
});

test("the last device closed does not come back over the one running since", async (t) => {
  const view = await mountMenu(t, [PHONE]);
  await view.close("iPhone 17");
  assert.equal(view.shown.at(-1), "");
  await view.run([EMULATOR]);
  assert.equal(view.label(), "Pixel 9");
  await view.run([PHONE, EMULATOR]);
  assert.equal(view.label(), "Pixel 9");
});

test("closing a device in the background keeps the one on screen", async (t) => {
  const view = await mountMenu(t, [PHONE, EMULATOR]);
  await view.close("Pixel 9");
  assert.equal(view.label(), "iPhone 17");
});

test("a device that does not close stays on screen and the tab says why, in its own window too", async (t) => {
  let tell: (ids: string[]) => void = () => {};
  Reflect.set(window, "xBenchDesktop", {
    onDeviceWindows(listener: (ids: string[]) => void) {
      tell = listener;
      return () => {};
    },
  });
  const view = await mountMenu(t, [PHONE, EMULATOR], "iPhone 17 did not close in 60 seconds.");
  await view.close("iPhone 17");
  assert.equal(view.label(), "iPhone 17");
  assert.match(view.stage(), /did not close in 60 seconds/);
  await act(async () => tell(["phone-1"]));
  await view.close("iPhone 17");
  assert.match(view.stage(), /is in its own window.*did not close in 60 seconds/);
});

test("a detached device leaves the tab for its own window and comes back when that closes", async () => {
  const calls: [string, string, Size?][] = [];
  let tell: (ids: string[]) => void = () => {};
  Reflect.set(window, "xBenchDesktop", {
    deviceDetach: (id: string, size: Size) => calls.push(["detach", id, size]),
    deviceReturn: (id: string) => calls.push(["return", id]),
    onDeviceWindows(listener: (ids: string[]) => void) {
      tell = listener;
      listener([]);
      return () => {};
    },
  });
  const { container, button } = await mount([PHONE, PIXEL]);
  await act(async () => button("Open in its own window")?.click());
  assert.equal(calls[0]?.[0], "detach");
  assert.equal(calls[0]?.[1], "phone-1");
  assert.ok(Number.isFinite(calls[0]?.[2]?.width) && Number.isFinite(calls[0]?.[2]?.height));

  await act(async () => tell(["phone-1"]));
  assert.match(container.querySelector("[data-testid=device-away]")?.textContent ?? "", /iPhone 17 is in its own window/);
  assert.equal(container.querySelector("[data-testid=device-stream]"), null);
  assert.equal(container.querySelector(".device-keys"), null);
  await act(async () => button("Bring back")?.click());
  assert.deepEqual(calls.at(-1), ["return", "phone-1"]);

  const opened = sockets.length;
  await act(async () => {
    tell([]);
    await wait(30);
  });
  assert.equal(container.querySelector("[data-testid=device-away]"), null);
  assert.ok(container.querySelector("[data-testid=device-stream]"));
  assert.equal(sockets.length, opened + 1);
});

test("without the desktop app there is no button to detach a device", async () => {
  const { button } = await mount([PHONE]);
  assert.ok(button("Save a screenshot"));
  assert.equal(button("Open in its own window"), undefined);
});

test("an emulator's own window stays empty while another emulator has its serial", async () => {
  const devices = [PIXEL];
  const { container } = await mount(devices, { device: "phone-2", pinned: true });
  const keys = () => container.querySelector(".device-keys") !== null;
  const settle = async (done: () => boolean) => {
    for (let tries = 0; tries < 120 && !done(); tries += 1) await act(async () => wait(50));
  };
  await settle(keys);
  assert.ok(keys());
  devices[0] = { ...PIXEL, name: "Pixel Tablet" };
  await settle(() => !keys());
  assert.match(container.textContent ?? "", /This device is not running/);
  assert.equal(document.title, "Pixel 9");
  devices[0] = PIXEL;
  await settle(keys);
  assert.ok(keys());
});

test("a device's own window names the device, and never moves on to another one", async () => {
  const shown = await mount([PIXEL, PHONE], { device: "phone-1", pinned: true });
  assert.equal(document.title, "iPhone 17");
  assert.equal(shown.container.querySelector(".device-picker"), null);
  assert.ok(sockets.every((url) => url.includes("phone-1")));

  sockets.length = 0;
  const gone = await mount([PIXEL], { device: "phone-1", pinned: true });
  assert.match(gone.container.textContent ?? "", /This device is not running/);
  assert.deepEqual(sockets, []);
});
