/**
 * Android emulator lifecycle: start (boot/wait/verify) and stop.
 *
 * Run through the flake app `android`, or directly:
 *   deno run --allow-run --allow-env --allow-read --allow-write --allow-net \
 *     android/main.ts start Pixel_9_API_35
 *
 * Boot waiting, AVD identity verification and safe child termination are
 * adapted from serve-emu's emulator.ts (Apache-2.0); emulators launch with
 * `-read-only` so multiple instances of one AVD can run side by side.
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isExecutableFile(path: string): boolean {
  try {
    const stat = Deno.statSync(path);
    return stat.isFile && ((stat.mode ?? 0) & 0o111) !== 0;
  } catch {
    return false;
  }
}

function findOnPath(name: string): string | undefined {
  const pathEnv = Deno.env.get("PATH") ?? "";
  for (const dir of pathEnv.split(":")) {
    if (!dir) continue;
    const candidate = `${dir.replace(/\/+$/, "")}/${name}`;
    if (isExecutableFile(candidate)) return candidate;
  }
  return undefined;
}

function tmpDir(): string {
  const dir = Deno.env.get("TMPDIR");
  return dir && dir.length > 0 ? dir.replace(/\/+$/, "") : "/tmp";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fail(program: string, message: string): never {
  throw new Error(`${program}: ${message}`);
}

function tailLines(text: string, count = 20): string {
  const lines = text.trimEnd().split(/\r?\n/);
  return lines.slice(-count).join("\n");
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

const MIN_PORT = 5554;
const MAX_PORT = 5682;
const DEFAULT_BOOT_TIMEOUT_S = 300;
const STOP_WAIT_MS = 15_000;

interface AndroidTools {
  emulator: string;
  adb: string;
}

export interface AdbDevice {
  serial: string;
  state: string;
}

export interface RunningAvd {
  serial: string;
  avd: string;
}

export interface EmulatorLaunchOptions {
  avd: string;
  port: number;
  headless: boolean;
  gpu?: string;
}

/** Parse `adb devices` output into serial/state pairs. */
export function parseAdbDevicesOutput(output: string): AdbDevice[] {
  const devices: AdbDevice[] = [];
  for (const line of output.split(/\r?\n/)) {
    const match = line.trim().match(/^(\S+)\t+(\S+)$/);
    if (match) devices.push({ serial: match[1]!, state: match[2]! });
  }
  return devices;
}

/** Parse `emulator -list-avds` output into trimmed AVD names. */
export function parseAvdNames(output: string): string[] {
  return output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

/** Parse `adb emu avd name` console output ("NAME\nOK\n") into the name. */
export function parseConsoleAvdName(output: string): string | null {
  const name = output.split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && line !== "OK" && !line.startsWith("KO:"));
  return name ?? null;
}

export function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= MIN_PORT && port <= MAX_PORT &&
    port % 2 === 0;
}

export function serialForTarget(target: string): string {
  return /^\d+$/.test(target) ? `emulator-${target}` : target;
}

export function buildEmulatorArgs(options: EmulatorLaunchOptions): string[] {
  const args = [
    "-avd",
    options.avd,
    "-port",
    String(options.port),
    "-read-only",
    "-no-snapshot-save",
    "-no-boot-anim",
    "-no-audio",
    "-no-metrics",
    "-crash-report-mode",
    "never",
  ];
  if (options.headless) {
    args.push(
      "-no-window",
      "-no-snapshot-load",
      "-gpu",
      options.gpu ?? "swiftshader_indirect",
    );
  } else if (options.gpu) {
    args.push("-gpu", options.gpu);
  }
  return args;
}

function sdkRoots(): string[] {
  const home = Deno.env.get("HOME") ?? "";
  return [
    Deno.env.get("ANDROID_HOME"),
    Deno.env.get("ANDROID_SDK_ROOT"),
    home ? `${home}/Android/Sdk` : undefined,
    home ? `${home}/Library/Android/sdk` : undefined,
  ].filter((value): value is string => Boolean(value));
}

