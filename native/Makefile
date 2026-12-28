CFLAGS = -std=c11 -Wall -Wextra -O2 $(shell pkg-config --cflags libusb-1.0)
LDLIBS = -framework CoreGraphics -framework CoreFoundation $(shell pkg-config --libs libusb-1.0)

livmo-usb: livmo-usb.c
	$(CC) $(CFLAGS) $< $(LDLIBS) -o $@
