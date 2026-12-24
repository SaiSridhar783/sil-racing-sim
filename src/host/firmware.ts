// Opens compiled modules, and refuses firmware that does not speak the ABI in docs/SPEC.md.

export interface Build {
  name: string;
  module: WebAssembly.Module;
  /** Tells two builds apart: FNV-1a in hex. */
  sha: string;
  size: number;
}

/** Not `crypto.subtle`: browsers hide it from pages that are not served securely. */
function hash(bytes: ArrayBuffer): string {
  let value = 0x811c9dc5;
  for (const byte of new Uint8Array(bytes)) value = Math.imul(value ^ byte, 0x01000193);
  return (value >>> 0).toString(16).padStart(8, "0");
}

export async function openBuild(name: string, bytes: ArrayBuffer): Promise<Build> {
  return { name, module: await WebAssembly.compile(bytes), sha: hash(bytes), size: bytes.byteLength };
}

/** `openBuild` plus a trial power-up: a module lists the names of its exports but not their signatures. */
export async function openFirmware(name: string, bytes: ArrayBuffer): Promise<Build> {
  const build = await openBuild(name, bytes).catch(() => {
    throw new Error(`${name} is not a WebAssembly module`);
  });
  const foreign = WebAssembly.Module.imports(build.module).find((i) => i.module !== "env" || i.name !== "can_tx");
  if (foreign) throw new Error(`${name} imports ${foreign.module}.${foreign.name}; firmware may only import env.can_tx`);
  const exported = WebAssembly.Module.exports(build.module).map((e) => e.name);
  const missing = ["ecu_version", "ecu_init", "ecu_can_rx", "ecu_tick"].filter((e) => !exported.includes(e));
  if (missing.length > 0) throw new Error(`${name} does not export ${missing.join(", ")}`);
  try {
    const trial = await WebAssembly.instantiate(build.module, { env: { can_tx() {} } });
    const ecu = trial.exports as Record<string, (...args: number[]) => number>;
    ecu.ecu_init();
    ecu.ecu_can_rx(0x0a0, 0, 0);
    for (let i = 0; i < 100; i++) ecu.ecu_tick();
  } catch (error) {
    throw new Error(`${name} crashed on power-up: ${error}`);
  }
  return build;
}
