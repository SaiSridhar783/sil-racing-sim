// Recorded laps on their way out of the page and into it.

import type { Build } from "../host/firmware.ts";
import type { Lap, Tape } from "../host/tape.ts";
import { createBenchWorker } from "./prove-sheet.ts";

export const lapTime = (seconds: number) =>
  seconds > 0 ? `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(2).padStart(5, "0")}` : "none yet";

/** A lap that has been driven again, with the very bytes that will be sent or have come. */
export interface CheckedLap {
  tape: Tape;
  bytes: Uint8Array<ArrayBuffer>;
  build: Build;
  /** Driven here, not received. */
  own: boolean;
}

/** Drives the lap again beside the race. Null if the firmware crashes on the way. */
export function checkLap(tape: Tape, rig: Build, ecu: Build): Promise<Lap | null> {
  const worker = createBenchWorker();
  return new Promise<Lap | null>((done) => {
    worker.onmessage = ({ data }: MessageEvent<Lap | null>) => done(data);
    worker.onerror = () => done(null);
    worker.postMessage({ rig, ecu, tape });
  }).finally(() => worker.terminate());
}

export function saveFile(bytes: Uint8Array<ArrayBuffer>, name: string): void {
  const address = URL.createObjectURL(new Blob([bytes]));
  Object.assign(document.createElement("a"), { href: address, download: name }).click();
  URL.revokeObjectURL(address);
}

/** "2 rewinds, slow motion", or nothing. */
export const helpWords = ({ rewinds, slow }: Tape) =>
  [...(rewinds > 0 ? [`${rewinds} rewind${rewinds === 1 ? "" : "s"}`] : []), ...(slow ? ["slow motion"] : [])].join(", ");
