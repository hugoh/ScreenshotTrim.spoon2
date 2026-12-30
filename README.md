# ScreenshotTrim

A [Hammerspoon 2](https://github.com/Hammerspoon/Hammerspoon2) Spoon that takes a screenshot, trims the plain border
around its content, and copies the result. Select an area roughly, and paste a tight crop.

- Uses macOS's own area selector or screenshot toolbar
- Keeps the last untrimmed image, so a crop you don't like can be undone
- Copies the screenshot untrimmed when there is no plain border, or nothing but border
- Keeps no other files

macOS's own screenshot shortcuts are not affected.

## Requirements

- Hammerspoon 2 2.0.0 or later, with Screen Recording permission. The first capture asks for it.
- [ImageMagick](https://imagemagick.org): `brew install imagemagick`. Without it, screenshots are copied untrimmed, with
  an alert.

## Install

Add this to your Hammerspoon 2 config:

```js
hs.spoons.use("ScreenshotTrim", {
  source:
    "https://github.com/hugoh/ScreenshotTrim.spoon2/releases/latest/download/ScreenshotTrim.spoon2.zip",
  hotkeys: "default", // capture on cmd+shift+1, restore on cmd+shift+alt+1
});
```

The first time it runs, it downloads and installs the Spoon in the background, with a notification when it is ready.
After that it loads the installed copy.

- **Update**: run `hs.spoons.update("ScreenshotTrim")` in the console, then reload your config.
- **Pin a version**: use a [release](https://github.com/hugoh/ScreenshotTrim.spoon2/releases)'s own zip URL as `source`, and
  its SHA-256, shown on the release page, as `sha256`.
- **Install by hand**: download `ScreenshotTrim.spoon2.zip` from the
  [latest release](https://github.com/hugoh/ScreenshotTrim.spoon2/releases/latest), unzip it, and double-click
  `ScreenshotTrim.spoon2`. `source` is then not needed, but `hs.spoons.update()` can't update it.

Use the release zip, not `source: "hugoh/ScreenshotTrim.spoon2"`: the repository is not a ready-to-run Spoon.

## Configure

The example leaves out `source`: add its options to the `hs.spoons.use()` call above rather than calling it twice.

```js
hs.spoons.use("ScreenshotTrim", {
  config: { margin: 8 },
  hotkeys: {
    capture: [["cmd", "shift"], "1"],
    captureToolbar: [["cmd", "shift"], "2"],
    trim: [["ctrl", "alt", "cmd"], "t"],
    restore: [["cmd", "shift", "alt"], "1"],
  },
});
```

| Hotkey           | Does                                                                              |
| ---------------- | --------------------------------------------------------------------------------- |
| `capture`        | Selects an area, or a window after pressing Space, and copies it trimmed          |
| `captureToolbar` | Opens the screenshot toolbar (see [below](#the-screenshot-toolbar)), then the same |
| `trim`           | Trims the image that is on the clipboard                                          |
| `restore`        | Copies the last image as it was before it was trimmed                             |

Only the actions you list get a hotkey. Each is also a function, such as `hs.spoons.ScreenshotTrim.capture()`.

| Setting      | Default       | Does                                                                       |
| ------------ | ------------- | -------------------------------------------------------------------------- |
| `fuzz`       | `5`           | How different colors can be and still count as the same border, in percent |
| `margin`     | `0`           | How many pixels of the border to keep around the content                   |
| `magickPath` | looked up     | The full path of `magick`, if not installed with Homebrew or MacPorts      |

## The screenshot toolbar

`captureToolbar` opens the same toolbar as macOS's cmd+shift+5, with the same options:

- **Save to** has to be **Clipboard**. The toolbar decides where a screenshot goes, and what it saves elsewhere is not
  trimmed.
- If Return opens Siri instead of taking the screenshot, **Ask Siri** is selected in the toolbar. Click it to turn it
  off.
- If you copy another image while the toolbar is open, and take no screenshot, that image is trimmed. `restore` brings it
  back.

## What it can't trim

A border is trimmed while it is one color. If the selection catches the edge of another window, the sides it touches
may stay untrimmed. Gradients and photos have no plain border.

## Develop

`mise run test` type-checks and tests against [hs2-mock](https://github.com/hugoh/hs2-mock). To run the
working copy: `hs.spoons.load("ScreenshotTrim", { path: "~/Code/hugoh/ScreenshotTrim.spoon2" })`.
