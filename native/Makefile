CFLAGS = -std=c11 -Wall -Wextra -O2 $(shell pkg-config --cflags libusb-1.0)
FRAMEWORKS = -framework CoreGraphics -framework CoreFoundation
LDLIBS = $(FRAMEWORKS) $(shell pkg-config --libs libusb-1.0)

livmo-usb: livmo-usb.c
	$(CC) $(CFLAGS) $< $(LDLIBS) -o $@

.PHONY: fake-usb
TEST_DIR ?= .
fake-usb: livmo-usb.c fake-usb.c
	$(CC) $(CFLAGS) -Wno-unused-parameter $^ $(FRAMEWORKS) -o "$(TEST_DIR)/fake-usb"
