#!/usr/bin/env -S deno run -A
/**
 * Simulator desktop app: a window showing the connected emulator/simulator
 * screen, plus a local MCP endpoint that can screenshot and control it.
 */
const DEFAULT_PORT = 8790;
const DEFAULT_MCP_PORT = 8791;

function argValue(name: string): string | undefined {
  const index = Deno.args.indexOf(name);
  return index >= 0 ? Deno.args[index + 1] : undefined;
}

if (Deno.args.includes("--help") || Deno.args.includes("-h")) {
  console.log(`Simulator desktop app

Usage: simulator-desktop [--port PORT] [--mcp-port PORT]

The window shows the current device screen. MCP is served on
http://127.0.0.1:<mcp-port>/mcp (default ${DEFAULT_MCP_PORT}).

Env: SIMULATOR_DESKTOP_PORT, SIMULATOR_MCP_PORT, SIMULATOR_MCP_TOKEN`);
  Deno.exit(0);
}

const port = Number(
  argValue("--port") ?? Deno.env.get("SIMULATOR_DESKTOP_PORT") ??
    String(DEFAULT_PORT),
);
const mcpPort = Number(
  argValue("--mcp-port") ?? Deno.env.get("SIMULATOR_MCP_PORT") ??
    String(DEFAULT_MCP_PORT),
);

interface RunResult {
  success: boolean;
  code: number;
  stdout: string;
  stderr: string;
}

const decoder = new TextDecoder();

async function run(
  command: string,
  args: string[],
  timeoutMs = 10_000,
): Promise<RunResult> {
  try {
    const out = await new Deno.Command(command, {
      args,
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
      signal: AbortSignal.timeout(timeoutMs),
    }).output();
    return {
      success: out.success,
      code: out.code,
      stdout: decoder.decode(out.stdout),
      stderr: decoder.decode(out.stderr),
    };
  } catch (error) {
    return {
      success: false,
      code: 127,
      stdout: "",
      stderr: error instanceof Error ? error.message : String(error),
    };
  }
}

async function runBytes(
  command: string,
  args: string[],
  timeoutMs = 10_000,
): Promise<{ success: boolean; stdout: Uint8Array; stderr: string }> {
  try {
    const out = await new Deno.Command(command, {
      args,
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
      signal: AbortSignal.timeout(timeoutMs),
    }).output();
    return {
      success: out.success,
      stdout: out.stdout,
      stderr: decoder.decode(out.stderr),
    };
  } catch (error) {
    return {
      success: false,
      stdout: new Uint8Array(),
      stderr: error instanceof Error ? error.message : String(error),
    };
  }
}

function isExecutable(path: string): boolean {
  try {
    const stat = Deno.statSync(path);
    return stat.isFile && ((stat.mode ?? 0) & 0o111) !== 0;
  } catch {
    return false;
  }
}

function findAdb(): string | undefined {
  const home = Deno.env.get("HOME") ?? "";
  for (
    const root of [
      Deno.env.get("ANDROID_HOME"),
      Deno.env.get("ANDROID_SDK_ROOT"),
      home ? `${home}/Android/Sdk` : undefined,
      home ? `${home}/Library/Android/sdk` : undefined,
    ]
  ) {
    if (root && isExecutable(`${root}/platform-tools/adb`)) {
      return `${root}/platform-tools/adb`;
    }
  }
  for (const dir of (Deno.env.get("PATH") ?? "").split(":")) {
    if (dir && isExecutable(`${dir}/adb`)) return `${dir}/adb`;
  }
  return undefined;
}

interface AndroidDevice {
  serial: string;
  state: string;
}

async function androidDevices(): Promise<AndroidDevice[]> {
  const adb = findAdb();
  if (!adb) return [];
  const result = await run(adb, ["devices"]);
  if (!result.success) return [];
  const devices: AndroidDevice[] = [];
  for (const line of result.stdout.split(/\r?\n/)) {
    const match = line.trim().match(/^(\S+)\t+(\S+)$/);
    if (match) devices.push({ serial: match[1]!, state: match[2]! });
  }
  return devices;
}

async function androidTarget(): Promise<string | null> {
  const devices = await androidDevices();
  const online = devices.filter((d) => d.state === "device");
  const emulator = online.find((d) => d.serial.startsWith("emulator-"));
  return (emulator ?? online[0])?.serial ?? null;
}

