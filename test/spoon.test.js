const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHs, loadSpoon } = require("hs2-mock");

const MAGICK = "/opt/homebrew/bin/magick";
const isCapture = (task) => task.launchPath === "/usr/sbin/screencapture";

/**
 * A Mac with ImageMagick where a capture saves "capture 1", then "capture 2",
 * of 800x600 with a 300x200 content at 100,50. Tests replace the answers.
 */
function setup(t) {
  const { hs, ctl } = createHs();
  const errors = [];
  t.mock.method(console, "error", (text) => errors.push(text));
  ctl.files.set(MAGICK, "");
  const mac = {
    captures: 0,
    box: "800 600 300x200+100+50",
    capture: (task) => {
      ctl.files.set(task.args.at(-1), `capture ${++mac.captures}`);
      return {};
    },
    measure: () => ({ stdout: mac.box }),
    crop: (task) => {
      const [input] = task.args;
      ctl.files.set(task.args.at(-1), `trimmed ${ctl.files.get(input)}`);
      return {};
    },
  };
  ctl.respondToTasks((task) => {
    if (isCapture(task)) return mac.capture(task);
    return task.args.includes("-crop") ? mac.crop(task) : mac.measure(task);
  });
  const spoon = loadSpoon(path.join(__dirname, ".."), hs);
  const clipboard = () => {
    const image = hs.pasteboard.readImage();
    if (!image) return hs.pasteboard.readString();
    image.saveToFile("/clipboard");
    const content = ctl.files.get("/clipboard");
    ctl.files.delete("/clipboard");
    return content;
  };
  const copyImage = (content, types) => {
    ctl.files.set("/copied", content);
    ctl.copy({ image: HSImage.fromPath("/copied"), types });
    ctl.files.delete("/copied");
  };
  const cropArgs = () => ctl.tasks.find((r) => r.args.includes("-crop"))?.args;
  return { hs, ctl, spoon, mac, errors, clipboard, copyImage, cropArgs };
}

/** What the toolbar does: ignores the file, and copies the capture. */
const toolbar = (mac, copyImage) => {
  mac.capture = () => {
    copyImage("toolbar capture");
    return {};
  };
};

test("capture() copies the trimmed screenshot", async (t) => {
  const { ctl, spoon, clipboard, cropArgs } = setup(t);
  await spoon.capture();
  assert.equal(clipboard(), "trimmed capture 1");
  assert.equal(ctl.tasks[0].args[0], "-i");
  assert.ok(!ctl.tasks[0].args.includes("-U"));
  assert.ok(cropArgs().includes("300x200+100+50"));
  assert.deepEqual(ctl.alerts, []);
});

test("restore() copies the original of the last capture", async (t) => {
  const { spoon, clipboard } = setup(t);
  await spoon.capture();
  await spoon.capture();
  spoon.restore();
  assert.equal(clipboard(), "capture 2");
});

test("restore() alerts when there is nothing to restore", (t) => {
  const { ctl, spoon, clipboard } = setup(t);
  spoon.restore();
  assert.equal(clipboard(), null);
  assert.equal(ctl.alerts.length, 1);
});

test("files do not pile up", async (t) => {
  const { ctl, spoon } = setup(t);
  await spoon.capture();
  await spoon.capture();
  const count = ctl.files.size;
  for (let i = 0; i < 5; i++) await spoon.capture();
  assert.equal(ctl.files.size, count);
});

test("a cancelled capture changes nothing", async (t) => {
  const { ctl, spoon, mac, clipboard } = setup(t);
  await spoon.capture();
  ctl.copy({ string: "text" });
  for (const cancelled of [{}, { exitCode: 1 }]) {
    mac.capture = () => cancelled;
    await spoon.capture();
  }
  assert.equal(clipboard(), "text");
  assert.deepEqual(ctl.alerts, []);
  spoon.restore();
  assert.equal(clipboard(), "capture 1");
});

test("a failed capture says why", async (t) => {
  const { ctl, spoon, mac, clipboard } = setup(t);
  mac.capture = () => ({ exitCode: 1, stderr: "could not create image\n" });
  await spoon.capture();
  assert.equal(clipboard(), null);
  assert.match(ctl.alerts[0], /could not create image/);
});

test("without Screen Recording permission, it is requested", async (t) => {
  const { ctl, spoon } = setup(t);
  ctl.screenRecording = false;
  await spoon.capture();
  assert.equal(ctl.screenRecordingRequests, 1);
  assert.deepEqual(ctl.tasks, []);
  assert.match(ctl.alerts[0], /Screen Recording/);
});

test("only one capture runs at a time", async (t) => {
  const { ctl, spoon, mac, clipboard } = setup(t);
  mac.capture = () => undefined;
  const first = spoon.capture();
  await spoon.capture();
  assert.equal(ctl.tasks.length, 1);
  ctl.files.set(ctl.tasks[0].args.at(-1), "slow capture");
  ctl.tasks[0].finish();
  await first;
  assert.equal(clipboard(), "trimmed slow capture");
});

for (const [name, box] of [
  ["there is no border", "800 600 800x600+0+0"],
  ["it is blank", "800 600 0x0+800+600"],
  ["almost nothing is left", "800 600 300x9+0+0"],
]) {
  test(`capture() silently copies the original when ${name}`, async (t) => {
    const { ctl, spoon, mac, clipboard } = setup(t);
    mac.box = box;
    await spoon.capture();
    assert.equal(clipboard(), "capture 1");
    assert.deepEqual(ctl.alerts, []);
  });
}

test("capture() copies the original and says why when trimming fails", async (t) => {
  const { ctl, spoon, mac, clipboard } = setup(t);
  mac.measure = () => ({ exitCode: 1, stderr: "magick: bad image" });
  await spoon.capture();
  assert.equal(clipboard(), "capture 1");
  assert.match(ctl.alerts[0], /untrimmed.*bad image/s);
});

