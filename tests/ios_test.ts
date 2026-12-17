import assert from "node:assert/strict";
import {
  isIosRuntime,
  parseSimctlDevices,
  pickDefaultSimulator,
  resolveSimDevice,
  runtimeVersion,
  simctlArgs,
  type SimDevice,
} from "../packages/ios/main.ts";

const IOS_RUNTIME = "com.apple.CoreSimulator.SimRuntime.iOS-26-5";
const OLD_IOS_RUNTIME = "com.apple.CoreSimulator.SimRuntime.iOS-25-0";
const WATCH_RUNTIME = "com.apple.CoreSimulator.SimRuntime.watchOS-26-0";

const SAMPLE_JSON = JSON.stringify({
  devices: {
    [IOS_RUNTIME]: [
      {
        udid: "AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA",
        name: "iPhone 17",
        state: "Shutdown",
        isAvailable: true,
      },
      {
        udid: "BBBBBBBB-BBBB-BBBB-BBBB-BBBBBBBBBBBB",
        name: "iPhone 16",
        state: "Booted",
        isAvailable: true,
      },
      {
        udid: "CCCCCCCC-CCCC-CCCC-CCCC-CCCCCCCCCCCC",
        name: "iPhone SE",
        state: "Booted",
        isAvailable: false,
      },
    ],
    [WATCH_RUNTIME]: [
      {
        udid: "DDDDDDDD-DDDD-DDDD-DDDD-DDDDDDDDDDDD",
        name: "Apple Watch",
        state: "Booted",
        isAvailable: true,
      },
    ],
  },
});

Deno.test("parseSimctlDevices flattens runtimes and drops unavailable devices", () => {
  const devices = parseSimctlDevices(SAMPLE_JSON);
  assert.deepEqual(devices, [
    {
      udid: "AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA",
      name: "iPhone 17",
      state: "Shutdown",
      runtime: IOS_RUNTIME,
    },
    {
      udid: "BBBBBBBB-BBBB-BBBB-BBBB-BBBBBBBBBBBB",
      name: "iPhone 16",
      state: "Booted",
      runtime: IOS_RUNTIME,
    },
    {
      udid: "DDDDDDDD-DDDD-DDDD-DDDD-DDDDDDDDDDDD",
      name: "Apple Watch",
      state: "Booted",
      runtime: WATCH_RUNTIME,
    },
  ]);
});

Deno.test("parseSimctlDevices rejects invalid JSON", () => {
  assert.throws(() => parseSimctlDevices("not json"), /could not parse/);
});

Deno.test("isIosRuntime and runtimeVersion inspect runtime identifiers", () => {
  assert.equal(isIosRuntime(IOS_RUNTIME), true);
  assert.equal(isIosRuntime(WATCH_RUNTIME), false);
  assert.deepEqual(runtimeVersion(IOS_RUNTIME), [26, 5]);
  assert.deepEqual(runtimeVersion("unknown"), [0, 0]);
});

Deno.test("resolveSimDevice matches UDID case-insensitively", () => {
  const devices = parseSimctlDevices(SAMPLE_JSON);
  const match = resolveSimDevice(
    devices,
    "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  );
  assert.equal(match.name, "iPhone 17");
  assert.throws(
    () => resolveSimDevice(devices, "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF"),
    /no available simulator with UDID/,
  );
});

Deno.test("resolveSimDevice matches names and prefers a booted one", () => {
  const devices: SimDevice[] = [
    {
      udid: "11111111-1111-1111-1111-111111111111",
      name: "iPhone 17",
      state: "Shutdown",
      runtime: IOS_RUNTIME,
    },
    {
      udid: "22222222-2222-2222-2222-222222222222",
      name: "iPhone 17",
      state: "Booted",
      runtime: IOS_RUNTIME,
    },
  ];
  const match = resolveSimDevice(devices, "iphone 17");
  assert.equal(match.udid, "22222222-2222-2222-2222-222222222222");
  assert.throws(() => resolveSimDevice(devices, "iPad Pro"), /Available:/);
});

Deno.test("pickDefaultSimulator prefers a booted iOS simulator", () => {
  const devices = parseSimctlDevices(SAMPLE_JSON);
  const chosen = pickDefaultSimulator(devices);
  assert.equal(chosen.name, "iPhone 16");
});

Deno.test("pickDefaultSimulator picks the newest iPhone runtime", () => {
  const devices: SimDevice[] = [
    {
      udid: "11111111-1111-1111-1111-111111111111",
      name: "iPhone 15",
      state: "Shutdown",
      runtime: OLD_IOS_RUNTIME,
    },
    {
      udid: "22222222-2222-2222-2222-222222222222",
      name: "iPhone 17",
      state: "Shutdown",
      runtime: IOS_RUNTIME,
    },
    {
      udid: "33333333-3333-3333-3333-333333333333",
      name: "iPad Pro",
      state: "Shutdown",
      runtime: IOS_RUNTIME,
    },
  ];
  const chosen = pickDefaultSimulator(devices);
  assert.equal(chosen.name, "iPhone 17");
  assert.throws(() => pickDefaultSimulator([]), /no available iOS simulator/);
});

Deno.test("simctlArgs passes --set for a device set", () => {
  assert.deepEqual(simctlArgs(undefined, ["list", "devices", "-j"]), [
    "simctl",
    "list",
    "devices",
    "-j",
  ]);
  assert.deepEqual(simctlArgs("/tmp/set", ["boot", "UDID"]), [
    "simctl",
    "--set",
    "/tmp/set",
    "boot",
    "UDID",
  ]);
});
