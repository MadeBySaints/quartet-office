"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const { APP, FILES, ASSOCIATIONS } = require("../desktop/package-config.js");

test("both Windows targets build the one Quartet Office app", () => {
  assert.equal(APP.key, "office");
  assert.equal(APP.name, "Quartet Office");
  assert.deepEqual(Object.keys(require("../desktop/package-config.js")).sort(),
    ["APP", "ASSOCIATIONS", "FILES"]);

  const manifest = require("../package.json");
  assert.deepEqual(Object.keys(manifest.scripts).sort(),
    ["installer", "package", "package:linux", "shortcuts", "start", "test"]);
  assert.equal(manifest.version, "3.1.0");
});

test("the shared manifest keeps the presenter and both smoke probes", () => {
  ["index.html", "presenter.html", "desktop/main.js", "desktop/preload.js",
    "desktop/asset-path.js", "desktop/smoke-sheets.js", "desktop/smoke-slides.js",
    "package.json"].forEach(file => {
    assert.ok(FILES.indexOf(file) !== -1, file + " must be packaged");
  });
});

test("the one app registers all three native formats", () => {
  assert.deepEqual(ASSOCIATIONS.map(a => a.ext), ["docx", "xlsx", "pptx"]);
  assert.equal(ASSOCIATIONS[0].progId, "Quartet.Docs.Document");
  assert.equal(ASSOCIATIONS[1].progId, "Quartet.Sheets.Workbook");
  assert.equal(ASSOCIATIONS[2].progId, "Quartet.Slides.Presentation");
  const ids = ASSOCIATIONS.map(a => a.progId);
  assert.equal(new Set(ids).size, ids.length, "each format needs its own ProgID");
});

test("the installer registers Open With entries on the one exe and removes them", () => {
  const include = fs.readFileSync(path.join(ROOT, "build", "assoc-office.nsh"), "utf8");
  ASSOCIATIONS.forEach(assoc => {
    assert.ok(include.includes('!insertmacro QuartetFormat ".' + assoc.ext + '" "' + assoc.progId + '"'),
      "install must register ." + assoc.ext);
    assert.ok(include.includes('!insertmacro QuartetForget ".' + assoc.ext + '" "' + assoc.progId + '"'),
      "uninstall must clear ." + assoc.ext);
    assert.ok(include.includes('DeleteRegValue HKCU "Software\\Classes\\${EXT}\\OpenWithProgids" "${PROGID}"'),
      "uninstall must delete the Open With value for ." + assoc.ext);
    assert.ok(include.includes('WriteRegNone HKCU "Software\\Classes\\${EXT}\\OpenWithProgids" "${PROGID}"'),
      "install must add the Open With value for ." + assoc.ext);

    /* The guarded cleanup reads both default locations and only removes the
       value when it is ours, so an unrelated handler is never deleted. */
    assert.ok(include.includes('ReadRegStr $R9 HKCU "Software\\Classes\\${EXT}" ""'));
    assert.ok(include.includes('StrCmp $R9 "${PROGID}" 0 +2'));
    assert.ok(include.includes('ReadRegStr $R9 HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\${EXT}\\UserChoice" "ProgId"'));
  });
  assert.ok(include.includes('"$INSTDIR\\Quartet Office.exe" "%1"'),
    "every format must open the one installed exe");
  assert.doesNotMatch(include, /WriteReg\w* HKCU "Software\\Classes\\.docx" ""/,
    "must not write the default handler");

  /* Upgrading from the five-app 2.4.1 install must leave one visible app. */
  assert.match(include, /!macro customPageAfterChangeDir/);
  assert.match(include, /Function QuartetLegacyCount/);
  assert.match(include, /Function QuartetLegacyExec/);
  assert.match(include, /\/KEEP_APP_DATA/);
  assert.match(include, /_\?=\$R2/, "the legacy uninstaller must run in place so the setup waits");
  assert.match(include, /Remove the old Quartet apps/, "the cleanup page needs its own header");
  assert.match(include, /!macro customInit/);
  assert.match(include, /\$\{Silent\}/, "a silent upgrade must still clean up");
  const officeAt = include.indexOf('StrCmp $R3 "Quartet Office"');
  assert.ok(officeAt !== -1, "the old launcher must be detected");
  const officeBlock = include.slice(officeAt, officeAt + 420);
  assert.match(officeBlock, /DisplayVersion/);
  assert.match(officeBlock, /StrCmp \$R3 "2\."/, "only a 2.x launcher may be removed");
  ["Docs", "Sheets", "Slides", "Photos"].forEach(label => {
    assert.ok(include.includes('StrCmp $R3 "Quartet ' + label + '"'),
      "upgrade must detect the retired " + label + " install by name prefix");
    assert.ok(include.includes('Delete "$SMPROGRAMS\\Quartet Office\\Quartet ' + label + '.lnk"'),
      "installer must remove the retired " + label + " Start Menu shortcut");
    assert.ok(include.includes('Delete "$DESKTOP\\Quartet ' + label + '.lnk"'),
      "installer must remove the retired " + label + " desktop shortcut");
  });
});

