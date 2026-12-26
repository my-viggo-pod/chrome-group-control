# syntax=docker/dockerfile:1.7
# Minimal multi-stage build for official Tailscale derper binary.
# Default GO_VERSION matches Headscale v0.29.9 security baseline (Go 1.27.5).
# Default TAILSCALE_VERSION is pinned to stable release v1.106.7.

ARG GO_VERSION=1.27.5
ARG TAILSCALE_VERSION=v1.106.7

FROM golang:${GO_VERSION}-alpine AS builder

ARG TAILSCALE_VERSION
ARG TARGETOS=linux
ARG TARGETARCH=amd64

RUN apk add --no-cache git ca-certificates

ENV CGO_ENABLED=0 \
    GOOS=${TARGETOS} \
    GOARCH=${TARGETARCH}

WORKDIR /src

RUN go install \
      -trimpath \
      -ldflags="-s -w" \
      "tailscale.com/cmd/derper@${TAILSCALE_VERSION}"

FROM alpine:3.21 AS runtime

RUN apk add --no-cache ca-certificates tzdata \
 && addgroup -g 10001 -S derper \
 && adduser -u 10001 -S -G derper -H -s /sbin/nologin derper \
 && mkdir -p /var/lib/derper/certs \
 && chown -R derper:derper /var/lib/derper \
 && chmod 0750 /var/lib/derper /var/lib/derper/certs

COPY --from=builder /go/bin/derper /usr/local/bin/derper

USER derper:derper
VOLUME ["/var/lib/derper"]

EXPOSE 443/tcp 80/tcp 3478/udp

ENTRYPOINT ["/usr/local/bin/derper"]
