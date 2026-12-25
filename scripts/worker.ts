// Bun leaves a worker that a page refers to unbundled, so the page imports these bundles as text and starts them from memory.
const WORKERS = { bench: "src/bench/page-worker.ts", teardown: "src/ui/teardown/worker.ts" };

for (const [name, entry] of Object.entries(WORKERS)) {
  const { outputs } = await Bun.build({ entrypoints: [entry], target: "browser", format: "iife", minify: true });
  await Bun.write(`builds/${name}-worker.js`, outputs[0]);
}
