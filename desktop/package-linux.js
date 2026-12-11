"use strict";

/* Builds the Linux source build: one x64 AppImage into dist/linux/.

   Linux is a source build, not an installer target: the AppImage has no Start
   Menu entry, no file association and no uninstaller. It is the same bundle and
   the same profile layout the Windows targets use.

   Usage:  npm run package:linux */

const path = require("node:path");
const { APP, FILES } = require("./package-config.js");

const ROOT = path.join(__dirname, "..");

async function packageLinux(){
  const { build, Platform, Arch } = require("electron-builder");
  console.log("\n== building " + APP.name + " (Linux AppImage) ==");

  await build({
    projectDir: ROOT,
    /* CI is not a publishing request; without this electron-builder treats the
       CI environment as an implicit publish and fails when GH_TOKEN is absent. */
    publish: "never",
    targets: Platform.LINUX.createTarget(["AppImage"], Arch.x64),
    config: {
      appId: "com.quartet." + APP.key,
      productName: APP.name,
      copyright: "Quartet Office",
      asar: true,
      files: FILES,
      extraResources: [
        /* Linux reads the 512 px PNG; .ico is a Windows-only format. */
        { from: "assets/icons", to: "icons", filter: ["*.png"] }
      ],
      directories: {
        output: path.join(ROOT, "dist", "linux"),
        buildResources: "build"
      },
      linux: {
        executableName: "quartet-office",
        /* Link the running window to the shipped .desktop file, so the dock
           uses the Quartet icon instead of a generic Electron one. */
        syncDesktopName: true,
        icon: "assets/icons/" + APP.key + ".png",
        category: "Office",
        synopsis: "Docs, Sheets, Slides and Photos in one offline desktop app",
        description: "A local-first office suite: Docs, Sheets, Slides and Photos in one window. No account, no cloud sync and no telemetry.",
        artifactName: "${name}-${version}-${arch}.${ext}"
      }
    }
  });

  console.log("== built " + APP.name + " AppImage ==");
}

packageLinux().catch(error => {
  console.error("\nLinux build failed:");
  console.error(error && error.message ? error.message : error);
  process.exit(1);
});