test("the builders share one manifest and never publish from CI", () => {
  ["package-apps.js", "package-installers.js", "package-linux.js"].forEach(file => {
    const source = fs.readFileSync(path.join(ROOT, "desktop", file), "utf8");
    assert.match(source, /require\("\.\/package-config\.js"\)/);
    assert.match(source, /files: FILES/);
    assert.match(source, /publish: "never"/, file + " must not publish from CI");
    assert.match(source, /com\.quartet\./);
  });
  const installers = fs.readFileSync(path.join(ROOT, "desktop", "package-installers.js"), "utf8");
  assert.doesNotMatch(installers, /fileAssociations\s*:/);
  assert.match(installers, /include: "build\/assoc-office\.nsh"/);
  assert.match(installers, /shortcutName: APP\.name/);

  const linux = fs.readFileSync(path.join(ROOT, "desktop", "package-linux.js"), "utf8");
  assert.match(linux, /Platform\.LINUX\.createTarget\(\["AppImage"\], Arch\.x64\)/,
    "the Linux target must be an x64 AppImage");
  assert.match(linux, /icon: "assets\/icons\/" \+ APP\.key \+ "\.png"/,
    "the Linux package must use the PNG icon");
  assert.match(linux, /output: path\.join\(ROOT, "dist", "linux"\)/);
  assert.doesNotMatch(linux, /ASSOCIATIONS/, "Linux has no file association registration");
});

test("the window icon uses the PNG off Windows", () => {
  const main = fs.readFileSync(path.join(ROOT, "desktop", "main.js"), "utf8");
  assert.match(main, /process\.platform === "win32" \? "office\.ico" : "office\.png"/,
    "the window icon must fall back to the 512 px PNG on Linux");
});