interface IosSim {
  udid: string;
  name: string;
  state: string;
}

async function iosSimulators(): Promise<IosSim[]> {
  if (Deno.build.os !== "darwin") return [];
  const result = await run("xcrun", ["simctl", "list", "devices", "-j"]);
  if (!result.success) return [];
  try {
    const data = JSON.parse(result.stdout) as {
      devices?: Record<
        string,
        Array<{ udid?: string; name?: string; state?: string }>
      >;
    };
    const sims: IosSim[] = [];
    for (const [runtime, list] of Object.entries(data.devices ?? {})) {
      if (!/\.iOS-/i.test(runtime)) continue;
      for (const device of list ?? []) {
        if (!device.udid || !device.name || !device.state) continue;
        sims.push({
          udid: device.udid,
          name: device.name,
          state: device.state,
        });
      }
    }
    return sims;
  } catch {
    return [];
  }
}

async function iosTarget(): Promise<string | null> {
  const sims = await iosSimulators();
  return sims.find((sim) => sim.state === "Booted")?.udid ?? null;
}

type Device =
  | { platform: "android"; serial: string }
  | { platform: "ios"; udid: string };

async function currentDevice(): Promise<Device | null> {
  const serial = await androidTarget();
  if (serial) return { platform: "android", serial };
  const udid = await iosTarget();
  if (udid) return { platform: "ios", udid };
  return null;
}

