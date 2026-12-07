# The Go API for Cloudflare Containers. Built from ../../api (see
# image_build_context in wrangler.jsonc); api/Dockerfile is the Compose one
# and is left as it is. Multi-stage so the image is the binary and CA certs.
FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /api .

FROM alpine:3.22
RUN apk add --no-cache ca-certificates
COPY --from=build /api /api
EXPOSE 8080
CMD ["/api"]
