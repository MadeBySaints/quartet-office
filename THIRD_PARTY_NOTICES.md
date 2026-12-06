# Third-party notices

Quartet Office includes the following third-party software.

## Electron

The desktop shell is built with [Electron](https://www.electronjs.org/), which is
licensed under the MIT License. The packaged Windows app includes Electron's
`LICENSE.electron.txt` beside the executable.

## Chromium

Electron embeds Chromium. Chromium's third-party licence notices are included in
the packaged app as `LICENSES.chromium.html`.

## Fabric.js 7.4.0

Photos uses [Fabric.js](https://github.com/fabricjs/fabric.js), vendored
unmodified as `vendor/fabric.min.js` and licensed under the MIT License. The
complete notice is in [vendor/fabric.LICENSE](vendor/fabric.LICENSE):

> Copyright (c) 2008-2015 Printio (Juriy Zaytsev, Maxim Chernyak)  
> Copyright (c) 2016-present Andrea Bogazzi, Shachar Nen and Fabric.js
> contributors

## No other runtime libraries

The renderer is plain HTML, CSS and JavaScript. There is no bundler and no npm
runtime dependency beyond the Electron runtime. Development dependencies are
limited to Electron and electron-builder.