async function screenshot(
  device: Device,
): Promise<Uint8Array> {
  if (device.platform === "android") {
    const adb = findAdb();
    if (!adb) throw new Error("adb not found");
    const result = await runBytes(adb, [
      "-s",
      device.serial,
      "exec-out",
      "screencap",
      "-p",
    ]);
    if (!result.success || result.stdout.length === 0) {
      throw new Error(result.stderr.trim() || "screencap failed");
    }
    return result.stdout;
  }
  const tmp = `${
    Deno.env.get("TMPDIR")?.replace(/\/+$/, "") ?? "/tmp"
  }/simulator-screen-${crypto.randomUUID()}.png`;
  try {
    const result = await run("xcrun", [
      "simctl",
      "io",
      device.udid,
      "screenshot",
      "--type=png",
      tmp,
    ]);
    if (!result.success) {
      throw new Error(result.stderr.trim() || "simctl screenshot failed");
    }
    return await Deno.readFile(tmp);
  } finally {
    await Deno.remove(tmp).catch(() => {});
  }
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

async function adbShell(serial: string, args: string[]): Promise<string> {
  const adb = findAdb();
  if (!adb) throw new Error("adb not found");
  const result = await run(adb, ["-s", serial, "shell", ...args]);
  if (!result.success) {
    throw new Error(
      result.stderr.trim() || result.stdout.trim() || "adb failed",
    );
  }
  return result.stdout.trim();
}

const KEYCODES: Record<string, string> = {
  home: "KEYCODE_HOME",
  back: "KEYCODE_BACK",
  enter: "KEYCODE_ENTER",
  tab: "KEYCODE_TAB",
  delete: "KEYCODE_DEL",
  del: "KEYCODE_DEL",
  power: "KEYCODE_POWER",
  wakeup: "KEYCODE_WAKEUP",
  volume_up: "KEYCODE_VOLUME_UP",
  volume_down: "KEYCODE_VOLUME_DOWN",
  recents: "KEYCODE_APP_SWITCH",
  app_switch: "KEYCODE_APP_SWITCH",
  menu: "KEYCODE_MENU",
  escape: "KEYCODE_ESCAPE",
  space: "KEYCODE_SPACE",
  dpad_up: "KEYCODE_DPAD_UP",
  dpad_down: "KEYCODE_DPAD_DOWN",
  dpad_left: "KEYCODE_DPAD_LEFT",
  dpad_right: "KEYCODE_DPAD_RIGHT",
  forward_del: "KEYCODE_FORWARD_DEL",
};

function keycodeFor(key: string): string {
  if (/^KEYCODE_/i.test(key)) return key.toUpperCase();
  const mapped = KEYCODES[key.toLowerCase()];
  if (mapped) return mapped;
  return `KEYCODE_${key.toUpperCase()}`;
}

interface BrowserWindowLike {
  setSize(width: number, height: number): void;
}
type BrowserWindowCtor = new (options?: {
  title?: string;
  width?: number;
  height?: number;
  resizable?: boolean;
}) => BrowserWindowLike;

let appWindow: BrowserWindowLike | undefined;
let fittedSourceSize = "";

function initWindow(): void {
  const Ctor = (Deno as unknown as { BrowserWindow?: BrowserWindowCtor })
    .BrowserWindow;
  if (!Ctor) return;
  try {
    appWindow = new Ctor({
      title: "Simulator",
      width: 405,
      height: 900,
      resizable: true,
    });
  } catch (error) {
    console.error("simulator: window init failed:", error);
  }
}

function fitWindowToPng(png: Uint8Array): void {
  if (!appWindow || png.length < 24) return;
  const view = new DataView(
    png.buffer as ArrayBuffer,
    png.byteOffset,
    png.byteLength,
  );
  if (view.getUint32(0) !== 0x89504e47) return;
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (!width || !height) return;
  const key = width + "x" + height;
  if (key === fittedSourceSize) return;
  fittedSourceSize = key;
  const maxSide = 900;
  const winWidth = width >= height
    ? maxSide
    : Math.max(1, Math.round(maxSide * width / height));
  const winHeight = width >= height
    ? Math.max(1, Math.round(maxSide * height / width))
    : maxSide;
  try {
    appWindow.setSize(winWidth, winHeight);
  } catch {
    // Window API unavailable.
  }
}

const HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Simulator</title>
<style>
  html, body { margin: 0; height: 100%; background: #000; overflow: hidden; }
  #screen {
    display: block; width: 100vw; height: 100vh;
    object-fit: contain; cursor: pointer;
    user-select: none; -webkit-user-drag: none; touch-action: none;
  }
</style>
</head>
<body>
<img id="screen" alt="" draggable="false">
<script>
  const img = document.getElementById("screen");
  let url = null, fetching = false;
  async function tick() {
    if (fetching) return;
    fetching = true;
    try {
      const r = await fetch("/screen.png", { cache: "no-store" });
      if (r.ok) {
        const blob = await r.blob();
        const next = URL.createObjectURL(blob);
        img.src = next;
        if (url) URL.revokeObjectURL(url);
        url = next;
      }
    } catch {}
    fetching = false;
  }
  tick();
  setInterval(tick, 300);

  function toDevice(ev) {
    const w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) return null;
    const rect = img.getBoundingClientRect();
    const scale = Math.min(rect.width / w, rect.height / h);
    const contentW = w * scale, contentH = h * scale;
    const offsetX = rect.left + (rect.width - contentW) / 2;
    const offsetY = rect.top + (rect.height - contentH) / 2;
    const x = (ev.clientX - offsetX) / scale;
    const y = (ev.clientY - offsetY) / scale;
    if (x < 0 || y < 0 || x > w || y > h) return null;
    return { x: Math.round(x), y: Math.round(y) };
  }

  async function post(path, body) {
    try {
      await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {}
  }

  let down = null;
  img.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    const p = toDevice(ev);
    if (!p) return;
    img.setPointerCapture(ev.pointerId);
    down = { x: p.x, y: p.y, t: Date.now() };
    ev.preventDefault();
  });
  img.addEventListener("pointerup", (ev) => {
    if (!down) return;
    const start = down;
    down = null;
    const end = toDevice(ev);
    if (!end) return;
    const dist = Math.hypot(end.x - start.x, end.y - start.y);
    if (dist < 20) {
      post("/api/tap", { x: start.x, y: start.y });
    } else {
      post("/api/swipe", {
        x1: start.x, y1: start.y, x2: end.x, y2: end.y,
        durationMs: Math.max(100, Date.now() - start.t),
      });
    }
    ev.preventDefault();
  });
  img.addEventListener("pointercancel", () => { down = null; });

  window.addEventListener("keydown", (ev) => {
    if (ev.metaKey || ev.ctrlKey) return;
    if (ev.key.length === 1) {
      post("/api/text", { text: ev.key });
      ev.preventDefault();
      return;
    }
    const keys = {
      Enter: "enter", Backspace: "delete", Tab: "tab", Escape: "back",
      ArrowUp: "dpad_up", ArrowDown: "dpad_down",
      ArrowLeft: "dpad_left", ArrowRight: "dpad_right",
      Delete: "forward_del",
    };
    if (keys[ev.key]) {
      post("/api/key", { key: keys[ev.key] });
      ev.preventDefault();
    }
  });