function resolveTools(label: string): AndroidTools {
  let emulator: string | undefined;
  let adb: string | undefined;
  for (const root of sdkRoots()) {
    const clean = root.replace(/\/+$/, "");
    if (!emulator) {
      for (
        const candidate of [
          `${clean}/emulator/emulator`,
          `${clean}/tools/emulator`,
        ]
      ) {
        if (isExecutableFile(candidate)) {
          emulator = candidate;
          break;
        }
      }
    }
    if (!adb && isExecutableFile(`${clean}/platform-tools/adb`)) {
      adb = `${clean}/platform-tools/adb`;
    }
    if (emulator && adb) break;
  }
  emulator ??= findOnPath("emulator");
  adb ??= findOnPath("adb");
  if (!emulator) {
    fail(
      label,
      "could not find the Android emulator (set ANDROID_HOME or put emulator on PATH)",
    );
  }
  if (!adb) {
    fail(label, "could not find adb (set ANDROID_HOME or put adb on PATH)");
  }
  return { emulator, adb };
}

async function adbDevices(adb: string): Promise<AdbDevice[]> {
  const result = await run(adb, ["devices"], { timeoutMs: 10_000 });
  if (!result.success) return [];
  return parseAdbDevicesOutput(result.stdout);
}

/** The AVD name of a running emulator, or null when adb could not tell. */
async function runningAvdName(
  adb: string,
  serial: string,
): Promise<string | null> {
  const viaConsole = await run(adb, ["-s", serial, "emu", "avd", "name"], {
    timeoutMs: 5_000,
  });
  if (viaConsole.success) {
    const name = parseConsoleAvdName(viaConsole.stdout);
    if (name) return name;
  }
  const viaProp = await run(
    adb,
    ["-s", serial, "shell", "getprop", "ro.boot.qemu.avd_name"],
    { timeoutMs: 5_000 },
  );
  if (viaProp.success) {
    const name = viaProp.stdout.trim();
    if (name) return name;
  }
  return null;
}

async function runningAvds(
  adb: string,
  devices: readonly AdbDevice[],
): Promise<RunningAvd[]> {
  const found: RunningAvd[] = [];
  for (const device of devices) {
    if (!/^emulator-\d+$/.test(device.serial)) continue;
    const avd = await runningAvdName(adb, device.serial);
    if (avd) found.push({ serial: device.serial, avd });
  }
  return found;
}

function validatePort(port: number, label: string): void {
  if (!isValidPort(port)) {
    fail(
      label,
      `port must be even and between ${MIN_PORT} and ${MAX_PORT} (got ${port})`,
    );
  }
}

function portFree(port: number): boolean {
  try {
    const listener = Deno.listen({ hostname: "127.0.0.1", port });
    listener.close();
    return true;
  } catch {
    return false;
  }
}

async function pickPort(
  label: string,
  adb: string,
  devices: readonly AdbDevice[],
  explicit: number | undefined,
): Promise<number> {
  const used = new Set<number>();
  for (const device of devices) {
    const match = device.serial.match(/^emulator-(\d+)$/);
    if (match) used.add(Number(match[1]));
  }
  if (explicit !== undefined) {
    validatePort(explicit, label);
    const busy = used.has(explicit) || !portFree(explicit) ||
      !portFree(explicit + 1);
    if (busy) {
      let owner: string | null = null;
      if (used.has(explicit)) {
        owner = await runningAvdName(adb, `emulator-${explicit}`);
      }
      fail(
        label,
        `--port ${explicit} is already in use by emulator-${explicit}` +
          (owner ? ` (AVD "${owner}")` : "") +
          ". Pick another port or omit --port.",
      );
    }
    return explicit;
  }
  for (let port = MIN_PORT; port <= MAX_PORT; port += 2) {
    if (used.has(port)) continue;
    if (portFree(port) && portFree(port + 1)) return port;
  }
  return fail(
    label,
    `no free emulator console port between ${MIN_PORT} and ${MAX_PORT}`,
  );
}

function headlessDefault(): boolean {
  if (Deno.env.get("CI") || Deno.env.get("SSH_CONNECTION")) return true;
  if (
    Deno.build.os === "linux" && !Deno.env.get("DISPLAY") &&
    !Deno.env.get("WAYLAND_DISPLAY")
  ) {
    return true;
  }
  return false;
}

function spawnEmulator(
  emulator: string,
  args: readonly string[],
  logPath: string,
): Deno.ChildProcess {
  // Let /bin/sh set up the log fd and exec the emulator in place: the emulator
  // outlives this process, and writing to a pipe nobody reads would SIGPIPE it.
  return new Deno.Command("/bin/sh", {
    args: [
      "-c",
      'exec "$@" </dev/null >>"$0" 2>&1',
      logPath,
      emulator,
      ...args,
    ],
    stdin: "null",
    stdout: "null",
    stderr: "null",
  }).spawn();
}