test("the shell keeps every program behind one tabbed window", () => {
  const main = fs.readFileSync(path.join(ROOT, "desktop", "main.js"), "utf8");
  assert.match(main, /quartet:go-app/);
  assert.match(main, /function showApp\(/);
  assert.doesNotMatch(main, /\?app=/);
  assert.doesNotMatch(main, /requestSingleInstanceLock\(\{/);

  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  /* The tablist must contain only tabs: the rail also has search and footer
     buttons, which belong outside it. */
  assert.match(html, /<div class="rail-tabs" role="tablist"[^>]*>/);
  assert.doesNotMatch(html, /<aside class="rail" role="tablist"/);
  assert.equal((html.match(/class="rail-btn[^"]*"[^>]*role="tab"/g) || []).length, 5,
    "the rail carries five program tabs");
  assert.match(html, /data-app="docs" role="tab" aria-selected="true"/);

  const bridge = fs.readFileSync(path.join(ROOT, "js", "bridge.js"), "utf8");
  assert.doesNotMatch(bridge, /detached\(/, "one window leaves no detached hand-off path");
  assert.doesNotMatch(bridge, /desktop\.openApp/, "hand-off must stay in the current window");

  const preload = fs.readFileSync(path.join(ROOT, "desktop", "preload.js"), "utf8");
  assert.match(preload, /onOpenApp\(callback\)/);
  assert.match(preload, /quartet:go-app/);
});

test("startup resumes the last program or the chosen Docs landing", () => {
  const shared = fs.readFileSync(path.join(ROOT, "js", "shared.js"), "utf8");
  assert.match(shared, /store\.set\("lastApp", app\)/, "switching tabs must remember the program");
  assert.match(shared, /store\.get\("startApp", "last"\)/, "startup must honour the Docs/last choice");
  assert.match(shared, /Always start on Docs/, "the palette must offer the fixed Docs landing");
  assert.match(shared, /Start on the last program tab/, "the palette must offer the resuming landing");
  assert.match(shared, /APPS\.forEach\(app => items\.unshift/, "the palette must jump to every program");
});

test("connector credentials are encrypted at rest and legacy files migrate", () => {
  const main = fs.readFileSync(path.join(ROOT, "desktop", "main.js"), "utf8");
  assert.match(main, /safeStorage\.encryptString/, "credentials must use the OS keystore");
  assert.match(main, /safeStorage\.decryptString/);
  assert.match(main, /CONNECTOR_STORE/);
  assert.match(main, /fs\.renameSync\(temp, CONNECTOR_FILE\)/, "the encrypted replacement must be atomic");
  assert.match(main, /SMOKE_CONNECTORS_MIGRATION/, "the smoke must exercise a legacy plaintext file");
  assert.match(main, /SMOKE_CONNECTORS_RESTART/, "the packaged restart mode must report its result");
  assert.match(main, /connectors\.encrypted/, "the smoke must assert the raw file is encrypted");
});

test("the packaged smoke relaunches the connector store", () => {
  const main = fs.readFileSync(path.join(ROOT, "desktop", "main.js"), "utf8");
  assert.match(main, /spawn\(process\.execPath/, "the smoke must start the packaged exe again");
  assert.match(main, /--smoke-connectors-restart/);
  assert.match(main, /restart-smoke/);
  assert.match(main, /QUARTET_USER_DATA: profile/);
  assert.match(main, /app\.quit\(\)/, "the child must flush the safeStorage key on exit");
});

test("the app reports bugs through the public issue tracker", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  assert.match(html, /id="report-issue"[^>]*>Report an issue</);
  const shared = fs.readFileSync(path.join(ROOT, "js", "shared.js"), "utf8");
  assert.match(shared, /github\.com\/MadeBySaints\/quartet-office\/issues\/new/);
  assert.match(shared, /window\.desktop\.openExternal\(ISSUE_URL\)/);
});

test("the packaged app carries its licence and public notices", () => {
  ["README.md", "LICENSE", "THIRD_PARTY_NOTICES.md"].forEach(file => {
    assert.ok(FILES.indexOf(file) !== -1, file + " must be packaged");
  });
  assert.equal(require("../package.json").license, "MIT");
  assert.match(fs.readFileSync(path.join(ROOT, "LICENSE"), "utf8"), /MIT License/);
});

test("the source build is a double-click script with no signing step", () => {
  const command = fs.readFileSync(path.join(ROOT, "build.cmd"), "utf8");
  assert.match(command, /build\.ps1/);
  assert.match(command, /ExecutionPolicy Bypass/);

  const script = fs.readFileSync(path.join(ROOT, "build.ps1"), "utf8");
  assert.match(script, /@\("ci", "--no-audit", "--no-fund"\)/);
  assert.match(script, /@\("test"\)/);
  assert.match(script, /@\("run", "package"\)/);
  assert.match(script, /@\("run", "installer"\)/);
  assert.doesNotMatch(script, /signtool/i, "the source build must not sign");

  const linuxScript = fs.readFileSync(path.join(ROOT, "build.sh"), "utf8");
  assert.match(linuxScript, /npm ci --no-audit --no-fund/);
  assert.match(linuxScript, /npm test/);
  assert.match(linuxScript, /npm run package:linux/);
  assert.doesNotMatch(linuxScript, /signtool/i, "the Linux build must not sign");

  const guide = fs.readFileSync(path.join(ROOT, "BUILDING.md"), "utf8");
  assert.match(guide, /build\.cmd/);
  assert.match(guide, /Node\.js 20/);
  assert.match(guide, /SmartScreen/);
  assert.match(fs.readFileSync(path.join(ROOT, "README.md"), "utf8"), /Build it yourself/);
});

test("the Linux workflow builds the AppImage on a clean runner", () => {
  const workflow = fs.readFileSync(path.join(ROOT, ".github", "workflows", "linux.yml"), "utf8");
  assert.match(workflow, /runs-on: ubuntu-latest/);
  assert.match(workflow, /npm run package:linux/);
  assert.match(workflow, /quartet-office-linux-appimage/);
  assert.match(workflow, /if-no-files-found: error/);
});

test("the clean-runner workflow verifies the installer and marks the card", () => {
  const workflow = fs.readFileSync(path.join(ROOT, ".github", "workflows", "installers.yml"), "utf8");
  assert.match(workflow, /runs-on: windows-latest/);
  assert.match(workflow, /npm run installer/);
  assert.doesNotMatch(workflow, /Build all five/);
  assert.match(workflow, /\.\/desktop\/verify-installers\.ps1/);

  const checks = fs.readFileSync(path.join(ROOT, ".github", "workflows", "checks.yml"), "utf8");
  assert.match(checks, /Quartet Office\.exe"/, "CI must smoke the single-window shell");
  assert.match(checks, /-Wait -PassThru/, "CI must wait for the GUI-subsystem smoke run");
  assert.match(checks, /if \(\$smoke\.ExitCode -ne 0\)/, "a failed smoke must fail the job");
  assert.match(workflow, /\.\/desktop\/verify-upgrade\.ps1/);
  assert.match(workflow, /shell: powershell/);
  assert.ok(workflow.indexOf("verify-upgrade.ps1") < workflow.indexOf("verify-installers.ps1"),
    "the upgrade fixture must run before the clean-install verifier");
  assert.match(workflow, /secrets\.BOARDHYDRA_API_KEY/);
  assert.match(workflow, /dueComplete = \$true/);
  assert.match(workflow, /if \(\$card\.dueComplete -ne \$true\)/);
  assert.match(workflow, /if: success\(\) && github\.ref == 'refs\/heads\/main' && github\.event_name != 'pull_request'/);

  const verifier = fs.readFileSync(path.join(ROOT, "desktop", "verify-installers.ps1"), "utf8");
  assert.match(verifier, /\$name = "Quartet Office"/);
  assert.match(verifier, /if \(\$env:CI -ne "true"\)/);
  assert.match(verifier, /Start Menu/);
  assert.match(verifier, /Uninstall "/);
  assert.doesNotMatch(verifier, /five installers/);
  // An Electron app is several same-named processes; the window owner may not
  // be first, so the verifier must scan every candidate.
  assert.match(verifier, /foreach \(\$candidate in \$candidates\)/);
  assert.doesNotMatch(verifier, /Get-Process -Name \$name[^\r\n]*Select-Object -First/);
  assert.match(verifier, /\$ownerPath -ieq \$target/);
  assert.match(verifier, /\$title -eq \$name/);

  ASSOCIATIONS.forEach(assoc => {
    assert.ok(verifier.includes('Ext = "' + assoc.ext + '"; ProgId = "' + assoc.progId + '"'),
      "verifier must check ." + assoc.ext + " -> " + assoc.progId);
  });
  assert.match(verifier, /\$command -like/);
  assert.match(verifier, /desktop shortcut already exists/);
  assert.match(verifier, /ProgID already exists/);
  assert.match(verifier, /Open With entry already exists/);
  assert.match(verifier, /desktop shortcut was not created/);
  assert.match(verifier, /desktop shortcut survived uninstall/);
  assert.match(verifier, /Start Menu shortcut survived uninstall/);
  assert.match(verifier, /Uninstall left the Start Menu group/);
  assert.match(verifier, /\$sentinel = Join-Path \$profileDir/);
  assert.match(verifier, /Uninstall removed/);

  const upgrade = fs.readFileSync(path.join(ROOT, "desktop", "verify-upgrade.ps1"), "utf8");
  assert.match(upgrade, /if \(\$env:CI -ne "true"\)/);
  assert.match(upgrade, /QuartetFixtureOffice/);
  assert.match(upgrade, /QuartetFixtureOffice3/, "a v3 decoy must prove the version guard");
  assert.match(upgrade, /Install-Interactive/);
  assert.match(upgrade, /Install-Silent/);
  assert.match(upgrade, /Get-CheckState/);
  assert.match(upgrade, /Get-HeaderText/);
  assert.match(upgrade, /Send-Idok/);
  assert.match(upgrade, /Resolve-AppDir/, "the interactive /D path gets an app folder appended");
  assert.match(upgrade, /0x00F5/, "clicks must post BM_CLICK to the active button");
  assert.match(upgrade, /0x00F0/, "the checkbox must be read with BM_GETCHECK");
  assert.match(upgrade, /ClassName -like/, "a label containing Install must not be clicked");
  assert.match(upgrade, /\/KEEP_APP_DATA/);
  assert.match(upgrade, /Assert-Profile/);
  assert.match(upgrade, /Assert-Associations/);
  assert.match(upgrade, /Assert-Shortcuts/, "the upgrade must leave one Start Menu and one desktop shortcut");
  assert.match(upgrade, /Get-ChildItem -Path \$startMenu -Filter \*\.lnk/, "the Start Menu group must hold exactly one shortcut");
});
