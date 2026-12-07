# Contributing

Thanks for helping with Quartet Office.

## Before you start

- Read [AGENTS.md](AGENTS.md) for the architecture and hard rules, and
  [wiki.md](wiki.md) for the data model and packaging notes.
- Keep the project dependency-light: vanilla JS in the renderer, no framework,
  no bundler, and no npm runtime dependency beyond the vendored Fabric.js file.
- Never commit a real credential, a `%APPDATA%\Quartet Office` profile, a
  generated build in `dist/`, or a sample document containing private data.

## Development

```bash
npm ci
npm test
npm start
```

For a source build with both outputs, run `build.cmd` from the repository root
(it downloads a private Node runtime if Node 20+ is not installed).

To check the packaged shell, build it and run the headless smoke test:

```bash
npm run package
QUARTET_USER_DATA="$TEMP/qo-smoke" \
  "dist/office/win-unpacked/Quartet Office.exe" --smoke
```

The smoke run uses a scratch profile and must exit 0. On Git Bash, prefix it
with `env -u NODE_OPTIONS` if your shell exports `NODE_OPTIONS`.

## Pull requests

- Keep a change focused; use a separate PR for unrelated cleanup.
- Preserve existing storage keys and file formats. Widen shapes additively and
  add a migration in `js/shared.js` when a key must change.
- Add or update a test for behavior changes, especially ZIP/OOXML output,
  formula evaluation, migration or path handling.
- Run `npm test` and the packaged smoke before opening the PR.
- Describe the user-visible effect and any limitation honestly. A screenshot is
  welcome for UI changes.

By submitting a pull request you agree that your contribution is licensed under
the project's [MIT License](LICENSE).
