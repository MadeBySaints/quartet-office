"use strict";

/* Builds five standalone portable apps into dist/<app>/.

   Every build contains the same UI; the only difference is the bundled
   resources/quartet-app.json, which tells that executable which app to open.
   They all write to the same %APPDATA%\Quartet Office profile.

   electron-builder keeps configuration state in-process, so each app is built
   in its own child process.

   Usage:  npm run package                (all five)
           npm run package -- docs sheets (just those) */

const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const APPS = { office: "Office", docs: "Docs", sheets: "Sheets", slides: "Slides", photos: "Photos" };
const FILES = [
  "index.html",
  "presenter.html",
  "styles.css",
  "js/**/*",
  "vendor/**/*",
  "desktop/main.js",
  "desktop/preload.js",
  "desktop/asset-path.js",
  "desktop/smoke-sheets.js",
  "desktop/smoke-slides.js",
  "package.json"
];

async function packageApp(key){
  const { build, Platform, Arch } = require("electron-builder");
  const name = "Quartet " + APPS[key];
  console.log("\n== building " + name + " ==");

  await build({
    projectDir: ROOT,
    targets: Platform.WINDOWS.createTarget(["portable"], Arch.x64),
    config: {
      appId: "com.quartet." + key,
      productName: name,
      copyright: "Quartet Office",
      asar: true,
      files: FILES,
      extraResources: [
        { from: "build/apps/" + key + ".json", to: "quartet-app.json" },
        /* Unpacked on purpose: nativeImage cannot decode images from inside
           an asar, and each window needs its own taskbar icon. */
        { from: "assets/icons", to: "icons", filter: ["*.ico"] }
      ],
      directories: {
        output: path.join(ROOT, "dist", key),
        buildResources: "build"
      },
      win: {
        artifactName: name + ".exe",
        icon: "assets/icons/" + key + ".ico",
        /* No signing certificate, but the icon and version info are still
           written into the executable itself. */
        signExecutable: false
      }
    }
  });

  console.log("== built " + name + " ==");
}

if(process.argv[2] === "--single"){
  const key = process.argv[3];
  if(!APPS[key]){
    console.error("Unknown app: " + key);
    process.exit(1);
  }
  packageApp(key).catch(error => {
    console.error("\nBuild failed for " + key + ":");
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
      console.error("\nStopped: " + key + " failed to build.");
      process.exit(1);
    }
  }
  console.log("\nAll requested builds finished.");
}
