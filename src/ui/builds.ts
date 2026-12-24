// Every firmware the page offers: the built-in ones listed here, plus whatever the visitor opens.

import ecu from "../../builds/ecu.wasm" with { type: "file" };
import abs from "../../builds/defects/abs-left-right-swapped.wasm" with { type: "file" };
import crc from "../../builds/defects/crc-ignored.wasm" with { type: "file" };
import traction from "../../builds/defects/traction-sign-flipped.wasm" with { type: "file" };
import rig from "../../builds/rig.wasm" with { type: "file" };
import { type Build, openBuild, openFirmware } from "../host/firmware.ts";

/** The first one drives both cars when the page opens. */
const BUILT_IN: readonly { name: string; url: string; flaw?: string }[] = [
  { name: "Release", url: ecu },
  { name: "ABS sides swapped", url: abs, flaw: "When a front wheel locks, ABS releases the brake on the other side." },
  { name: "Traction control reversed", url: traction, flaw: "Traction control cuts power while the tyres grip and lets them spin." },
  { name: "Checksum ignored", url: crc, flaw: "Believes damaged messages. Drives normally until Break damages some." },
];

const download = async (url: string) => (await fetch(url)).arrayBuffer();

export const openRig = async () => openBuild("rig", await download(rig));

export const openBuiltIn = () =>
  Promise.all(BUILT_IN.map(async ({ name, url }) => openFirmware(name, await download(url))));

/** What is wrong with a firmware that was broken on purpose. */
export const flawOf = (build: Build) => BUILT_IN.find(({ name }) => name === build.name)?.flaw ?? null;

/** Throws with a sentence for the visitor when the file cannot be used. */
export const openFile = async (file: File) => openFirmware(file.name, await file.arrayBuffer());
