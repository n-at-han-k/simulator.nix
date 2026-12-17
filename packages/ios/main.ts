/**
 * iOS Simulator lifecycle: boot/wait and shutdown via `xcrun simctl`.
 *
 * Run through the flake app `ios`, or directly:
 *   deno run --allow-run --allow-env --allow-read ios/main.ts start "iPhone 17"
 *
 * Adapted from serve-sim's simctl boot handling (Apache-2.0): only monitor a
 * boot we requested, without `simctl bootstatus -b`, which can block on
 * already-booted simulators on newer Xcode; and from serve-sim's device lookup
 * (device sets, name-to-UDID resolution, default-device choice).
 */

import { parseArgs } from "node:util";

interface RunResult {
  success: boolean;
  code: number;
  stdout: string;
  stderr: string;
}

interface RunOptions {
  timeoutMs?: number;
}

const decoder = new TextDecoder();

async function run(
  command: string,
  args: string[] = [],
  options: RunOptions = {},
): Promise<RunResult> {
  const controller = new AbortController();
  const timer = options.timeoutMs && options.timeoutMs > 0
    ? setTimeout(() => controller.abort(), options.timeoutMs)
    : undefined;
  try {
    const output = await new Deno.Command(command, {
      args,
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
      signal: controller.signal,
    }).output();
    return {
      success: output.success,
      code: output.code,
      stdout: decoder.decode(output.stdout),
      stderr: decoder.decode(output.stderr),
    };
  } catch (error) {
    if (controller.signal.aborted) {
      return {
        success: false,
        code: 124,
        stdout: "",
        stderr: `${command} timed out after ${options.timeoutMs}ms`,
      };
    }
    return {
      success: false,
      code: 127,
      stdout: "",
      stderr: error instanceof Error ? error.message : String(error),
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fail(program: string, message: string): never {
  throw new Error(`${program}: ${message}`);
}

function parsePositiveInt(value: string, what: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${what} must be a positive integer (got "${value}")`);
  }
  return parsed;
}

function optionString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function optionBool(value: unknown): boolean {
  return value === true;
}

const UUID_RE =
  /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i;
const DEFAULT_BOOT_TIMEOUT_S = 60;

export interface SimDevice {
  udid: string;
  name: string;
  state: string;
  runtime: string;
}

function requireMac(label: string): void {
  if (Deno.build.os !== "darwin") {
    fail(label, "iOS simulators are only available on macOS");
  }
}

function validateDeviceSet(label: string, deviceSet: string | undefined): void {
  if (!deviceSet) return;
  try {
    if (!Deno.statSync(deviceSet).isDirectory) throw new Error();
  } catch {
    fail(
      label,
      `--device-set: invalid device set '${deviceSet}': expected an existing directory`,
    );
  }
}

export function isIosRuntime(runtime: string): boolean {
  return /\.iOS-/i.test(runtime);
}

export function simctlArgs(
  deviceSet: string | undefined,
  args: readonly string[],
): string[] {
  return ["simctl", ...(deviceSet ? ["--set", deviceSet] : []), ...args];
}

async function simctl(
  deviceSet: string | undefined,
  args: readonly string[],
  timeoutMs = 30_000,
): Promise<RunResult> {
  return await run("xcrun", simctlArgs(deviceSet, args), { timeoutMs });
}

/** Parse `simctl list devices -j` JSON into available devices. */
export function parseSimctlDevices(output: string): SimDevice[] {
  let data: {
    devices?: Record<
      string,
      Array<
        { udid?: string; name?: string; state?: string; isAvailable?: boolean }
      >
    >;
  };
  try {
    data = JSON.parse(output);
  } catch {
    throw new Error("could not parse `simctl list devices -j` output");
  }
  const devices: SimDevice[] = [];
  for (const [runtime, list] of Object.entries(data.devices ?? {})) {
    for (const device of list ?? []) {
      if (device.isAvailable === false) continue;
      if (!device.udid || !device.name || !device.state) continue;
      devices.push({
        udid: device.udid,
        name: device.name,
        state: device.state,
        runtime,
      });
    }
  }
  return devices;
}

async function listDevices(
  label: string,
  deviceSet: string | undefined,
): Promise<SimDevice[]> {
  const result = await simctl(deviceSet, ["list", "devices", "-j"]);
  if (!result.success) {
    fail(
      label,
      `simctl list devices failed: ${
        result.stderr.trim() || `exit ${result.code}`
      }`,
    );
  }
  try {
    return parseSimctlDevices(result.stdout);
  } catch (error) {
    return fail(label, errorMessage(error));
  }
}

function deviceSummary(
  devices: readonly SimDevice[],
  iosOnly: boolean,
): string {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const device of devices) {
    if (iosOnly && !isIosRuntime(device.runtime)) continue;
    if (seen.has(device.name)) continue;
    seen.add(device.name);
    names.push(device.name);
  }
  return names.join(", ") || "(none)";
}

export function resolveSimDevice(
  devices: readonly SimDevice[],
  query: string,
): SimDevice {
  if (UUID_RE.test(query)) {
    const match = devices.find((device) =>
      device.udid.toLowerCase() === query.toLowerCase()
    );
    if (match) return match;
    throw new Error(
      `no available simulator with UDID "${query}" in this device set`,
    );
  }
  const lower = query.toLowerCase();
  const matches = devices.filter((device) =>
    device.name.toLowerCase() === lower
  );
  if (matches.length === 0) {
    throw new Error(
      `no available simulator matching "${query}". Available: ${
        deviceSummary(devices, false)
      }`,
    );
  }
  return matches.find((device) => device.state === "Booted") ?? matches[0]!;
}

function resolveDevice(
  label: string,
  devices: readonly SimDevice[],
  query: string,
): SimDevice {
  try {
    return resolveSimDevice(devices, query);
  } catch (error) {
    return fail(label, errorMessage(error));
  }
}

export function runtimeVersion(runtime: string): [number, number] {
  const match = runtime.match(/iOS-(\d+)-(\d+)/i);
  return match ? [Number(match[1]), Number(match[2])] : [0, 0];
}

export function pickDefaultSimulator(
  devices: readonly SimDevice[],
): SimDevice {
  const booted = devices.find(
    (device) => isIosRuntime(device.runtime) && device.state === "Booted",
  );
  if (booted) return booted;
  const iPhones = devices
    .filter((device) =>
      isIosRuntime(device.runtime) && /^iPhone\b/i.test(device.name)
    )
    .sort((a, b) => {
      const [aMajor, aMinor] = runtimeVersion(a.runtime);
      const [bMajor, bMinor] = runtimeVersion(b.runtime);
      return bMajor - aMajor || bMinor - aMinor;
    });
  if (iPhones.length > 0) return iPhones[0]!;
  throw new Error("no available iOS simulator found");
}

function pickDefaultDevice(
  label: string,
  devices: readonly SimDevice[],
): SimDevice {
  try {
    return pickDefaultSimulator(devices);
  } catch (error) {
    return fail(label, errorMessage(error));
  }
}

function currentState(
  devices: readonly SimDevice[],
  udid: string,
): string | undefined {
  return devices.find((device) =>
    device.udid.toLowerCase() === udid.toLowerCase()
  )?.state;
}

async function runStart(args: string[]): Promise<number> {
  const label = "ios start";
  const { values, positionals } = parseArgs({
    args,
    options: {
      "device-set": { type: "string" },
      "boot-timeout": { type: "string" },
      "show-window": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    allowPositionals: true,
  });
  if (optionBool(values.help)) {
    printHelp();
    return 0;
  }
  requireMac(label);
  const deviceSet = optionString(values["device-set"]) ??
    Deno.env.get("IOS_DEVICE_SET");
  validateDeviceSet(label, deviceSet);
  const timeoutRaw = optionString(values["boot-timeout"]) ??
    Deno.env.get("IOS_BOOT_TIMEOUT");
  const timeoutS = timeoutRaw !== undefined
    ? parsePositiveInt(timeoutRaw, "boot timeout")
    : DEFAULT_BOOT_TIMEOUT_S;
  const showWindow = optionBool(values["show-window"]) ||
    Deno.env.get("IOS_SHOW_WINDOW") === "1";
  const query = positionals[0] ?? Deno.env.get("IOS_SIMULATOR");

  const devices = await listDevices(label, deviceSet);
  const device = query
    ? resolveDevice(label, devices, query)
    : pickDefaultDevice(label, devices);
  const wasBooted = device.state === "Booted";

  if (!wasBooted) {
    const boot = await simctl(deviceSet, ["boot", device.udid], 120_000);
    if (!boot.success) {
      const message = `${boot.stderr} ${boot.stdout}`.toLowerCase();
      if (!message.includes("booted") && !message.includes("current state")) {
        fail(
          label,
          `failed to boot ${device.udid}: ${
            boot.stderr.trim() || boot.stdout.trim() || `exit ${boot.code}`
          }`,
        );
      }
    }
  }

  if (showWindow && deviceSet === undefined && !Deno.env.get("CI")) {
    // serve-sim bounds `open` so a headless macOS host cannot hang forever.
    await run("open", ["-ga", "Simulator"], { timeoutMs: 3_000 });
  }

  if (!wasBooted) {
    // No `-b`: we already asked for the boot, and `bootstatus -b` can stay
    // blocked on newer Xcode even when the simulator is already Booted.
    const status = await simctl(
      deviceSet,
      ["bootstatus", device.udid],
      timeoutS * 1000,
    );
    if (!status.success) {
      let state: string | undefined;
      try {
        state = currentState(await listDevices(label, deviceSet), device.udid);
      } catch {
        state = undefined;
      }
      if (state !== "Booted") {
        fail(
          label,
          `failed to boot ${device.udid} within ${timeoutS}s` +
            (status.stderr.trim() || status.stdout.trim()
              ? `: ${status.stderr.trim() || status.stdout.trim()}`
              : ""),
        );
      }
    }
  }

  console.log(device.udid);
  return 0;
}

async function runStop(args: string[]): Promise<number> {
  const label = "ios stop";
  const { values, positionals } = parseArgs({
    args,
    options: {
      "device-set": { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
    allowPositionals: true,
  });
  if (optionBool(values.help)) {
    printHelp();
    return 0;
  }
  requireMac(label);
  const deviceSet = optionString(values["device-set"]) ??
    Deno.env.get("IOS_DEVICE_SET");
  validateDeviceSet(label, deviceSet);
  const target = positionals[0] ?? Deno.env.get("IOS_SIMULATOR");
  if (!target) {
    fail(label, 'target simulator name, UDID, or "all" is required');
  }

  if (target === "all") {
    const result = await simctl(deviceSet, ["shutdown", "all"], 60_000);
    if (!result.success) {
      fail(
        label,
        `simctl shutdown all failed: ${
          result.stderr.trim() || `exit ${result.code}`
        }`,
      );
    }
    console.log("stopped all simulators");
    return 0;
  }

  const devices = await listDevices(label, deviceSet);
  const lower = target.toLowerCase();
  const booted = UUID_RE.test(target)
    ? devices.filter(
      (device) =>
        device.udid.toLowerCase() === lower && device.state === "Booted",
    )
    : devices.filter(
      (device) =>
        device.name.toLowerCase() === lower && device.state === "Booted",
    );
  if (booted.length === 0) {
    console.error(`${label}: no booted simulator matching "${target}"`);
    return 0;
  }
  for (const device of booted) {
    const result = await simctl(deviceSet, ["shutdown", device.udid], 60_000);
    if (!result.success) {
      const message = `${result.stderr} ${result.stdout}`.toLowerCase();
      if (!message.includes("current state") && !message.includes("shutdown")) {
        fail(
          label,
          `failed to shut down ${device.udid}: ${
            result.stderr.trim() || `exit ${result.code}`
          }`,
        );
      }
    }
    console.log(`stopped ${device.udid}`);
  }
  return 0;
}

function printHelp(): void {
  console.log(`ios - start and stop iOS Simulators (macOS only)

Usage: ios <command> [options]

Commands:
  start [NAME|UDID] [options]     boot a simulator and wait until it is ready
  stop [NAME|UDID|all] [options]  shut down booted simulator(s)
  help                            show this message

Start options:
  --device-set <path>    CoreSimulator device set (default: $IOS_DEVICE_SET)
  --boot-timeout <s>     boot wait in seconds (default ${DEFAULT_BOOT_TIMEOUT_S})
  --show-window          open Simulator.app (or IOS_SHOW_WINDOW=1)

Stop options:
  --device-set <path>    CoreSimulator device set

Env: IOS_SIMULATOR, IOS_SHOW_WINDOW, IOS_DEVICE_SET, IOS_BOOT_TIMEOUT`);
}

async function main(args: string[]): Promise<number> {
  const [command, ...rest] = args;
  switch (command) {
    case undefined:
    case "help":
    case "--help":
    case "-h":
      printHelp();
      return 0;
    case "start":
      return await runStart(rest);
    case "stop":
      return await runStop(rest);
    default:
      console.error(`error: unknown command "${command}"`);
      console.error('Run "ios help" for a list of commands.');
      return 2;
  }
}

if (import.meta.main) {
  try {
    Deno.exitCode = await main(Deno.args);
  } catch (error) {
    console.error(errorMessage(error));
    Deno.exitCode = 1;
  }
}