async function terminateChild(
  child: Deno.ChildProcess,
  graceMs = 10_000,
): Promise<void> {
  try {
    child.kill("SIGTERM");
  } catch {
    return;
  }
  const exited = await Promise.race([
    child.status.then(() => true),
    sleep(graceMs).then(() => false),
  ]);
  if (exited) return;
  try {
    child.kill("SIGKILL");
  } catch {
    return;
  }
  await Promise.race([child.status, sleep(2_000)]);
}

async function logTail(path: string): Promise<string> {
  try {
    return tailLines(await Deno.readTextFile(path), 20);
  } catch {
    return "";
  }
}

async function runStart(args: string[]): Promise<number> {
  const label = "android start";
  const { values, positionals } = parseArgs({
    args,
    options: {
      avd: { type: "string" },
      port: { type: "string" },
      gpu: { type: "string" },
      "boot-timeout": { type: "string" },
      restart: { type: "boolean", default: false },
      window: { type: "boolean", default: false },
      "no-window": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    allowPositionals: true,
  });
  if (optionBool(values.help)) {
    printHelp();
    return 0;
  }
  if (optionBool(values.window) && optionBool(values["no-window"])) {
    fail(label, "--window and --no-window are mutually exclusive");
  }

  const avd = optionString(values.avd) ?? positionals[0] ??
    Deno.env.get("ANDROID_AVD");
  if (!avd) {
    fail(
      label,
      "AVD is required (pass an AVD name, --avd NAME, or set ANDROID_AVD)",
    );
  }
  const portRaw = optionString(values.port) ?? positionals[1] ??
    Deno.env.get("ANDROID_PORT");
  let explicitPort: number | undefined;
  if (portRaw !== undefined) {
    explicitPort = Number(portRaw);
    if (!Number.isInteger(explicitPort)) {
      fail(label, `--port must be an integer (got "${portRaw}")`);
    }
  }
  const timeoutRaw = optionString(values["boot-timeout"]) ??
    Deno.env.get("ANDROID_BOOT_TIMEOUT");
  const timeoutS = timeoutRaw !== undefined
    ? parsePositiveInt(timeoutRaw, "boot timeout")
    : DEFAULT_BOOT_TIMEOUT_S;
  const envHeadless = Deno.env.get("ANDROID_HEADLESS")?.toLowerCase();
  const headless = optionBool(values["no-window"]) ||
      envHeadless === "1" || envHeadless === "true"
    ? true
    : optionBool(values.window) || envHeadless === "0" ||
        envHeadless === "false"
    ? false
    : headlessDefault();
  const gpu = optionString(values.gpu) ?? Deno.env.get("ANDROID_GPU");

  const { emulator, adb } = resolveTools(label);
  const avdsResult = await run(emulator, ["-list-avds"], { timeoutMs: 10_000 });
  if (!avdsResult.success) {
    fail(
      label,
      `emulator -list-avds failed: ${
        avdsResult.stderr.trim() || `exit ${avdsResult.code}`
      }`,
    );
  }
  const avds = parseAvdNames(avdsResult.stdout);
  if (!avds.includes(avd)) {
    fail(
      label,
      `AVD "${avd}" not found. Available AVDs: ${avds.join(", ") || "(none)"}`,
    );
  }

  let devices = await adbDevices(adb);
  const matches = (await runningAvds(adb, devices)).filter((entry) =>
    entry.avd === avd
  );
  if (matches.length > 0 && !optionBool(values.restart)) {
    console.log(matches[0]!.serial);
    return 0;
  }
  for (const entry of matches) {
    await stopSerial(adb, entry.serial);
    await waitForSerialGone(label, adb, entry.serial, 30_000);
  }
  if (matches.length > 0) devices = await adbDevices(adb);

  const port = await pickPort(label, adb, devices, explicitPort);
  const serial = `emulator-${port}`;
  const emulatorArgs = buildEmulatorArgs({
    avd,
    port,
    headless,
    gpu,
  });

  const logPath = `${tmpDir()}/android-simulator-${port}.log`;
  const child = spawnEmulator(emulator, emulatorArgs, logPath);
  let exited: Deno.CommandStatus | undefined;
  child.status.then((status) => {
    exited = status;
  }).catch(() => {});
  child.unref();

  let confirmed = false;
  try {
    const deadline = Date.now() + timeoutS * 1000;
    let nameUnreadable = false;
    while (true) {
      if (exited) {
        const tail = await logTail(logPath);
        fail(
          label,
          `emulator exited during boot (code ${exited.code})` +
            (tail ? `\nLast log lines (${logPath}):\n${tail}` : ""),
        );
      }
      const state = await run(adb, ["-s", serial, "get-state"], {
        timeoutMs: 5_000,
      });
      if (state.success && state.stdout.trim() === "device") {
        const boot = await run(
          adb,
          ["-s", serial, "shell", "getprop", "sys.boot_completed"],
          { timeoutMs: 5_000 },
        );
        if (boot.success && boot.stdout.trim() === "1") {
          const running = await runningAvdName(adb, serial);
          if (running === avd) {
            confirmed = true;
            break;
          }
          if (running !== null) {
            fail(
              label,
              `${serial} is running AVD "${running}", not "${avd}"; the running emulator was left alone`,
            );
          }
          nameUnreadable = true;
        }
      }
      if (Date.now() >= deadline) {
        const tail = await logTail(logPath);
        fail(
          label,
          (nameUnreadable
            ? `${serial} booted, but its AVD name could not be read within ${timeoutS}s`
            : `timed out waiting for ${serial} to boot within ${timeoutS}s`) +
            ` (log: ${logPath})` +
            (tail ? `\nLast log lines:\n${tail}` : ""),
        );
      }
      await sleep(1_000);
    }
  } catch (error) {
    if (!confirmed) await terminateChild(child);
    throw error;
  }
  console.log(serial);
  return 0;
}

async function stopSerial(adb: string, serial: string): Promise<void> {
  await run(adb, ["-s", serial, "emu", "kill"], { timeoutMs: 5_000 });
}

async function waitForSerialGone(
  label: string,
  adb: string,
  serial: string,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const devices = await adbDevices(adb);
    if (!devices.some((device) => device.serial === serial)) return;
    if (Date.now() >= deadline) {
      fail(
        label,
        `${serial} is still connected after ${Math.round(timeoutMs / 1000)}s`,
      );
    }
    await sleep(500);
  }
}

