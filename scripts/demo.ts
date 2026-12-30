// Make the README preview from the same two local queries as the walkthrough.
import { createCanvas } from "@napi-rs/canvas";
import { execute, parse } from "../src/commands";
import { color } from "../src/model";
import { page, renderCanvas } from "../src/raster";

process.chdir(import.meta.dir + "/..");
const query = (...args: string[]) =>
  execute(parse(["data", "examples/orbit.csv", ...args]));
const reports = [
  await query("--chart", "candle", "--ma", "5,15", "--unit", "USD"),
  await query("--y", "close", "--chart", "area", "--transform", "drawdown"),
];
const chart = createCanvas(page.width, page.height);
const width = 1344,
  height = 896;
const tile = createCanvas(width, height);
const ctx = tile.getContext("2d");

function frame(index: number, time: number) {
  renderCanvas(chart.getContext("2d"), reports[index], time);
  ctx.fillStyle = "#080a0c";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 91, width, height - 91);
  ctx.fillStyle = color.lime;
  for (const [i, h] of [14, 27, 21, 38].entries())
    ctx.fillRect(40 + 11 * i, 62 - h, 7, h);
  ctx.fillStyle = color.white;
  ctx.font = "bold 38px Helvetica, Arial, sans-serif";
  ctx.fillText("Tape", 96, 58);
  ctx.font = '22px Menlo, "DejaVu Sans Mono", monospace';
  ctx.fillStyle = "#959ba2";
  ctx.fillText("ORBIT  /  SYNTHETIC", 212, 54);
  for (const [i, label] of ["Candles", "Drawdown"].entries()) {
    const x = 984 + i * 168;
    ctx.fillStyle = i === index ? color.white : "#83888d";
    ctx.fillText(label, x, 54);
    if (i === index) {
      ctx.fillStyle = i ? color.red : color.lime;
      ctx.fillRect(x, 87, ctx.measureText(label).width, 4);
    }
  }
  // Replace the CLI request header with the two view names above.
  const top = 36 * 5;
  ctx.drawImage(
    chart,
    0,
    top,
    page.width,
    page.height - top,
    36,
    122,
    1272,
    742,
  );
}

const output = "docs/assets/";
frame(0, 1);
await Bun.write(output + "tape.png", tile.toBuffer("image/png"));

const ffmpeg = Bun.spawn(
  [
    "ffmpeg",
    "-v",
    "error",
    "-y",
    "-f",
    "image2pipe",
    "-framerate",
    "16",
    "-i",
    "-",
    "-vf",
    "split[a][b];[a]palettegen[p];[b][p]paletteuse=dither=none:diff_mode=rectangle",
    "-loop",
    "0",
    output + "tape.gif",
  ],
  { stdin: "pipe", stderr: "inherit" },
);
// Start on a complete chart for clients that show only the first frame.
for (let i = 0; i < 16; i++) ffmpeg.stdin.write(tile.toBuffer("image/png"));
for (const index of [1, 0]) {
  const start = 0.04;
  const frames = index ? 50 : 62;
  for (let i = 0; i <= frames; i++) {
    frame(index, start + ((0.91 - start) * i) / frames);
    const png = tile.toBuffer("image/png");
    for (let j = 0; j < (i === frames ? (index ? 34 : 18) : 1); j++)
      ffmpeg.stdin.write(png);
    await ffmpeg.stdin.flush();
  }
}
await ffmpeg.stdin.end();
if (await ffmpeg.exited) throw Error("Could not encode the README animation.");
