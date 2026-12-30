# Using Tape in chat

Tape runs as a local Model Context Protocol (MCP) server over standard input and output. Your chat client supplies the model. Tape needs no model API key.

## Connect a client

1. Complete the [quick start](../README.md#quick-start). From the project directory, run `pwd -P` to find its absolute path.
2. In your client's **local stdio server** settings, use that path followed by `/bin/tape` as the command and `mcp` as the only argument. Clients that accept `mcpServers` JSON can use this example after you replace the path.
3. Restart the connection or open a fresh chat. Check that the client lists `tape_chart` and the four other tools below.

```json
{
  "mcpServers": {
    "tape": {
      "command": "/absolute/path/to/tape/bin/tape",
      "args": ["mcp"]
    }
  }
}
```

Keep spaces in paths as written inside the JSON string. If the client cannot find Bun, use the output of `command -v bun` as the command and `["--no-env-file", "/absolute/path/to/tape/src/mcp.ts"]` as the arguments. The server waits for protocol messages on stdin. Running it in a terminal by itself gives no chat prompt.

## Try a conversation

> Use Tape to plot these three closes in order. Jan 2, 2025 was $100, Jan 3 was $120 and Jan 6 was $90.

> Use the same closes to show drawdown. Which high did you measure from?

> Show the original rows alongside the drawdown values.

The last close is 25% below the $120 high. This example needs no market data connection. You can also ask to play the offline IPO replay or search the catalog for options data. A new ticker or date range can require a fresh request.

| Tool            | Purpose                                                             |
| --------------- | ------------------------------------------------------------------- |
| `tape_catalog`  | Search resources and inspect fields and access requirements locally |
| `tape_chart`    | Plot supplied rows, a replay or a data request                      |
| `tape_edit`     | Revise a chart using its original observations or export a video    |
| `tape_data`     | Page through the plotted values or underlying rows                  |
| `tape_download` | Use a quoted request with a confirmed spending limit                |

Clients with [MCP Apps](https://apps.extensions.modelcontextprotocol.io/api/) can show the interactive player. Press play or scrub through time. At the last frame, hover, tap or use the arrow keys to read values. Choose **Data** to sort a table when available. The player needs no external scripts. Other clients receive structured results and can display PNG previews when supported. Payloads over 2 MB omit embedded player data. Only clients with access to the local filesystem can open exported paths.

## Privacy and cost

- Configure provider credentials in the server environment or through [local file references](workbench.md#access-and-costs). A GUI client may have a different environment from your shell. Never paste secrets into chat. Tape accepts flat rows and offers no tool for arbitrary file paths, URLs or shell commands.
- A personal Public.com chart requires an explicit account request. For sensitive inline data, ask the model to set `personal: true`. Tape keeps these charts in process memory and disables file exports. The client and model still receive results and may retain them under their own settings.
- Tape writes ordinary charts, including pasted rows by default, under `.local/chat` in the installation. Set `TAPE_CHAT_DIR` to change this. HTML includes chart data. PNG needs the optional canvas package. Video also needs FFmpeg with libx264 in the server's path. Exports remain until removed.
- Chart IDs expire after 30 minutes. Ordinary snapshots under `.sessions` can survive reconnection and are pruned during later chart creation. Private charts may expire sooner if the process exits or its cache fills.
- Metered Financial Datasets and Databento history requests start with estimates. Tape instructs the model to obtain your approval for the specific request and maximum dollar amount. The server checks the single-use quote and cap. Databento reference data needs separate license confirmation and has no enforceable quote.
- Financial Datasets estimates use the catalog's Build list rates. A multi-endpoint story uses the highest applicable page rate for its entire page budget. Actual account pricing can differ. A failure or page limit can leave charges for pages already delivered.
