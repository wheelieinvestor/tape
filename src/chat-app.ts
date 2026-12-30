// This entry point is bundled into the MCP Apps UI only. Chart values arrive
// over the host bridge after initialization and are never interpreted as HTML.
import { App } from "@modelcontextprotocol/ext-apps";
import { version } from "../package.json";
const app = new App({ name: "Tape", version });
const message = document.createElement("p");
message.setAttribute("role", "status");
message.textContent = "Loading Tape…";
document.body.prepend(message);
const main = document.querySelector("main")!;
main.hidden = true;
let rendered = false;
app.ontoolresult = async (result) => {
  if (rendered) return;
  const data = result._meta?.tape;
  if (!data || typeof data !== "object" || result.isError) {
    message.textContent = "See the chart or data notes in the conversation.";
    return;
  }
  rendered = true;
  document.getElementById("charts")!.textContent = JSON.stringify([data]);
  try {
    main.hidden = false;
    await import("./player");
    message.remove();
  } catch {
    main.hidden = true;
    message.textContent = "Use the attached chart or offline player.";
  }
};
app.ontoolcancelled = () => {
  message.textContent = "Chart request stopped.";
};
void app.connect().catch(() => {
  message.textContent = "Open this chart inside an MCP Apps client.";
});
