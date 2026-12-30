// @ts-check
const { name } = require("./spoon.json");
const { createLog } = require("./lib/vendor/hs2-kit.js");

const SCREENCAPTURE = "/usr/sbin/screencapture";
// Homebrew on Apple silicon and Intel, then MacPorts.
const MAGICK_PATHS = [
  "/opt/homebrew/bin/magick",
  "/usr/local/bin/magick",
  "/opt/local/bin/magick",
];
const MAGICK_TIMEOUT = 30;
// Less than this is not a screenshot's content, but noise in a blank area.
const MIN_SIDE = 16;
const ERROR_DURATION = 6;

const log = createLog(name);

/**
 * The untrimmed image of the last capture.
 * @type {string | null}
 */
let original = null;
let busy = false;

/** @param {string} text */
const say = (text) => hs.ui.alert(text).show();

/** @param {string} text */
function fail(text) {
  log.error(text);
  hs.ui.alert(text).duration(ERROR_DURATION).show();
}

/** @param {unknown} error */
const reason = (error) => {
  const { stderr, message } =
    /** @type {{ stderr?: string, message: string }} */ (error);
  return stderr?.trim() || message;
};

/** @param {string} label */
const tempFile = (label) => `${hs.fs.tempDirectory()}${name}-${label}.png`;

/**
 * An empty place for a new image. There are two, used in turn, so that a
 * cancelled capture does not cost the last original.
 */
function newFile() {
  const file = tempFile("1") === original ? tempFile("2") : tempFile("1");
  hs.fs.deletePath(file);
  return file;
}

/** @param {string} file */
function keepOriginal(file) {
  if (original) hs.fs.deletePath(original);
  original = file;
}

/** @param {string} file */
function copyImage(file) {
  const image = HSImage.fromPath(file);
  if (!image || !hs.pasteboard.writeImage(image)) fail(`Cannot copy ${file}`);
}

/**
 * The image on the clipboard, or null. Files copied in Finder come with their
 * icon, which is not one.
 */
const clipboardImage = () =>
  hs.pasteboard.hasType("public.file-url") ? null : hs.pasteboard.readImage();

function findMagick() {
  const { magickPath } = ScreenshotTrim;
  const found = (magickPath ? [magickPath] : MAGICK_PATHS).find((path) =>
    hs.fs.exists(path),
  );
  if (found) return found;
  throw new Error(
    magickPath
      ? `ImageMagick is not at ${magickPath}`
      : "ImageMagick not found. Run: brew install imagemagick",
  );
}

/**
 * The part of an image to keep, as ImageMagick geometry.
 * @param {string} measured "width height" of the image, then the box of its content
 * @returns {string | null} null when there is nothing to trim
 */
function cropGeometry(measured) {
  const match = /^(\d+) (\d+) (\d+)x(\d+)\+(\d+)\+(\d+)/.exec(measured);
  if (!match) throw new Error(`Unexpected ImageMagick output: ${measured}`);
  const [fullWidth, fullHeight, width, height, x, y] = match
    .slice(1)
    .map(Number);
  if (width < MIN_SIDE || height < MIN_SIDE) return null;

  const { margin } = ScreenshotTrim;
  const left = Math.max(0, x - margin);
  const top = Math.max(0, y - margin);
  const right = Math.min(fullWidth, x + width + margin);
  const bottom = Math.min(fullHeight, y + height + margin);
  if (right - left === fullWidth && bottom - top === fullHeight) return null;
  return `${right - left}x${bottom - top}+${left}+${top}`;
}

/**
 * @param {string} file
 * @returns {Promise<string | null>} the trimmed image's file, or null when there is nothing to trim
 */
async function trimFile(file) {
  const magick = findMagick();
  /** @param {string[]} args */
  const run = (args) =>
    hs.task.runAsync(magick, args, { timeout: MAGICK_TIMEOUT });
  const { stdout } = await run([
    file,
    "-fuzz",
    `${ScreenshotTrim.fuzz}%`,
    "-format",
    "%w %h %@",
    "info:-",
  ]);
  const geometry = cropGeometry(stdout);
  if (!geometry) return null;
  const trimmed = tempFile("trimmed");
  await run([file, "-crop", geometry, "+repage", trimmed]);
  return trimmed;
}