</script>
</body>
</html>`;
const TOOLS = [
  {
    name: "list_devices",
    description:
      "List Android devices and iOS simulators, indicating which is displayed",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "screenshot",
    description: "Capture the current device screen as a PNG image",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "tap",
    description: "Tap at screen coordinates (Android)",
    inputSchema: {
      type: "object",
      properties: {
        x: { type: "number" },
        y: { type: "number" },
      },
      required: ["x", "y"],
    },
  },
  {
    name: "swipe",
    description: "Swipe between two screen coordinates (Android)",
    inputSchema: {
      type: "object",
      properties: {
        x1: { type: "number" },
        y1: { type: "number" },
        x2: { type: "number" },
        y2: { type: "number" },
        durationMs: { type: "number" },
      },
      required: ["x1", "y1", "x2", "y2"],
    },
  },
  {
    name: "type_text",
    description: "Type text into the focused field (Android)",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
    },
  },
  {
    name: "press_key",
    description:
      "Press a key by name (home, back, enter, tab, delete, power, ...) or KEYCODE_* (Android)",
    inputSchema: {
      type: "object",
      properties: { key: { type: "string" } },
      required: ["key"],
    },
  },
  {
    name: "open_url",
    description: "Open a URL or deep link on the current device",
    inputSchema: {
      type: "object",
      properties: { url: { type: "string" } },
      required: ["url"],
    },
  },
  {
    name: "launch_app",
    description:
      "Launch an app (Android package + optional activity, or iOS bundle id)",
    inputSchema: {
      type: "object",
      properties: {
        package: { type: "string" },
        activity: { type: "string" },
      },
      required: ["package"],
    },
  },
  {
    name: "terminate_app",
    description: "Force-stop/terminate an app (package / bundle id)",
    inputSchema: {
      type: "object",
      properties: { package: { type: "string" } },
      required: ["package"],
    },
  },
];

function textResult(value: unknown, isError = false) {
  return {
    content: [
      {
        type: "text",
        text: typeof value === "string"
          ? value
          : JSON.stringify(value, null, 2),
      },
    ],
    ...(isError ? { isError: true } : {}),
  };
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const device = await currentDevice();

  if (name === "list_devices") {
    const android = await androidDevices();
    const ios = await iosSimulators();
    return textResult({ device, android, ios });
  }

  if (name === "screenshot") {
    if (!device) {
      return textResult(
        "No running Android emulator or booted iOS simulator",
        true,
      );
    }
    const png = await screenshot(device);
    let binary = "";
    for (const byte of png) binary += String.fromCharCode(byte);
    return {
      content: [
        { type: "text", text: JSON.stringify({ device, bytes: png.length }) },
        { type: "image", data: btoa(binary), mimeType: "image/png" },
      ],
    };
  }

  if (!device) {
    return textResult(
      "No running Android emulator or booted iOS simulator",
      true,
    );
  }

  if (name === "tap") {
    if (device.platform !== "android") {
      return textResult("tap is only implemented for Android", true);
    }
    await adbShell(device.serial, [
      "input",
      "tap",
      String(args.x),
      String(args.y),
    ]);
    return textResult({ ok: true });
  }
  if (name === "swipe") {
    if (device.platform !== "android") {
      return textResult("swipe is only implemented for Android", true);
    }
    await adbShell(device.serial, [
      "input",
      "swipe",
      String(args.x1),
      String(args.y1),
      String(args.x2),
      String(args.y2),
      String(args.durationMs ?? 300),
    ]);
    return textResult({ ok: true });
  }
  if (name === "type_text") {
    if (device.platform !== "android") {
      return textResult("type_text is only implemented for Android", true);
    }
    const text = String(args.text ?? "").replaceAll(" ", "%s");
    await adbShell(device.serial, ["input", "text", shellQuote(text)]);
    return textResult({ ok: true });
  }
  if (name === "press_key") {
    if (device.platform !== "android") {
      return textResult("press_key is only implemented for Android", true);
    }
    await adbShell(device.serial, [
      "input",
      "keyevent",
      keycodeFor(String(args.key ?? "")),
    ]);
    return textResult({ ok: true });
  }
  if (name === "open_url") {
    const url = String(args.url ?? "");
    if (device.platform === "android") {
      await adbShell(device.serial, [
        "am",
        "start",
        "-a",
        "android.intent.action.VIEW",
        "-d",
        shellQuote(url),
      ]);
    } else {
      const result = await run("xcrun", [
        "simctl",
        "openurl",
        device.udid,
        url,
      ]);
      if (!result.success) {
        throw new Error(result.stderr.trim() || "simctl openurl failed");
      }
    }
    return textResult({ ok: true });
  }
  if (name === "launch_app") {
    const pkg = String(args.package ?? "");
    if (device.platform === "android") {
      const activity = args.activity ? String(args.activity) : undefined;
      if (activity) {
        await adbShell(device.serial, [
          "am",
          "start",
          "-n",
          `${pkg}/${activity}`,
        ]);
      } else {
        await adbShell(device.serial, [
          "monkey",
          "-p",
          pkg,
          "-c",
          "android.intent.category.LAUNCHER",
          "1",
        ]);
      }
    } else {
      const result = await run("xcrun", ["simctl", "launch", device.udid, pkg]);
      if (!result.success) {
        throw new Error(result.stderr.trim() || "simctl launch failed");
      }
    }
    return textResult({ ok: true });
  }
  if (name === "terminate_app") {
    const pkg = String(args.package ?? "");
    if (device.platform === "android") {
      await adbShell(device.serial, ["am", "force-stop", pkg]);
    } else {
      const result = await run("xcrun", [
        "simctl",
        "terminate",
        device.udid,
        pkg,
      ]);
      if (!result.success) {
        throw new Error(result.stderr.trim() || "simctl terminate failed");
      }
    }
    return textResult({ ok: true });
  }
  return textResult(`Unknown tool: ${name}`, true);
}

function jsonRpc(id: unknown, result: unknown) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

function jsonRpcError(id: unknown, code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

async function handleMcp(request: Request): Promise<Response> {
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      const host = new URL(origin).hostname;
      if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) {
        return Response.json(jsonRpcError(null, -32600, "Forbidden origin"), {
          status: 403,
        });
      }
    } catch {
      return Response.json(jsonRpcError(null, -32600, "Forbidden origin"), {
        status: 403,
      });
    }
  }
  const token = Deno.env.get("SIMULATOR_MCP_TOKEN");
  if (token && request.headers.get("authorization") !== `Bearer ${token}`) {
    return Response.json(jsonRpcError(null, -32000, "Unauthorized"), {
      status: 401,
    });
  }
  if (request.method !== "POST") {
    return Response.json(jsonRpcError(null, -32000, "Method not allowed."), {
      status: 405,
      headers: { allow: "POST" },
    });
  }
  let message: {
    id?: unknown;
    method?: string;
    params?: Record<string, unknown>;
  };
  try {
    message = await request.json();
  } catch {
    return Response.json(jsonRpcError(null, -32700, "Parse error"), {
      status: 400,
    });
  }

  if (message.id === undefined) {
    return new Response(null, { status: 202 });
  }
  try {
    switch (message.method) {
      case "initialize":
        return Response.json(jsonRpc(message.id, {
          protocolVersion: typeof message.params?.protocolVersion === "string"
            ? message.params.protocolVersion
            : "2025-03-26",
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "simulator", version: "0.1.0" },
        }));
      case "ping":
        return Response.json(jsonRpc(message.id, {}));
      case "tools/list":
        return Response.json(jsonRpc(message.id, { tools: TOOLS }));
      case "tools/call": {
        const name = String(message.params?.name ?? "");
        const args = (message.params?.arguments ?? {}) as Record<
          string,
          unknown
        >;
        const result = await callTool(name, args);
        return Response.json(jsonRpc(message.id, result));
      }
      default:
        return Response.json(
          jsonRpcError(message.id, -32601, "Method not found"),
        );
    }
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    return Response.json(jsonRpcError(message.id, -32603, text));
  }
}

async function requireDevice(): Promise<Device> {
  const device = await currentDevice();
  if (!device) {
    throw new Error("No running Android emulator or booted iOS simulator");
  }
  return device;
}

async function inputTap(x: number, y: number): Promise<void> {
  const device = await requireDevice();
  if (device.platform !== "android") {
    throw new Error("tap is only implemented for Android");
  }
  await adbShell(device.serial, [
    "input",
    "tap",
    String(Math.round(x)),
    String(Math.round(y)),
  ]);
}

async function inputSwipe(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  durationMs: number,
): Promise<void> {
  const device = await requireDevice();
  if (device.platform !== "android") {
    throw new Error("swipe is only implemented for Android");
  }
  await adbShell(device.serial, [
    "input",
    "swipe",
    String(Math.round(x1)),
    String(Math.round(y1)),
    String(Math.round(x2)),
    String(Math.round(y2)),
    String(Math.max(1, Math.round(durationMs))),
  ]);
}

async function inputText(text: string): Promise<void> {
  const device = await requireDevice();
  if (device.platform !== "android") {
    throw new Error("type_text is only implemented for Android");
  }
  await adbShell(device.serial, [
    "input",
    "text",
    shellQuote(text.replaceAll(" ", "%s")),
  ]);
}

async function inputKey(key: string): Promise<void> {
  const device = await requireDevice();
  if (device.platform !== "android") {
    throw new Error("press_key is only implemented for Android");
  }
  await adbShell(device.serial, ["input", "keyevent", keycodeFor(key)]);
}

async function readJsonBody(
  request: Request,
): Promise<Record<string, unknown> | null> {
  try {
    const value = await request.json();
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    // invalid JSON
  }
  return null;
}

function jsonError(error: unknown, status = 500): Response {
  return Response.json(
    { error: error instanceof Error ? error.message : String(error) },
    { status },
  );
}

initWindow();

Deno.serve({ hostname: "127.0.0.1", port }, async (request) => {
  const url = new URL(request.url);
  if (url.pathname === "/") {
    return new Response(HTML, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
  if (url.pathname === "/screen.png") {
    try {
      const device = await currentDevice();
      if (!device) return new Response("no device", { status: 503 });
      const png = await screenshot(device);
      fitWindowToPng(png);
      return new Response(new Uint8Array(png), {
        headers: {
          "content-type": "image/png",
          "cache-control": "no-store",
        },
      });
    } catch (error) {
      return new Response(
        error instanceof Error ? error.message : String(error),
        {
          status: 503,
        },
      );
    }
  }
  if (url.pathname.startsWith("/api/")) {
    if (request.method !== "POST") {
      return new Response("method not allowed", { status: 405 });
    }
    const body = await readJsonBody(request);
    if (!body) {
      return Response.json({ error: "invalid JSON body" }, { status: 400 });
    }
    try {
      if (url.pathname === "/api/tap") {
        const x = Number(body.x), y = Number(body.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          return Response.json({ error: "x and y are required" }, {
            status: 400,
          });
        }
        await inputTap(x, y);
        return Response.json({ ok: true });
      }
      if (url.pathname === "/api/swipe") {
        const x1 = Number(body.x1), y1 = Number(body.y1);
        const x2 = Number(body.x2), y2 = Number(body.y2);
        if (![x1, y1, x2, y2].every(Number.isFinite)) {
          return Response.json(
            { error: "x1, y1, x2, y2 are required" },
            { status: 400 },
          );
        }
        const duration = Number(body.durationMs);
        await inputSwipe(
          x1,
          y1,
          x2,
          y2,
          Number.isFinite(duration) ? duration : 300,
        );
        return Response.json({ ok: true });
      }
      if (url.pathname === "/api/text") {
        if (typeof body.text !== "string" || body.text.length === 0) {
          return Response.json({ error: "text is required" }, { status: 400 });
        }
        await inputText(body.text);
        return Response.json({ ok: true });
      }
      if (url.pathname === "/api/key") {
        if (typeof body.key !== "string" || !body.key) {
          return Response.json({ error: "key is required" }, { status: 400 });
        }
        await inputKey(body.key);
        return Response.json({ ok: true });
      }
    } catch (error) {
      return jsonError(error, 500);
    }
    return new Response("not found", { status: 404 });
  }
  if (url.pathname === "/mcp" || url.pathname === "/mcp/") {
    return await handleMcp(request);
  }
  return new Response("not found", { status: 404 });
});

Deno.serve({ hostname: "127.0.0.1", port: mcpPort }, async (request) => {
  const url = new URL(request.url);
  if (url.pathname === "/mcp" || url.pathname === "/mcp/") {
    return await handleMcp(request);
  }
  return new Response("not found", { status: 404 });
});
console.error(
  `Simulator MCP server listening on http://127.0.0.1:${mcpPort}/mcp`,
);
