# Build Quartet Office from source

Quartet Office is distributed as **source code, not prebuilt executables**.
You build it on your own Windows or Linux PC, so the program you run was
compiled on that machine and has no downloaded-file mark. There is no
code-signing step.

## Quick start (double-click)

1. **Get the source.**
   - **Recommended:** clone with Git so Windows does not mark the script as a
     downloaded file:
     ```bash
     git clone https://github.com/MadeBySaints/quartet-office.git
     ```
   - Or use **Code → Download ZIP** on GitHub, then **Extract All** to a normal
     folder. Before extracting, right-click the ZIP → **Properties** → tick
     **Unblock** → **Apply** if Windows shows that option.
2. Open the extracted `quartet-office` folder.
3. **Double-click `build.cmd`.**
4. Wait for the console to finish. It runs the test suite, builds the portable
   app and builds the installer.
5. The console prints the two output paths and offers to open the folder.

There is no administrator prompt and nothing is installed system-wide. The
finished files are unsigned. Because they were built locally, Windows did not
attach a Mark-of-the-Web to them; this normally avoids SmartScreen's
downloaded-file warning. It is **not** a guarantee against antivirus heuristics
or Windows Smart App Control.

## Linux source build

Linux is source-only: there is no installer and no published binary. Build one
AppImage with the script:

```bash
chmod +x build.sh
./build.sh
```

