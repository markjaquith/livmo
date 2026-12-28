GOFLAGS_LOCAL = -p 2 -tags ts_omit_logtail

.PHONY: build test
build:
	go build $(GOFLAGS_LOCAL) -o ../build/livmo-tailnet .

test:
	go test $(GOFLAGS_LOCAL) ./...
