import {
  mkdirSync,
  writeFileSync,
  unlinkSync,
  lstatSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { join } from "node:path";
import { chartId, chartSchema, type Saved, type ChartRequest } from "./chat";

// A chat client can replace its stdio process between messages. Public snapshots
// live briefly across that boundary. Brokerage results stay in process memory.
const ttl = 30 * 60 * 1000,
  maxSize = 48 * 1024 * 1024;
const expired =
  "That Tape result has expired or belongs to an unavailable session. Use a new quote before any paid download.";
type Entry = { value: Saved; expires: number };
export class ChartSession {
  private cache = new Map<string, Entry & { size: number }>();
  private bytes = 0;
  private dir?: string;
  constructor(root?: string) {
    if (root) this.dir = join(root, ".sessions");
  }
  private forget(id: string) {
    const entry = this.cache.get(id);
    if (entry) {
      this.bytes -= entry.size;
      this.cache.delete(id);
    }
  }
  private prune() {
    const now = Date.now();
    for (const [id, item] of this.cache)
      if (item.expires <= now) this.forget(id);
    if (!this.dir) return;
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    for (const name of readdirSync(this.dir)) {
      if (
        !name.endsWith(".json") ||
        !chartId.safeParse(name.slice(0, -5)).success
      )
        continue;
      const file = join(this.dir, name);
      try {
        const stat = lstatSync(file);
        if (stat.isFile() && stat.mtimeMs < now - ttl) unlinkSync(file);
      } catch {
        /* Another session can retire the same ticket. */
      }
    }
  }
  put(value: Saved) {
    const id = crypto.randomUUID(),
      expires = Date.now() + ttl;
    const json = JSON.stringify({ expires, value });
    const size = Buffer.byteLength(json);
    if (size > maxSize)
      throw Error(
        "Result exceeds the conversation's memory limit. Narrow the fields or dates.",
      );
    try {
      this.prune();
      if (this.dir && !value.personal) {
        writeFileSync(join(this.dir, id + ".json"), json, {
          flag: "wx",
          mode: 0o600,
        });
        return id;
      }
    } catch {
      /* A read-only volume can still support follow-ups in this process. */
    }
    while (this.cache.size >= 24 || this.bytes + size > 64 * 1024 * 1024)
      this.forget(this.cache.keys().next().value!);
    this.cache.set(id, { value, size, expires });
    this.bytes += size;
    return id;
  }
  get(id: string) {
    chartId.parse(id);
    const hit = this.cache.get(id);
    if (hit && hit.expires > Date.now()) return hit.value;
    if (hit) this.forget(id);
    if (this.dir) {
      const file = join(this.dir, id + ".json");
      try {
        const stat = lstatSync(file);
        if (
          stat.isFile() &&
          stat.size <= maxSize &&
          stat.mtimeMs > Date.now() - ttl
        ) {
          const entry: Entry = JSON.parse(readFileSync(file, "utf8"));
          if (entry.expires > Date.now() && !entry.value.personal)
            return entry.value;
        }
      } catch {
        /* Report a missing session without disclosing any local file paths. */
      }
    }
    throw Error(expired);
  }
  redeem(id: string): ChartRequest {
    const ticket = this.get(id).quote;
    if (!ticket) throw Error("Use the quote_id from a metered Tape estimate.");
    const quote = chartSchema.parse(ticket);
    if (!["db", "fd", "story"].includes(quote.source))
      throw Error("Not a metered resource.");
    // Consume before the first await, including for two different client processes.
    if (this.cache.has(id)) this.forget(id);
    else if (this.dir)
      try {
        unlinkSync(join(this.dir, id + ".json"));
      } catch {
        throw Error(expired);
      }
    return quote;
  }
}