test("without ImageMagick, it copies the original and says how to install it", async (t) => {
  const { ctl, spoon, errors, clipboard } = setup(t);
  ctl.files.delete(MAGICK);
  await spoon.capture();
  assert.equal(clipboard(), "capture 1");
  assert.match(ctl.alerts[0], /brew install imagemagick/);
  assert.match(errors[0], /ScreenshotTrim.*brew install imagemagick/);
});

test("magickPath replaces the usual places, and is named when wrong", async (t) => {
  const { ctl, spoon } = setup(t);
  spoon.magickPath = "/nix/magick";
  await spoon.capture();
  assert.match(ctl.alerts[0], /\/nix\/magick/);
  ctl.files.set("/nix/magick", "");
  await spoon.capture();
  assert.equal(ctl.tasks.at(-1).launchPath, "/nix/magick");
});

test("fuzz sets how different a border's colors can be", async (t) => {
  const { ctl, spoon } = setup(t);
  spoon.fuzz = 12;
  await spoon.capture();
  assert.ok(ctl.tasks[1].args.includes("12%"));
});

test("margin keeps some of the border, within the image", async (t) => {
  const { spoon, cropArgs } = setup(t);
  spoon.margin = 60;
  await spoon.capture();
  assert.ok(cropArgs().includes("420x310+40+0"));
});

test("captureToolbar() trims what the toolbar copied", async (t) => {
  const { ctl, spoon, mac, clipboard, copyImage } = setup(t);
  toolbar(mac, copyImage);
  await spoon.captureToolbar();
  assert.ok(ctl.tasks[0].args.includes("-U"));
  assert.equal(clipboard(), "trimmed toolbar capture");
  spoon.restore();
  assert.equal(clipboard(), "toolbar capture");
});

test("captureToolbar() leaves an older image on the clipboard alone", async (t) => {
  const { ctl, spoon, mac, clipboard, copyImage } = setup(t);
  copyImage("photo");
  mac.capture = () => ({});
  await spoon.captureToolbar();
  assert.equal(clipboard(), "photo");
  assert.equal(ctl.tasks.length, 1);
});

test("captureToolbar() leaves text copied meanwhile alone", async (t) => {
  const { ctl, spoon, mac, clipboard } = setup(t);
  mac.capture = () => {
    ctl.copy({ string: "text" });
    return {};
  };
  await spoon.captureToolbar();
  assert.equal(clipboard(), "text");
});

test("something copied while trimming the clipboard is not replaced", async (t) => {
  const { ctl, spoon, mac, clipboard, copyImage } = setup(t);
  copyImage("photo");
  const { crop } = mac;
  mac.crop = (task) => {
    ctl.copy({ string: "newer" });
    return crop(task);
  };
  await spoon.trim();
  assert.equal(clipboard(), "newer");
});

test("trim() trims the image on the clipboard", async (t) => {
  const { ctl, spoon, clipboard, copyImage } = setup(t);
  copyImage("photo");
  await spoon.trim();
  assert.equal(clipboard(), "trimmed photo");
  assert.ok(!ctl.tasks.some(isCapture));
  spoon.restore();
  assert.equal(clipboard(), "photo");
});

test("trim() says when there is no border, and leaves the clipboard alone", async (t) => {
  const { hs, ctl, spoon, mac, copyImage } = setup(t);
  mac.box = "800 600 800x600+0+0";
  copyImage("photo");
  const before = hs.pasteboard.changeCount;
  await spoon.trim();
  assert.equal(hs.pasteboard.changeCount, before);
  assert.equal(ctl.alerts.length, 1);
});

test("trim() ignores text, and files copied in Finder", async (t) => {
  const { ctl, spoon, clipboard, copyImage } = setup(t);
  ctl.copy({ string: "text" });
  await spoon.trim();
  assert.equal(clipboard(), "text");
  copyImage("icon", ["public.file-url", "public.tiff"]);
  await spoon.trim();
  assert.equal(clipboard(), "icon");
  assert.equal(ctl.alerts.length, 2);
  assert.deepEqual(ctl.tasks, []);
});

test("every action can be bound to a hotkey", async (t) => {
  const { spoon, clipboard } = setup(t);
  assert.deepEqual(Object.keys(spoon.bindings).sort(), [
    "capture",
    "captureToolbar",
    "restore",
    "trim",
  ]);
  await spoon.bindings.capture();
  assert.equal(clipboard(), "trimmed capture 1");
});

const noMagick = spawnSync("magick", ["-version"]).error !== undefined;
test("the arguments work with ImageMagick", { skip: noMagick }, async (t) => {
  const { ctl, spoon, mac } = setup(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "screenshottrim-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const real = (file) => path.join(dir, path.basename(file));
  const draw = ["-fill", "red", "-draw", "rectangle 200,150 499,349"];
  mac.capture = (task) => {
    const file = task.args.at(-1);
    ctl.files.set(file, "");
    const args = ["-size", "800x600", "xc:white", ...draw, real(file)];
    execFileSync("magick", args);
    return {};
  };
  let output;
  const magick = (task) => {
    const args = task.args.map((a) => (a.startsWith("/") ? real(a) : a));
    output = args.at(-1);
    return { stdout: execFileSync("magick", args).toString() };
  };
  mac.measure = magick;
  mac.crop = (task) => {
    ctl.files.set(task.args.at(-1), "");
    return magick(task);
  };
  spoon.margin = 10;
  await spoon.capture();
  assert.deepEqual(ctl.alerts, []);
  const size = ["identify", "-format", "%wx%h%O", output];
  assert.equal(execFileSync("magick", size).toString(), "320x220+0+0");
});
