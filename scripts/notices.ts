// Adds the licences of everything in the packed page to its end. They ask for it, and the minifier removes them.
const PAGE = "dist/sil-racing-sim.html";
const NOTICES = { "sil-racing-sim": "LICENSE", "three.js": "node_modules/three/LICENSE", meshoptimizer: "node_modules/meshoptimizer/LICENSE.md" };

const texts = await Promise.all(Object.entries(NOTICES).map(async ([name, path]) => `${name}\n\n${(await Bun.file(path).text()).trim()}`));
// Two hyphens would end the comment.
const notices = texts.join("\n\n\n").replaceAll("--", "- -");
await Bun.write(PAGE, `${await Bun.file(PAGE).text()}\n<!--\n${notices}\n-->\n`);
