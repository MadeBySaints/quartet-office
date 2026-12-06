"use strict";

/* Builds per-user NSIS installers into dist/installers/<key>/.

   The portable exes stay the default (`npm run package`). These installers add
   what a portable cannot: a Start Menu group, an uninstaller, and a file
   association for the app's native format. `perMachine: false` means no
   elevation and an install under %LOCALAPPDATA%\Programs; the profile in
   %APPDATA%\Quartet Office is deliberately kept on uninstall.

   Usage:  npm run installer                (all five)
           npm run installer -- docs        (just one) */

const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { version } = require("../package.json");

const ROOT = path.join(__dirname, "..");
const APPS = { office: "Office", docs: "Docs", sheets: "Sheets", slides: "Slides", photos: "Photos" };

const FILES = [
  "index.html",
  "styles.css",
  "js/**/*",
  "vendor/**/*",
  "desktop/main.js",
  "desktop/preload.js",
  "desktop/asset-path.js",
  "package.json"
];

/* Only the formats an app actually writes. Office and Photos open no single
   document type, so their installers register no association. Windows still
   asks the user to confirm a default app the first time a file is opened. */
const ASSOCIATIONS = {
  docs: [{ ext: "docx", name: "Word document", description: "Quartet document", role: "Editor" }],
  sheets: [{ ext: "xlsx", name: "Excel workbook", description: "Quartet workbook", role: "Editor" }],
  slides: [{ ext: "pptx", name: "PowerPoint presentation", description: "Quartet deck", role: "Editor" }]
};

async function packageInstaller(key){
  const { build, Platform, Arch } = require("electron-builder");
  const name = "Quartet " + APPS[key];
  console.log("\n== building " + name + " installer ==");

  await build({
    projectDir: ROOT,
    targets: Platform.WINDOWS.createTarget(["nsis"], Arch.x64),
    config: {
      appId: "com.quartet." + key,
      productName: name,
      copyright: "Quartet Office",
      asar: true,
      files: FILES,
      extraResources: [
        { from: "build/apps/" + key + ".json", to: "quartet-app.json" },
        { from: "assets/icons", to: "icons", filter: ["*.ico"] }
      ],
      directories: {
        output: path.join(ROOT, "dist", "installers", key),
        buildResources: "build"
      },
      win: {
        icon: "assets/icons/" + key + ".ico",
        signExecutable: false
      },
      fileAssociations: ASSOCIATIONS[key] || [],
      nsis: {
        oneClick: false,
        perMachine: false,
        allowElevation: false,
        allowToChangeInstallationDirectory: true,
        createDesktopShortcut: true,
        createStartMenuShortcut: true,
        shortcutName: name,
        menuCategory: "Quartet Office",
        deleteAppDataOnUninstall: false,
        artifactName: name + " Setup " + version + ".exe",
        installerIcon: "assets/icons/" + key + ".ico",
        uninstallerIcon: "assets/icons/" + key + ".ico",
        installerHeaderIcon: "assets/icons/" + key + ".ico"
      }
    }
  });

  console.log("== built " + name + " installer ==");
}

if(process.argv[2] === "--single"){
  const key = process.argv[3];
  if(!APPS[key]){
    console.error("Unknown app: " + key);
    process.exit(1);
  }
  packageInstaller(key).catch(error => {
    console.error("\nInstaller build failed for " + key + ":");
    console.error(error && error.message ? error.message : error);
    process.exit(1);
  });
} else {
  const only = process.argv.slice(2).filter(a => a.charAt(0) !== "-");
  const keys = Object.keys(APPS).filter(k => !only.length || only.indexOf(k) !== -1);
  if(!keys.length){
    console.error("No matching app. Choose from: " + Object.keys(APPS).join(", "));
    process.exit(1);
  }
  for(const key of keys){
    const result = spawnSync(process.execPath, [__filename, "--single", key], {
      stdio: "inherit",
      cwd: ROOT
    });
    if(result.status !== 0){
      console.error("\nStopped: " + key + " installer failed to build.");
      process.exit(1);
    }
  }
  console.log("\nAll requested installer builds finished.");
}
