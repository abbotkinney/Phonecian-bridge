FROM golang:1.22-alpine AS build
WORKDIR /src
COPY ops/network-status/collector/go.mod ./
COPY ops/network-status/collector/cmd ./cmd
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/collector ./cmd/collector \
 && CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/agent ./cmd/agent

FROM alpine:3.20
RUN addgroup -S app && adduser -S -G app app
WORKDIR /app
COPY --from=build /out/collector /app/collector
COPY --from=build /out/agent /app/agent
COPY ops/network-status/index.html /app/static/index.html
COPY ops/network-status/inventory.json /app/static/inventory.json
RUN mkdir -p /app/data && chown -R app:app /app
USER app
ENV PORT=8080 PHONECIAN_STATIC_DIR=/app/static PHONECIAN_STATE_FILE=/app/data/network-status.json
EXPOSE 8080
ENTRYPOINT ["/app/collector"]
