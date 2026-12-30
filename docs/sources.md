# Sources and credits

Tape is an independent implementation. The [MIT license](../LICENSE) covers Tape's code, original documentation and the fictional [Orbit example](../examples/orbit.csv). The [README preview](../scripts/demo.ts) uses only that example and Tape's renderer. It contains no downloaded market data, reference footage or third-party logos.

## Offline replays

Five public demonstrations by [Virat Singh](https://x.com/virattt) inspired the replay layouts. Tape draws the charts from numerical approximations. It does not bundle or play the original videos. These examples illustrate the renderer and should not be used as verified financial history.

| Command         | Subject                                      | Reference                                                            |
| --------------- | -------------------------------------------- | -------------------------------------------------------------------- |
| `tape ipo`      | Quarterly US IPO valuations                  | [IPO post](https://x.com/virattt/status/2138370849149501786)         |
| `tape guidance` | Nvidia revenue guidance and reported results | [Guidance post](https://x.com/virattt/status/2137660815683580238)    |
| `tape banks`    | Equities trading revenue at three banks      | [Company KPI post](https://x.com/virattt/status/2137234005321810405) |
| `tape hedges`   | Coca-Cola derivative notionals               | [Derivatives post](https://x.com/virattt/status/2136511002900345060) |
| `tape fair`     | Goldman Sachs assets by valuation level      | [Fair value post](https://x.com/virattt/status/2134729131942109604)  |

- The [IPO reconstruction](../src/stories.ts) estimates quarterly totals from bar heights on either side of a scale change. The named valuations and visible counts come from the displayed numbers. Missing counters remain empty.
- The [other four replays](../data/replays.json) use rounded values from the visible readouts. Guidance percentages and beat classifications were shown separately, so calculations from the rounded pairs can differ. The open quarter has no result.
- Two omitted Nvidia dollar pairs use company releases, rounded to match the display. The January 2019 pair uses the [guidance update](https://nvidianews.nvidia.com/news/nvidia-updates-financial-guidance-for-fourth-quarter-of-fiscal-year-2019-6747502) for context and the [reported result](https://nvidianews.nvidia.com/news/nvidia-announces-financial-results-for-fourth-quarter-and-fiscal-2019). The October 2026 pair uses the [second-quarter outlook](https://investor.nvidia.com/news/press-release-details/2026/NVIDIA-Announces-Financial-Results-for-Second-Quarter-Fiscal-2027/) and [third-quarter result](https://investor.nvidia.com/news/press-release-details/2026/NVIDIA-Announces-Financial-Results-for-Third-Quarter-Fiscal-2027/).
- Tape approximates the timing and spacing in its own renderer. The original application, fonts and animations are not distributed here.

For fresh observations, consult the [live query guide](providers.md). A failed request returns an error and never substitutes a replay.

## Data and trademarks

The [Financial Datasets catalog](../data/financial-catalog.json) maps request paths, parameter names, accepted values and response fields from the [OpenAPI schema](https://www.financialdatasets.ai/openapi.json) and [documentation index](https://docs.financialdatasets.ai/llms.txt). Tape supplies its own descriptions, search terms, chart choices and command examples. The [Public.com](public.md) and [Databento](databento.md) guides link to the specifications used for those connectors. See [price and filing history](history.md) for SEC, CIK lookup and Yahoo Finance sources.

Provider access, market data, filings, third-party reference material and trademarks remain subject to their respective terms. Check redistribution rights before sharing an export. Tape has no affiliation with or endorsement from the providers or the creators of the referenced demonstrations.
