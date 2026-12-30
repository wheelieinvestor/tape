import { mkdir, writeFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { page, renderCanvas } from "./raster";
import { makePage } from "./export";
import { video } from "./video";
import type { Report } from "./model";

export async function snapshot(report: Report) {
  const { createCanvas } = await import("@napi-rs/canvas");
  const canvas = createCanvas(page.width, page.height);
  renderCanvas(canvas.getContext("2d"), report, 1);
  return canvas.toBuffer("image/png");
}
export async function artifacts(
  root: string,
  report: Report,
  png: Buffer | undefined,
  mp4 = false,
) {
  // Neither the path nor the file names come from the model.
  await mkdir(root, { recursive: true, mode: 0o700 });
  const dir = join(root, crypto.randomUUID());
  await mkdir(dir, { mode: 0o700 });
  const files = {
    html: join(dir, "Tape.html"),
    png: png ? join(dir, "Tape.png") : undefined,
    video: mp4 ? join(dir, "Tape.mp4") : undefined,
  };
  try {
    const opts = { flag: "wx", mode: 0o600 } as const;
    if (png && files.png) await writeFile(files.png, png, opts);
    await writeFile(files.html, await makePage([report]), opts);
    if (files.video) {
      try {
        await video(files.video, report);
      } catch {
        await rm(files.video, { force: true });
        files.video = undefined;
      }
    }
    return files;
  } catch (e) {
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
}
export const chatRoot = resolve(
  process.env.TAPE_CHAT_DIR || resolve(import.meta.dir, "../.local/chat"),
);
// Provide the same player as offline exports, but bootstrap with host-supplied
// data. No account, live data or model-generated markup is baked into the UI.
export async function appResource() {
  return makePage([], "app");
}
