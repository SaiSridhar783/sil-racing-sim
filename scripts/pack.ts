// The page as one HTML file that opens with a double click. A browser loads no module from a second file on disk, so Vite puts the
// WebAssembly and the workers into the script, and the script and the styles go into the page here. The workers are plain scripts,
// because Chrome starts no module worker for a page opened from disk.
import { build } from "vite";

const result = await build({ build: { write: false, assetsInlineLimit: () => true, chunkSizeWarningLimit: Infinity }, worker: { format: "iife" } });
const files = new Map((result as Extract<typeof result, { output: unknown }>).output.map((file) => [file.fileName, file.type === "chunk" ? file.code : String(file.source)]));
const take = (name: string) => {
  const text = files.get(name);
  if (text === undefined) throw new Error(`the page asks for ${name}, which was not built`);
  files.delete(name);
  return text;
};

// The script goes to the end: a browser shows what stands before it while the megabytes are still on their way.
let script = "";
const page = take("index.html")
  .replace(/<script type="module"[^>]* src="\/([^"]+)"><\/script>/, (_, name) => {
    script = `<script type="module">${take(name).replaceAll("</script", "<\\/script")}</script>`;
    return "";
  })
  .replace("</body>", () => `${script}</body>`)
  .replace(/href="\/([^"]+\.svg)"/, (_, name) => `href="data:image/svg+xml,${encodeURIComponent(take(name))}"`)
  .replace(/<link rel="stylesheet"[^>]* href="\/([^"]+)">/, (_, name) => `<style>${take(name)}</style>`);
if (files.size > 0) throw new Error(`not in the page: ${[...files.keys()].join(", ")}`);
await Bun.write("dist/sil-racing-sim.html", page);
