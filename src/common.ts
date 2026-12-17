/**
 * Shared helpers for the two simulator lifecycle CLIs.
 *
 * Process handling and the boot/stop logic are adapted from serve-emu
 * (Android, https://github.com/jiunshinn/serve-emu) and serve-sim
 * (iOS, https://github.com/EvanBacon/serve-sim), both Apache-2.0.
 */

export interface RunResult {
  success: boolean;
  code: number;
  stdout: string;
  stderr: string;
}

export interface RunOptions {
  timeoutMs?: number;
}

const decoder = new TextDecoder();

/** Run a command with piped stdio. Never throws: a missing binary is code 127. */
export async function run(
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

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isExecutableFile(path: string): boolean {
  try {
    const stat = Deno.statSync(path);
    return stat.isFile && ((stat.mode ?? 0) & 0o111) !== 0;
  } catch {
    return false;
  }
}

export function findOnPath(name: string): string | undefined {
  const pathEnv = Deno.env.get("PATH") ?? "";
  for (const dir of pathEnv.split(":")) {
    if (!dir) continue;
    const candidate = `${dir.replace(/\/+$/, "")}/${name}`;
    if (isExecutableFile(candidate)) return candidate;
  }
  return undefined;
}

export function tmpDir(): string {
  const dir = Deno.env.get("TMPDIR");
  return dir && dir.length > 0 ? dir.replace(/\/+$/, "") : "/tmp";
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function fail(program: string, message: string): never {
  throw new Error(`${program}: ${message}`);
}

export function tailLines(text: string, count = 20): string {
  const lines = text.trimEnd().split(/\r?\n/);
  return lines.slice(-count).join("\n");
}

export function parsePositiveInt(value: string, what: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${what} must be a positive integer (got "${value}")`);
  }
  return parsed;
}

/** A string option from parseArgs, or undefined. */
export function optionString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** A boolean option from parseArgs. */
export function optionBool(value: unknown): boolean {
  return value === true;
}
