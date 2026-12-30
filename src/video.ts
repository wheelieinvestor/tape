import { spawn } from "node:child_process";
import { once } from "node:events";
import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { type Report } from "./model";
import { renderCanvas } from "./raster";

export async function video(path: string, report: Report, speed = 1) {
  if (!/\.mp4$/i.test(path))
    throw new Error("Choose a new .mp4 file for the video.");
  if (
    await access(path).then(
      () => true,
      () => false,
    )
  )
    throw new Error("Video already exists. Choose a new filename.");
  const ffmpeg = Bun.which("ffmpeg");
  if (!ffmpeg) throw new Error("Video export requires ffmpeg in your PATH.");
  const { createCanvas } = await import("@napi-rs/canvas").catch(() => {
    throw new Error(
      "Install the optional canvas package with bun install in the Tape directory.",
    );
  });
  const w = 1542,
    h = 1080,
    fps = 60;
  const canvas = createCanvas(w, h),
    ctx = canvas.getContext("2d");
  ctx.fillStyle = "black";
  ctx.fillRect(0, 0, w, h);
  ctx.translate(11, 19);
  ctx.scale(1508 / 1728, 1040 / 1188);
  const child = spawn(
    ffmpeg,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-n",
      "-f",
      "rawvideo",
      "-pixel_format",
      "rgba",
      "-video_size",
      w + "x" + h,
      "-framerate",
      String(fps),
      "-i",
      "pipe:0",
      "-an",
      "-c:v",
      "libx264",
      "-crf",
      "15",
      "-threads",
      "4",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      resolve(path),
    ],
    {
      stdio: ["pipe", "ignore", "inherit"],
      env: { PATH: process.env.PATH, LANG: process.env.LANG },
    },
  );
  const closed = once(child, "close");
  child.stdin.on("error", () => {});
  try {
    const frames = Math.max(
      2,
      Math.round((report.duration * fps) / 1000 / speed),
    );
    for (let i = 0; i < frames; i++) {
      renderCanvas(
        ctx as unknown as CanvasRenderingContext2D,
        report,
        i / (frames - 1),
      );
      // The native bitmap is mutable. Wait for backpressure to clear before redrawing.
      if (child.stdin.destroyed)
        throw new Error("ffmpeg stopped before receiving all frames.");
      if (!child.stdin.write(canvas.data())) await once(child.stdin, "drain");
    }
    child.stdin.end();
    const [code] = await closed;
    if (code !== 0) throw new Error("ffmpeg could not write this video.");
  } finally {
    if (!child.stdin.writableEnded) {
      child.stdin.destroy();
      child.kill();
    }
  }
}
