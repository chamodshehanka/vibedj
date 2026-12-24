# The voting service for Cloud Run (cmd/vibedj-crowd). It serves only the vote page: the console runs on your laptop.
FROM golang:1.25-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /vibedj-crowd ./cmd/vibedj-crowd

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /vibedj-crowd /vibedj-crowd
ENTRYPOINT ["/vibedj-crowd"]
