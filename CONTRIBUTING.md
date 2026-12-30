# Contributing to Tape

Start with the [offline walkthrough](README.md#quick-start). A useful bug report includes the Tape and Bun versions, operating system, terminal dimensions or chat client, and the smallest fictional input that reproduces the problem. For sensitive reports, use the [security policy](SECURITY.md).

## Working locally

Use Bun 1.3.11 or later. The tests use local examples, mocked HTTP and a local MCP client. No account, data subscription or running server is required.

```sh
bun install --frozen-lockfile
export TAPE_NO_CONNECTIONS=1
bun run format:check
bun run check
bun test
```

`TAPE_NO_CONNECTIONS` skips local file references. It does not clear environment variables. Use a shell without provider credentials. Run `bun run format` to apply Prettier.

## Where to start

- [CLI parsing](src/commands.ts) and [chat requests](src/chat.ts) feed the same [table calculations](src/tables.ts).
- [Chart layouts](src/visual.ts) and [replay layouts](src/plot.ts) produce terminal cells. The [canvas renderer](src/raster.ts) draws them for the player, images and video.
- [Provider interfaces](src/provider.ts) define rows and request options. Keep network tests mocked and use fabricated fixtures. Include missing data, units and failure cases when they affect the result.

Keep a pull request focused on one change. Describe what a reader should see, include a reproducible command and list the checks you ran. For a visual change, include a before and after view using synthetic data.

The [README animation](scripts/demo.ts) renders [Orbit](examples/orbit.csv) locally. To update it, install FFmpeg, keep the optional canvas dependency and run `bun run demo`. This replaces the GIF and PNG in `docs/assets`. Check the first frame, both chart views and the reduced-motion still before committing.

The [offline gallery](scripts/gallery.ts) uses a fixed seed to draw ten views from synthetic data. Run `bun run gallery` to create `tape-gallery/Tape-Demo.html` and the four input CSVs under `tape-gallery/examples`. Pass a different new directory as an argument to keep multiple builds.
