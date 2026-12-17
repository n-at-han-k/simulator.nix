import assert from "node:assert/strict";
import {
  buildEmulatorArgs,
  isValidPort,
  parseAdbDevicesOutput,
  parseAvdNames,
  parseConsoleAvdName,
  serialForTarget,
} from "../packages/android/main.ts";

Deno.test("parseAdbDevicesOutput parses adb devices output", () => {
  const devices = parseAdbDevicesOutput(
    "List of devices attached\n" +
      "emulator-5554\tdevice\n" +
      "emulator-5556\toffline\n" +
      "R5CR123\tunauthorized\n",
  );
  assert.deepEqual(devices, [
    { serial: "emulator-5554", state: "device" },
    { serial: "emulator-5556", state: "offline" },
    { serial: "R5CR123", state: "unauthorized" },
  ]);
});

Deno.test("parseAvdNames trims and drops blank lines", () => {
  assert.deepEqual(
    parseAvdNames("Pixel_9_API_35\r\n\n  Pixel_8_API_36 \n"),
    ["Pixel_9_API_35", "Pixel_8_API_36"],
  );
});

Deno.test("parseConsoleAvdName ignores OK/KO noise", () => {
  assert.equal(parseConsoleAvdName("Pixel_9_API_35\nOK\n"), "Pixel_9_API_35");
  assert.equal(parseConsoleAvdName("KO: could not connect to console\n"), null);
  assert.equal(parseConsoleAvdName(""), null);
});

Deno.test("isValidPort accepts even console ports in range", () => {
  assert.equal(isValidPort(5554), true);
  assert.equal(isValidPort(5556), true);
  assert.equal(isValidPort(5682), true);
  assert.equal(isValidPort(5553), false);
  assert.equal(isValidPort(5554.5), false);
  assert.equal(isValidPort(5684), false);
});

Deno.test("serialForTarget maps numeric ports to serials", () => {
  assert.equal(serialForTarget("5554"), "emulator-5554");
  assert.equal(serialForTarget("emulator-5556"), "emulator-5556");
  assert.equal(serialForTarget("R5CR123"), "R5CR123");
});

Deno.test("buildEmulatorArgs applies headless and windowed profiles", () => {
  const headless = buildEmulatorArgs({
    avd: "Pixel_9_API_35",
    port: 5554,
    headless: true,
  });
  assert.deepEqual(headless.slice(0, 11), [
    "-avd",
    "Pixel_9_API_35",
    "-port",
    "5554",
    "-read-only",
    "-no-snapshot-save",
    "-no-boot-anim",
    "-no-audio",
    "-no-metrics",
    "-crash-report-mode",
    "never",
  ]);
  assert.ok(headless.includes("-no-window"));
  assert.ok(headless.includes("-no-snapshot-load"));
  assert.ok(headless.includes("swiftshader_indirect"));

  const customGpu = buildEmulatorArgs({
    avd: "A",
    port: 5556,
    headless: true,
    gpu: "host",
  });
  assert.equal(customGpu.at(-1), "host");

  const windowed = buildEmulatorArgs({
    avd: "A",
    port: 5556,
    headless: false,
  });
  assert.equal(windowed.includes("-no-window"), false);
  assert.equal(windowed.includes("-no-snapshot-load"), false);
  assert.equal(windowed.includes("-gpu"), false);

  const windowedGpu = buildEmulatorArgs({
    avd: "A",
    port: 5556,
    headless: false,
    gpu: "swiftshader_indirect",
  });
  assert.deepEqual(windowedGpu.slice(-2), ["-gpu", "swiftshader_indirect"]);
});
