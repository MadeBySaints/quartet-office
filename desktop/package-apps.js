"use strict";

/* Builds the single portable app into dist/office/Quartet Office.exe.

   Every program lives in that one window behind a tab strip, so there is one
   identity, one profile and one executable to launch.

   Usage:  npm run package */

const path = require("node:path");
const { APP, FILES } = require("./package-config.js");

const ROOT = path.join(__dirname, "..");

async function packageApp(){
  const { build, Platform, Arch } = require("electron-builder");
  console.log("\n== building " + APP.name + " (portable) ==");

  await build({
    projectDir: ROOT,
    /* CI builds are not releases. Without this electron-builder treats the CI
       environment as an implicit publish and fails when GH_TOKEN is absent. */
    publish: "never",
    targets: Platform.WINDOWS.createTarget(["portable"], Arch.x64),
    config: {
      appId: "com.quartet." + APP.key,
      productName: APP.name,
      copyright: "Quartet Office",
      asar: true,
      files: FILES,
      extraResources: [
        /* Unpacked on purpose: nativeImage cannot decode images from inside
           an asar, and the window needs its taskbar icon. */
        { from: "assets/icons", to: "icons", filter: ["*.ico"] }
      ],
      directories: {
        output: path.join(ROOT, "dist", APP.key),
        buildResources: "build"
      },
      win: {
        artifactName: APP.name + ".exe",
        icon: "assets/icons/" + APP.key + ".ico",
        /* No signing certificate, but the icon and version info are still
           written into the executable itself. */
        signExecutable: false
      }
    }
  });

  console.log("== built " + APP.name + " ==");
}

packageApp().catch(error => {
  console.error("\nBuild failed:");
  console.error(error && error.message ? error.message : error);
  process.exit(1);
});
