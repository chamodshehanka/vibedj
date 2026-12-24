VERSION ?= $(shell git describe --tags --abbrev=0 2>/dev/null | sed "s/^v//" || echo dev)
LDFLAGS := -s -w -X main.version=$(VERSION)

.PHONY: client build install test release clean

client:
	cd client && npm install --no-audit --no-fund && npx tsc -p . && node build.mjs

build: client
	CGO_ENABLED=0 go build -trimpath -ldflags "$(LDFLAGS)" -o vibedj ./cmd/vibedj

install: client
	CGO_ENABLED=0 go install -trimpath -ldflags "$(LDFLAGS)" ./cmd/vibedj

test:
	go vet ./...
	go test ./...

release: client
	@mkdir -p dist
	@for t in darwin/amd64 darwin/arm64 linux/amd64 linux/arm64 windows/amd64; do \
	  os=$${t%/*}; arch=$${t#*/}; ext=; [ $$os = windows ] && ext=.exe; \
	  echo "building $$os/$$arch"; \
	  CGO_ENABLED=0 GOOS=$$os GOARCH=$$arch go build -trimpath -ldflags "$(LDFLAGS)" -o dist/vibedj-$$os-$$arch$$ext ./cmd/vibedj || exit 1; \
	done

clean:
	rm -rf vibedj dist
