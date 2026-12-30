import { oneLine, type Report } from "./model";
import { writeFile } from "node:fs/promises";

const escape = (s: string) =>
  oneLine(s).replace(/[&<>"]/g, (ch) => "&#" + ch.charCodeAt(0) + ";");
const icon = (name: string, path: string) =>
  `<svg data-for="${name}" viewBox="0 0 12 12" aria-hidden="true"><path d="${path}"/></svg>`;
// Controls take the host theme. The chart and its table keep the terminal palette.
const css = `
*{box-sizing:border-box}[hidden]{display:none!important}
:root{--ink:var(--foreground,#262626);--soft:var(--muted-foreground,#6b6b6b);--rule:var(--border,#d6d6d6);--mono:var(--font-mono,ui-monospace,Menlo,"DejaVu Sans Mono",Consolas,monospace)}
@media(prefers-color-scheme:dark){:root{--ink:var(--foreground,#ededed);--soft:var(--muted-foreground,#9a9a9a);--rule:var(--border,#3a3a3a)}}
.own{color-scheme:light dark}
body{margin:0;background:none;color:var(--ink);font:12px/1.5 var(--mono);-webkit-text-size-adjust:100%}
.page body{padding:20px 16px}
main{max-width:1050px;margin:auto;container-type:inline-size}
button,a{font:inherit;color:inherit;background:none;border:0;padding:0;text-decoration:none;cursor:pointer}
button:disabled{opacity:.35;cursor:default}
:focus-visible{outline:2px solid var(--ring,#68b0fb);outline-offset:2px;border-radius:3px}
#tabs{display:flex;flex-wrap:wrap;gap:2px 18px;margin-bottom:8px}
#tabs button{padding:5px 0;color:var(--soft);white-space:nowrap;max-width:32ch;overflow:hidden;text-overflow:ellipsis;border-bottom:1px solid transparent}
#tabs button:hover{color:var(--ink)}
#tabs [aria-selected=true]{color:var(--ink);border-color:currentColor}
figure{margin:0;padding:16px;background:#000;color:#eee;border-radius:var(--radius,8px)}
#plot{position:relative;border-radius:0;touch-action:pan-y;-webkit-user-select:none;user-select:none}
#plot[role]{cursor:crosshair}
#stage{position:relative}
canvas{display:block;width:100%;height:auto}
#mark{position:absolute;display:none;pointer-events:none;background:#ffffff24}
#mark.line{width:1px;background:#ffffff80}
.live #mark{display:block}
#tip{position:absolute;z-index:2;pointer-events:none;min-width:170px;max-width:min(340px,80%);padding:8px 10px;background:#0c0c0c;border:1px solid #3a3a3a;border-radius:3px;font-variant-numeric:tabular-nums}
#tip b{display:block;color:#949494;font-weight:400;margin-bottom:3px}
#tip div{display:flex;align-items:baseline;gap:8px}
#tip i{flex:none;width:7px;height:7px}
#tip span{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:pre}
#tip em{font-style:normal;font-weight:700;padding-left:12px;white-space:nowrap}
#tip small{display:block;color:#949494;font-size:11px;margin-top:3px}
#view{position:relative}
figcaption p,h2{margin:0;overflow-wrap:anywhere}
h2{font:inherit;background:#303030;padding:3px 9px;display:flex;gap:9px}
h2::before{content:"❯";color:#949494}
#feed{color:#52ff35;margin-top:10px}#feed,#lead{padding-left:2ch;text-indent:-2ch}#feed::before,#lead::before{content:"● "}
#size{color:#949494;padding-left:2ch}
#lead{margin-top:10px}
#notes{margin:12px 0 0;padding:0;list-style:none;color:#b4b4b4}
#notes li{padding-left:2ch;text-indent:-2ch;overflow-wrap:anywhere}
#notes li::before{content:"- ";color:#949494}
figure:not(.flat) figcaption{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.flat #view{display:none}.flat~#about{margin-top:10px}
footer{display:flex;align-items:center;gap:14px;margin-top:6px;min-height:28px}
#play{flex:none;width:24px;height:24px;margin-left:-6px;padding:6px}
#play svg{display:none;width:12px;height:12px;fill:currentColor}
#play[data-state=Play] [data-for=Play],#play[data-state=Pause] [data-for=Pause],#play[data-state=Replay] [data-for=Replay]{display:block}
#seek{flex:1;min-width:40px;height:24px;margin:0;appearance:none;-webkit-appearance:none;cursor:pointer;background:linear-gradient(to right,var(--ink) var(--at),var(--rule) var(--at)) center/100% 1px no-repeat}
#seek::-webkit-slider-thumb{-webkit-appearance:none;width:9px;height:9px;border-radius:50%;background:var(--ink)}
#seek::-moz-range-thumb{width:9px;height:9px;border:0;border-radius:50%;background:var(--ink)}
#pages,#turn{display:flex;align-items:center;gap:8px;white-space:nowrap}
#pages button,#turn button{min-width:24px;height:24px}
#zoom{display:none}
#zoom,#toggle{height:24px;color:var(--soft)}
#zoom:hover,#toggle:hover,#toggle[aria-expanded=true],a:hover{color:var(--ink)}
#about{margin:2px 0 0;color:var(--soft);font-size:11px;overflow-wrap:anywhere}
#about a{margin-left:1ch;white-space:nowrap;text-decoration:underline;text-decoration-color:var(--rule);text-underline-offset:3px}
#data{margin-top:12px;padding:4px 16px 10px;background:#000;color:#eee;border-radius:var(--radius,8px)}
.flat #data{margin-top:10px;padding:0}
#rows{overflow-x:auto;overscroll-behavior-x:contain;scrollbar-color:#565656 #000;scrollbar-width:thin}
table{border-collapse:separate;border-spacing:0;min-width:100%;font-variant-numeric:tabular-nums}
td,th{padding:5px 20px 5px 0;text-align:left;font-weight:400;vertical-align:top;white-space:nowrap;border-bottom:1px solid #1c1c1c}
.n{text-align:right}
tbody .long{white-space:normal;min-width:30ch;max-width:52ch;overflow-wrap:anywhere}
th{background:#000}
thead th{color:#949494;white-space:nowrap;border-color:#303030}
tr>:first-child{position:sticky;left:0;color:#eee}
tbody tr>.long:first-child{min-width:18ch;max-width:24ch}
tr>:last-child{padding-right:4px}
tbody tr:hover>*{background:#141414}
th button:hover,[aria-sort] button{color:#fff}
th small{color:#7d7d7d;font-size:11px;margin-left:1ch}
[aria-sort] button::after{content:" ↑"}[aria-sort=descending] button::after{content:" ↓"}
#turn{justify-content:flex-end;padding-top:8px;color:#949494}
@container(max-width:600px){
#tabs{gap:0 14px;flex-wrap:wrap}
#tabs button{flex:none;max-width:min(32ch,100%);padding:5px 0}
figure{padding:12px}
#plot.zoom{overflow-x:auto;touch-action:auto}
#plot.zoom #stage{width:864px}
#zoom{display:block}
#play,#seek,#zoom,#toggle,#pages button,#turn button{height:36px}
#play{width:36px;margin-left:-12px;padding:12px}
#data{padding:4px 12px 8px}
}
#compact{display:none}
@container(max-width:520px){
figure:not(.flat):not(.expanded) figcaption{position:static;width:auto;height:auto;overflow:visible;clip-path:none;white-space:normal;margin-bottom:10px}
#plot:not(.zoom){overflow:hidden}
#plot:not(.zoom) #stage{margin-top:var(--head);margin-bottom:var(--foot)}
figure:not(.flat):not(.expanded) #compact{display:block;color:#eee;margin:10px 0 0;padding:0;list-style:none}
#compact li{padding-left:2ch;text-indent:-2ch;overflow-wrap:anywhere}
#compact li::before{content:"- ";color:#949494}
footer{gap:9px}
#tip{font-size:11px}
#tip em{padding-left:3px}
}
`;

export async function makePage(
  reports: Report[],
  mode: "offline" | "app" = "offline",
) {
  const app = mode === "app";
  if (app && reports.length)
    throw Error("An MCP App receives its report from the host.");
  if (!app && !reports.length)
    throw new Error("Choose at least one chart to export.");
  const build = await Bun.build({
    entrypoints: [import.meta.dir + (app ? "/chat-app.ts" : "/player.ts")],
    target: "browser",
    format: "iife",
    minify: true,
  });
  if (!build.success) throw new Error("Could not bundle the chart viewer.");
  const js = await build.outputs[0].text();
  const data = JSON.stringify(reports).replace(/</g, "\\u003c");
  const title = app
    ? "Financial chart"
    : reports.length === 1
      ? escape(reports[0].figure?.table.title ?? reports[0].question)
      : "Financial charts";
  const tabs =
    reports.length > 1
      ? `<div id="tabs" role="tablist" aria-label="Charts">${reports.map(() => '<button type="button" role="tab" aria-controls="chart"></button>').join("")}</div>`
      : "";
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Tape</title>
<style>${css}</style></head>
<body><main>${tabs}
<figure id="chart"${tabs && ' role="tabpanel"'}>
<figcaption><h2 id="ask"></h2><p id="feed"></p><p id="size"></p><p id="lead"></p></figcaption>
<div id="view"><div id="plot"><div id="stage"><canvas width="1728" height="1188" aria-hidden="true"></canvas><div id="mark"></div></div></div><div id="tip" aria-hidden="true"></div></div>
<ul id="compact"></ul><ul id="notes"></ul></figure>
<footer><button type="button" id="play">${icon("Play", "M2 0l10 6-10 6z")}${icon("Pause", "M1 0h3v12H1zM8 0h3v12H8z")}${icon("Replay", "M6 1.5V0L2.5 2.6 6 5.2V3a3.5 3.5 0 1 1-3.5 3.5H1A5 5 0 1 0 6 1.5z")}</button><input type="range" id="seek" min="0" max="1000" value="1000" aria-label="Playback position"><div id="pages" hidden><button type="button" id="back" aria-label="Previous chart page">←</button><span></span><button type="button" id="ahead" aria-label="Next chart page">→</button></div><button type="button" id="zoom" aria-pressed="false">Enlarge</button><button type="button" id="toggle" aria-expanded="false" aria-controls="data">Data</button></footer>
<p id="about"><span id="origin"></span><a id="source" target="_blank" rel="noopener noreferrer"></a></p>
<div id="data" hidden><div id="rows" tabindex="0" role="region" aria-label="Chart data"></div><div id="turn"><span id="count"></span><button type="button" id="previous" aria-label="Previous rows">←</button><button type="button" id="next" aria-label="Next rows">→</button></div></div>
<noscript>Turn on JavaScript to see this chart.</noscript></main>
<script type="application/json" id="charts">${data}</script><script>${js.replaceAll("</script", "<\\/script")}</script></body></html>`;
}
export async function savePage(path: string, reports: Report[]) {
  await writeFile(path, await makePage(reports), { flag: "wx" });
}