async function runStop(args: string[]): Promise<number> {
  const label = "android stop";
  const { values, positionals } = parseArgs({
    args,
    options: {
      serial: { type: "string" },
      port: { type: "string" },
      all: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    allowPositionals: true,
  });
  if (optionBool(values.help)) {
    printHelp();
    return 0;
  }
  const raw = positionals[0] ??
    optionString(values.serial) ??
    optionString(values.port) ??
    Deno.env.get("ANDROID_SERIAL") ??
    Deno.env.get("ANDROID_PORT") ??
    "5554";
  const all = raw === "all" || optionBool(values.all);
  const { adb } = resolveTools(label);

  if (all) {
    const devices = await adbDevices(adb);
    const serials = devices
      .map((device) => device.serial)
      .filter((serial) => /^emulator-\d+$/.test(serial));
    if (serials.length === 0) {
      console.error(`${label}: no running emulators`);
      return 0;
    }
    for (const serial of serials) {
      await stopSerial(adb, serial);
      await waitForSerialGone(label, adb, serial, STOP_WAIT_MS);
      console.log(`stopped ${serial}`);
    }
    return 0;
  }

  const serial = serialForTarget(raw);
  const devices = await adbDevices(adb);
  if (!devices.some((device) => device.serial === serial)) {
    console.error(`${label}: ${serial} is not connected`);
    return 0;
  }
  await stopSerial(adb, serial);
  await waitForSerialGone(label, adb, serial, STOP_WAIT_MS);
  console.log(`stopped ${serial}`);
  return 0;
}

function printHelp(): void {
  console.log(`android - start and stop Android emulators

Usage: android <command> [options]

Commands:
  start [AVD] [PORT] [options]     launch or reuse an emulator and wait until booted
  stop [SERIAL|PORT|all] [options] stop an emulator (default emulator-5554)
  help                             show this message

Start options:
  --avd <name>          AVD to launch (default: $ANDROID_AVD)
  --port <port>         console port, even 5554-5682
  --restart             stop a running instance of the AVD first
  --window, --no-window override headless detection
  --gpu <mode>          emulator -gpu mode
  --boot-timeout <s>    boot wait in seconds (default ${DEFAULT_BOOT_TIMEOUT_S})

Stop options:
  --serial <serial>     emulator serial (e.g. emulator-5554)
  --port <port>         console port (emulator-<port>)
  --all                 stop all running emulators

Env: ANDROID_HOME/ANDROID_SDK_ROOT, ANDROID_AVD, ANDROID_PORT, ANDROID_SERIAL,
     ANDROID_HEADLESS (auto|1|0), ANDROID_GPU, ANDROID_BOOT_TIMEOUT`);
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
      console.error('Run "android help" for a list of commands.');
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
