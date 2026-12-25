// Builds the modules, then runs every check side by side. Prints the output of what failed.
const run = async (name: string, command: string[]) => {
  const child = Bun.spawn(command, { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  console.log(`${code === 0 ? "ok  " : "FAIL"}  ${name}`);
  if (code !== 0) console.log(out + err);
  return code === 0;
};

if (!(await run("build", ["bun", "scripts/build.ts"]))) process.exit(1);

const results = await Promise.all([
  run("types", ["bunx", "tsc", "--noEmit"]),
  run("rust format", ["cargo", "fmt", "--check"]),
  run("rust lint", ["cargo", "clippy", "--workspace", "--all-targets", "--", "-D", "warnings"]),
  run("rust lint, wasm", ["cargo", "clippy", "--target", "wasm32-unknown-unknown", "-p", "rig", "-p", "ecu-wasm", "-p", "sculpt", "--", "-D", "warnings"]),
  run("firmware for a Cortex-M4", ["cargo", "build", "--release", "--target", "thumbv7em-none-eabihf", "-p", "ecu"]),
  run("rust tests", ["cargo", "test", "--workspace"]),
  // Three at a time, because the other checks run beside them and each worker holds a rig of its own.
  run("host tests", ["bun", "test", "--parallel=3"]),
  run("requirements", ["bun", "src/bench/cli.ts"]),
]);
process.exit(results.every(Boolean) ? 0 : 1);
