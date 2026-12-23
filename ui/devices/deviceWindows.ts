import { useEffect, useState } from "react";
import type { Size } from "../../server/devices/deviceMath.ts";

export interface DeviceWindowsBridge {
  deviceDetach(id: string, size: Size): void;
  deviceReturn(id: string): void;
  onDeviceWindows(listener: (ids: string[]) => void): () => void;
}

export function deviceWindowsBridge(): DeviceWindowsBridge | null {
  if (typeof window === "undefined") return null;
  const value: unknown = Reflect.get(window, "xBenchDesktop");
  if (typeof value !== "object" || value === null || typeof Reflect.get(value, "onDeviceWindows") !== "function") return null;
  return value as DeviceWindowsBridge;
}

export function useDetachedDevices(bridge: DeviceWindowsBridge | null): string[] {
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => bridge?.onDeviceWindows(setIds), [bridge]);
  return ids;
}
