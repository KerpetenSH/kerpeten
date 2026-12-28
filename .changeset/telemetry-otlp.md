---
"kerpeten": minor
---

Kerpeten can now send telemetry of a review to your own OpenTelemetry collector. Set `KERPETEN_TELEMETRY=otlp` and `OTEL_EXPORTER_OTLP_ENDPOINT`, and every `kerpeten review` sends one trace, with a span for each stage, reviewer part, judged finding, model call and tool call, and metrics for tokens, durations, outcomes and findings. `OTEL_LOGS_EXPORTER=otlp` sends the log lines too, with the ids of the trace. It is off by default, and nothing about it is read from `.kerpeten.yml`. No prompt, code, file path, tool input or output, finding text or error message is sent unless `KERPETEN_TELEMETRY_CAPTURE` opens it with `prompts`, `tools`, `findings` or `paths`; API keys and tokens never are. A wrong setting stops the review before it starts, and a collector that is down only leaves a warning and holds the exit up for at most 5 seconds.
