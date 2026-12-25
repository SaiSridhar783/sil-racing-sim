// bun scripts/publish.ts <folder of the site>: adds the packed page to it.
//
// A lap in a link comes out the same only with the car and the firmware it was driven with. So every pair of the two has a folder
// of its own that is never removed; a build that changes only the page replaces its folder. The front page leads to the newest.
import { openBuild } from "../src/host/firmware.ts";

const site = process.argv[2];
const builds = await Promise.all(["rig", "ecu"].map(async (name) => openBuild(name, await Bun.file(`builds/${name}.wasm`).arrayBuffer())));
const folder = builds.map(({ sha }) => sha).join("-");

const icon = `data:image/svg+xml,${encodeURIComponent(await Bun.file("src/ui/icon.svg").text())}`;
let page = await Bun.file("dist/sil-racing-sim.html").text();
const repository = process.env.GITHUB_REPOSITORY;
if (repository) {
  // The licence of the map data wants the table made from it offered to everybody who gets the page.
  const table = /<span id="?table"?>(ODbL)<\/span>/;
  if (!table.test(page)) throw new Error("the page has no place for the link to the circuit's table");
  page = page.replace(table, `<a href="https://github.com/${repository}/blob/${process.env.GITHUB_SHA}/crates/track/src/brands_hatch.rs">$1</a>`);
}
await Bun.write(`${site}/${folder}/index.html`, page);
await Bun.write(`${site}/index.html`, `<!doctype html>
<meta charset="utf-8">
<title>Brakepoint: two race cars, same driver, different firmware</title>
<link rel="icon" href="${icon}">
<style>body { background: #0c0e12; }</style>
<script>location.replace("./${folder}/" + location.hash)</script>
<a href="./${folder}/">Brakepoint</a>
`);
console.log(`${site}/${folder}`);
