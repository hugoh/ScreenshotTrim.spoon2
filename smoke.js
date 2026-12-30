// Run in the Hammerspoon 2 console:
//   require("~/Code/hugoh/ScreenshotTrim.spoon2/smoke.js")
// Then ctrl+alt+cmd+shift+k should capture an area, and copy it trimmed.
hs.spoons.load("ScreenshotTrim", { path: __dirname }).bindHotkeys({
  capture: [["ctrl", "alt", "cmd", "shift"], "k"],
});
console.log("ScreenshotTrim loaded; hs.reload() removes the test hotkey");
