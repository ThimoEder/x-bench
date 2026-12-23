import { useCall } from "../useCall.ts";
import { DeviceView } from "./DeviceView.tsx";

export function DeviceWindow({ id }: { id: string }) {
  const { call } = useCall();
  return (
    <main className="device-window">
      <DeviceView call={call} active device={id} pinned />
    </main>
  );
}
