VERSION ?= $(shell cat VERSION 2>/dev/null || echo dev)
LDFLAGS := -s -w -X main.version=$(VERSION)

.PHONY: client build install test e2e release clean

client:
	cd client && npm install --no-audit --no-fund && npm run typecheck && npm run build

build: client
	CGO_ENABLED=0 go build -trimpath -ldflags "$(LDFLAGS)" -o vibedj ./cmd/vibedj

install: client
	CGO_ENABLED=0 go install -trimpath -ldflags "$(LDFLAGS)" ./cmd/vibedj

test:
	cd client && npm test
	go vet ./...
	go test ./...

# Rehearses a generated set in headless Chrome. Needs Chrome; set CHROME to its path if it is not found.
e2e:
	go build -o vibedj ./cmd/vibedj
	cd client && node scripts/e2e.mjs ../vibedj

release: client
	@mkdir -p dist
	@for t in darwin/amd64 darwin/arm64 linux/amd64 linux/arm64 windows/amd64; do \
	  os=$${t%/*}; arch=$${t#*/}; ext=; [ $$os = windows ] && ext=.exe; \
	  echo "building $$os/$$arch"; \
	  CGO_ENABLED=0 GOOS=$$os GOARCH=$$arch go build -trimpath -ldflags "$(LDFLAGS)" -o dist/vibedj-$$os-$$arch$$ext ./cmd/vibedj || exit 1; \
	done

clean:
	rm -rf vibedj dist