The script checks for Node.js 20+ and npm (install them from
<https://nodejs.org/en/download>), runs `npm ci`, the full test suite and
`npm run package:linux`, then prints the AppImage path and its SHA-256. Your
documents live in `~/.config/Quartet Office`, outside the build folder.

Run the AppImage directly, or use the unpacked binary when you want console
output:

```bash
dist/linux/quartet-office-3.1.0-x86_64.AppImage
dist/linux/linux-unpacked/quartet-office
```

An AppImage needs FUSE. If the system does not have it, start the AppImage with
`--appimage-extract-and-run`.

Linux has no Start Menu entry, uninstaller or `.docx`/`.xlsx`/`.pptx` Open With
entries; open files from inside the app. Connector credentials use the system
keyring (`libsecret` or `gnome-keyring`). If none is available, Quartet refuses
to save the credential rather than writing it in plain text.

## What the builder does

`build.cmd` runs `build.ps1` with a one-process PowerShell execution-policy
bypass. The script:

1. Refuses to run anywhere except Windows.
2. Looks for Node.js 20 or newer.
3. If it cannot find one, downloads the official **Node.js 22.23.5 x64 ZIP**
   from `nodejs.org` into `.build/` and verifies its pinned SHA-256
   (`4a191082e9706866830379d577d2cc8a50c776fcd9436a8d061b063ed0d9a0e3`).
   It does not install Node system-wide and does not need administrator rights.
4. Runs `npm ci`, which installs exactly the dependencies in `package-lock.json`.
5. Runs `npm test` (the full 103-test suite).
6. Runs `npm run package` for the portable app.
7. Runs `npm run installer` for the per-user NSIS setup.

The only npm packages are Electron and electron-builder; the renderer has no
framework, bundler or runtime package. Fabric.js is vendored in the repository.

On Linux, `build.sh` does the same `npm ci` → `npm test` → package steps with
the system Node. It does not download a private Node runtime.

## Outputs

| File | What it is |
| --- | --- |
| `dist\office\Quartet Office.exe` | Portable executable |
| `dist\office\win-unpacked\Quartet Office.exe` | Unpacked Electron app |
| `dist\installers\office\Quartet Office Setup 3.1.0.exe` | Per-user installer |
| `dist/linux/quartet-office-3.1.0-x86_64.AppImage` | Linux source build; one file to run |
| `dist/linux/linux-unpacked/quartet-office` | Unpacked Linux app (console output works here) |

The installer creates a **Quartet Office** Start Menu entry and optional Open
With entries for `.docx`, `.xlsx` and `.pptx`. It does not change your default
handler. Your documents and settings live in `%APPDATA%\Quartet Office`, outside
the build folder, so rebuilding or deleting the source folder does not delete
them. The Linux AppImage is a source build: no installer, Start Menu entry or
file associations, and its profile is `~/.config/Quartet Office`.

## Verified source distribution

The published v3.0.0 source ZIP was extracted into a fresh folder and built on a
clean profile with no `node` or `npm` on `PATH`. `build.cmd` downloaded the
private Node 22.23.5 ZIP, matched the pinned SHA-256 above, ran all 101 tests,
produced both outputs, and the packaged `--smoke` run exited 0. That clean-profile
check covers the Windows script. The Linux target is built by `build.sh` and by
`.github/workflows/linux.yml`, which uploads the AppImage and checks that the
unpacked binary exists.

## Requirements

- Windows 10 or Windows 11, 64-bit, or Linux x64 with Node.js 20+ and npm.
- Internet access for the first build: Node.js if needed, npm packages, Electron,
  and the NSIS toolchain.
- About 1 GB free for the download cache, `node_modules`, and build output.
- No Git required if you use the ZIP download; Git makes updates easier and
  avoids the downloaded-script prompt.
- No Visual Studio, Python or administrator access is required.

## Build time

The first build commonly takes 5–10 minutes because it downloads Electron and
the installer toolchain. Later builds reuse the npm cache and are faster.
`npm ci` still verifies/reinstalls `node_modules` each time.

## Manual build

If you already have Node.js 20+ and prefer a terminal:

```bash
npm ci
npm test
npm run package
npm run installer
```

On Linux, run `npm test` and `npm run package:linux` instead: `package` and
`installer` are Windows targets.

Run the portable build directly:

```bash
dist\office\win-unpacked\Quartet Office.exe
```

Run the Linux unpacked build directly:

```bash
dist/linux/linux-unpacked/quartet-office
```

## Updating

From a clone:

```bash
git pull
```

Then double-click `build.cmd` again. Your profile in
`%APPDATA%\Quartet Office` is untouched.

If you used a ZIP, download the newer ZIP, extract it to a new folder, and build
there. Do not copy an old `node_modules` or `dist` folder over a new checkout.

## Is this safe?

Building from source avoids trusting a maintainer-provided binary, but it does
not make the code automatically safe:

- Use the public repository and a release tag or commit you intend to build.
- `npm ci` is used so dependency versions come from `package-lock.json`.
- The private Node runtime is checked against the hash shown above before it is
  extracted.
- The resulting app is still unsigned, so Windows cannot verify a publisher.
- Your antivirus can still scan or block an unsigned Electron app. Do not disable
  security software to work around that; report the false positive instead.

The app itself has no telemetry, accounts or cloud sync. Connector credentials
are stored only in the OS-encrypted profile and are never part of this repo.

## Troubleshooting

### “Windows protected your PC” when opening `build.cmd`

This is the downloaded-file warning, not a build failure. Close the prompt,
open the source with `git clone` instead, or right-click the downloaded ZIP →
**Properties** → **Unblock** before extracting. This warning is about the
downloaded source archive; the Quartet `.exe` produced locally is not marked as
downloaded.

### PowerShell says scripts are disabled

Use `build.cmd`; it invokes PowerShell with `-ExecutionPolicy Bypass` for that
one process. Do not change the machine-wide execution policy just to build.

### `node` is old or missing

The builder downloads a private Node 22.23.5 automatically. If `nodejs.org` is
blocked, install Node.js 20 LTS or newer from
<https://nodejs.org/en/download> and run `build.cmd` again. The builder uses an
existing supported Node instead of downloading.

### `npm ci` fails

- Check the internet connection and any corporate proxy settings.
- Delete `.build` and try again if the Node download was interrupted.
- `npm ci` deliberately removes and reinstalls `node_modules`; do not run
  `npm install` to “fix” a lockfile mismatch. Update the lockfile only when
  changing dependencies as a contributor.
- If Electron's download is blocked, configure your normal npm/Electron mirror
  in your own npm config. Do not commit proxy credentials.

### The installer build fails

The portable app may already exist even if the installer step fails. Read the
first error in the console; NSIS is downloaded on first use, so a blocked
download is the usual cause. You can still run the portable executable.

### Long paths or antivirus locks

Enable Windows long-path support if extraction fails, and keep the checkout in a
short path such as `C:\src\quartet-office`. If antivirus quarantines a build
output, restore it only after checking the file and report the detection; do not
disable real-time protection globally.

### Linux: `build.sh` stops with “This builder is for Linux”

That is the wrong script. On Windows use `build.cmd`; on Linux run `./build.sh`.

### Linux: the AppImage will not start

An AppImage needs FUSE. Install your distribution's FUSE package, or start the
file with `--appimage-extract-and-run`.

### Linux: connector credentials will not save

`safeStorage` needs a system keyring (`libsecret` or `gnome-keyring`). Start a
keyring session and save the credential again. Without one, Quartet reports the
failure and does not fall back to plain text.

### Clean rebuild

Close any running Quartet window, then delete `node_modules` and `dist` (and
`.build` if the Node download is suspect) and double-click `build.cmd` again.

## Reporting a build problem

Open an issue with:

- your OS and architecture,
- whether you used Git or the ZIP,
- the full console error (remove any personal paths if you prefer),
- the Node version printed by the builder or `node -v`.

Never include credentials, private document contents or a connector token.
