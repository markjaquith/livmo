CFLAGS = -std=c11 -Wall -Wextra -O2 $(shell pkg-config --cflags libusb-1.0)
FRAMEWORKS = -framework CoreGraphics -framework CoreFoundation
LDLIBS = $(FRAMEWORKS) $(shell pkg-config --libs libusb-1.0)

livmo-usb: livmo-usb.c profiles.h
	$(CC) $(CFLAGS) $< $(LDLIBS) -o $@

.PHONY: fake-usb
TEST_DIR ?= .
fake-usb: livmo-usb.c fake-usb.c profiles.h
	$(CC) $(CFLAGS) -Wno-unused-parameter $(filter %.c,$^) $(FRAMEWORKS) -o "$(TEST_DIR)/fake-usb"

profiles.h: profiles.ts ../src/lib/label-stock.ts
	bun profiles.ts > $@.tmp && mv $@.tmp $@
