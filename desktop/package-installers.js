"use strict";

/* Builds the single per-user NSIS installer into dist/installers/office/.

   It adds what a portable cannot: a Start Menu entry, an uninstaller and Open
   With entries for .docx, .xlsx and .pptx, all pointing at the one executable.
   `perMachine: false` means no elevation and an install under
   %LOCALAPPDATA%\Programs; the profile in %APPDATA%\Quartet Office is
   deliberately kept on uninstall.

   Usage:  npm run installer */

const path = require("node:path");
const { version } = require("../package.json");
const { APP, FILES } = require("./package-config.js");

const ROOT = path.join(__dirname, "..");

async function packageInstaller(){
  const { build, Platform, Arch } = require("electron-builder");
  console.log("\n== building " + APP.name + " installer ==");

  await build({
    projectDir: ROOT,
    /* CI is not a publishing request. Without this electron-builder treats the
       CI environment as an implicit publish and fails when GH_TOKEN is absent. */
    publish: "never",
    targets: Platform.WINDOWS.createTarget(["nsis"], Arch.x64),
    config: {
      appId: "com.quartet." + APP.key,
      productName: APP.name,
      copyright: "Quartet Office",
      asar: true,
      files: FILES,
      extraResources: [
        { from: "assets/icons", to: "icons", filter: ["*.ico"] }
      ],
      directories: {
        output: path.join(ROOT, "dist", "installers", APP.key),
        buildResources: "build"
      },
      win: {
        icon: "assets/icons/" + APP.key + ".ico",
        signExecutable: false
      },
      /* The Open With entries are written by our own include, not
         electron-builder's fileAssociations helper, which always takes over
         the file's default handler. */
      nsis: {
        include: "build/assoc-office.nsh",
        oneClick: false,
        perMachine: false,
        allowElevation: false,
        allowToChangeInstallationDirectory: true,
        createDesktopShortcut: true,
        createStartMenuShortcut: true,
        shortcutName: APP.name,
        menuCategory: "Quartet Office",
        deleteAppDataOnUninstall: false,
        artifactName: APP.name + " Setup " + version + ".exe",
        installerIcon: "assets/icons/" + APP.key + ".ico",
        uninstallerIcon: "assets/icons/" + APP.key + ".ico",
        installerHeaderIcon: "assets/icons/" + APP.key + ".ico"
      }
    }
  });

  console.log("== built " + APP.name + " installer ==");
}

packageInstaller().catch(error => {
  console.error("\nInstaller build failed:");
  console.error(error && error.message ? error.message : error);
  process.exit(1);
});
