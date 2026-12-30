import { readFileSync, statSync, existsSync } from "node:fs";
import { resolve } from "node:path";
const file = resolve(import.meta.dir, "../.local/connections.json");
type Reference = { file: string; variable?: string };
const needed = {
  db: ["DATABENTO_API_KEY"],
  public: ["PUBLIC_API_SECRET", "PUBLIC_ACCOUNT_ID"],
  fd: ["FINANCIAL_DATASETS_API_KEY"],
};
export type AuthProvider = keyof typeof needed;
export function readVariable(content: string, variable?: string) {
  if (!variable) return content.trim();
  if (!/^[A-Z][A-Z_0-9]*$/.test(variable))
    throw new Error("Invalid credential variable name.");
  const line = content
    .match(
      new RegExp(
        "^\\s*(?:export\\s+)?" + variable + "\\s*=[ \\t]*([^\\r\\n]*)",
        "m",
      ),
    )?.[1]
    .trim();
  if (!line || line.startsWith("$")) return "";
  const quoted = line.match(/^(["'])(.*)\1(?:\s+#.*)?$/);
  return quoted ? quoted[2] : line.replace(/\s+#.*$/, "").trim();
}
function readRef(name: string) {
  try {
    if (process.env.TAPE_NO_CONNECTIONS === "1" || !existsSync(file)) return "";
    const ref: Reference = JSON.parse(readFileSync(file, "utf8"))[name];
    if (!ref?.file) return "";
    const target = resolve(import.meta.dir, "..", ref.file);
    const stat = statSync(target);
    if (!stat.isFile() || stat.size > 1024 * 1024) throw Error();
    return readVariable(readFileSync(target, "utf8"), ref.variable);
  } catch {
    throw new Error(
      "Cannot read the configured reference for " +
        name +
        ". Check the mount and .local/connections.json.",
    );
  }
}
export function credentials(provider: AuthProvider) {
  const names = needed[provider];
  const supplied = (key: string) =>
    process.env[key]?.trim() ||
    (key === "PUBLIC_API_SECRET"
      ? process.env.PUBLIC_PERSONAL_SECRET?.trim()
      : "");
  const env = names.some((key) => supplied(key));
  // Avoid combining a supplied account ID with a secret from a different profile.
  return Object.fromEntries(
    names.map((key) => [key, env ? supplied(key) || "" : readRef(key)]),
  );
}
export function connected(provider: AuthProvider) {
  return Object.values(credentials(provider)).every(Boolean);
}
const locks = new Map<AuthProvider, Promise<void>>();
export async function withAuth<T>(
  provider: AuthProvider,
  fn: () => Promise<T>,
): Promise<T> {
  const previous = locks.get(provider);
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  locks.set(provider, current);
  try {
    await previous;
    const auth = credentials(provider);
    const restore = Object.keys(auth).map(
      (key) => [key, process.env[key]] as const,
    );
    try {
      for (const [key, value] of Object.entries(auth))
        if (value) process.env[key] = value;
      return await fn();
    } finally {
      for (const [key, prior] of restore)
        if (prior === undefined) delete process.env[key];
        else process.env[key] = prior;
    }
  } finally {
    release();
    if (locks.get(provider) === current) locks.delete(provider);
  }
}
