// Rebuilds the static demo bundle for the landing page.
//
//   node site/demo/build.mjs
//
// Requires the repository's existing node_modules (react, react-dom,
// flexlayout-react, esbuild). The shipped site only needs the generated
// files: site/assets/demo/demo.js and site/assets/demo/demo.css.

import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(here, "..");
const outDir = path.join(site, "assets", "demo");
fs.mkdirSync(outDir, { recursive: true });

const common = {
  bundle: true,
  minify: true,
  legalComments: "none",
  logLevel: "info",
  absWorkingDir: process.cwd(),
};

await build({
  ...common,
  entryPoints: [path.join(here, "src", "demo.jsx")],
  outfile: path.join(outDir, "demo.js"),
  format: "iife",
  platform: "browser",
  target: ["es2019"],
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  banner: {
    js: "/* FlexTerm landing demo. Built from site/demo/src with esbuild. Includes React (MIT) and flexlayout-react (MIT); see site/assets/demo/THIRD-PARTY-NOTICES.txt. */",
  },
});

await build({
  ...common,
  entryPoints: [path.join(here, "src", "demo.css")],
  outfile: path.join(outDir, "demo.css"),
  loader: { ".css": "css" },
});