/**
 * Trims the image on the clipboard, unless something else is copied meanwhile.
 * @param {HSImage} image
 * @returns {Promise<boolean>} whether there was something to trim
 */
async function trimClipboard(image) {
  const { changeCount } = hs.pasteboard;
  const file = newFile();
  if (!image.saveToFile(file)) throw new Error(`Cannot write ${file}`);
  keepOriginal(file);
  const trimmed = await trimFile(file);
  if (trimmed && hs.pasteboard.changeCount === changeCount) copyImage(trimmed);
  return trimmed !== null;
}

/**
 * Runs macOS's screenshot tool until the user is done with it.
 * @param {string[]} args
 */
async function screencapture(args) {
  if (!hs.permissions.checkScreenRecording()) {
    hs.permissions.requestScreenRecording();
    throw new Error("Hammerspoon 2 needs the Screen Recording permission");
  }
  try {
    await hs.task.runAsync(SCREENCAPTURE, args);
  } catch (error) {
    const { stderr, exitCode } =
      /** @type {{ stderr?: string, exitCode?: number }} */ (error);
    // Cancelling can also be an error, but a silent one.
    if (stderr || exitCode === undefined || exitCode < 0) throw error;
  }
}

/**
 * Runs an action unless one is running, and reports its failure.
 * @param {string} failure what to say before the reason
 * @param {() => Promise<void>} action
 */
async function exclusively(failure, action) {
  if (busy) return;
  busy = true;
  try {
    await action();
  } catch (error) {
    fail(`${failure}: ${reason(error)}`);
  } finally {
    busy = false;
  }
}

/** @param {string} file */
async function copyTrimmed(file) {
  keepOriginal(file);
  let trimmed = null;
  try {
    trimmed = await trimFile(file);
  } catch (error) {
    fail(`Copied untrimmed: ${reason(error)}`);
  }
  copyImage(trimmed ?? file);
}

/**
 * Takes screenshots and trims their plain borders before copying them. The last
 * untrimmed image can be restored.
 * @namespace ScreenshotTrim
 */
const ScreenshotTrim = {
  /** How different colors can be and still count as the same border, in percent. */
  fuzz: 5,

  /** How many pixels of the border to keep around the content. */
  margin: 0,

  /**
   * The full path of ImageMagick's `magick`. By default, it is looked for where
   * Homebrew and MacPorts install it.
   * @type {string | null}
   */
  magickPath: null,

  /**
   * Selects an area, or a window after pressing Space, and copies it trimmed.
   * @returns {Promise<void>}
   */
  capture: () =>
    exclusively("Screenshot failed", async () => {
      const file = newFile();
      await screencapture(["-i", file]);
      if (hs.fs.exists(file)) await copyTrimmed(file);
    }),

  /**
   * Opens the screenshot toolbar, and trims the screenshot it copies. Its "Save
   * to" option has to be Clipboard: what it saves elsewhere is not trimmed.
   * @returns {Promise<void>}
   */
  captureToolbar: () =>
    exclusively("Not trimmed", async () => {
      const { changeCount } = hs.pasteboard;
      const file = newFile();
      await screencapture(["-i", "-U", file]);
      if (hs.fs.exists(file)) {
        await copyTrimmed(file);
        return;
      }
      if (hs.pasteboard.changeCount === changeCount) return;
      const image = clipboardImage();
      if (image) await trimClipboard(image);
    }),

  /**
   * Trims the image on the clipboard.
   * @returns {Promise<void>}
   */
  trim: () =>
    exclusively("Not trimmed", async () => {
      const image = clipboardImage();
      if (!image) say("No image to trim on the clipboard");
      else if (!(await trimClipboard(image))) say("No plain border to trim");
    }),

  /** Copies the last image as it was before it was trimmed. */
  restore() {
    if (original) copyImage(original);
    else say("No screenshot to restore");
  },

  /** Actions for `bindHotkeys()`. */
  bindings: {
    capture: () => ScreenshotTrim.capture(),
    captureToolbar: () => ScreenshotTrim.captureToolbar(),
    trim: () => ScreenshotTrim.trim(),
    restore: () => ScreenshotTrim.restore(),
  },

  /** The hotkeys that `hotkeys: "default"` binds. */
  defaultHotkeys: {
    capture: [["cmd", "shift"], "1"],
    restore: [["cmd", "shift", "alt"], "1"],
  },
};

module.exports = ScreenshotTrim;
