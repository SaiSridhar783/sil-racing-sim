// Bun leaves a worker that a page refers to unbundled, so the page imports this bundle as text and starts it from memory.
const { outputs } = await Bun.build({ entrypoints: ["src/bench/page-worker.ts"], target: "browser", format: "iife", minify: true });
await Bun.write("builds/bench-worker.js", outputs[0]);
