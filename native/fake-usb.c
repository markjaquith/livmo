// Test-only libusb replacement. Never linked with libusb or the shipped helper.
#include <libusb.h>
#include <assert.h>
#include <stdlib.h>
#include <string.h>

struct libusb_device { uint16_t vendor, product; };
struct libusb_device_handle { libusb_device *device; };
static libusb_device_handle handle;

int libusb_init_context(libusb_context **ctx, const struct libusb_init_option options[], int n) { return 0; }
void libusb_exit(libusb_context *ctx) {}
const char *libusb_error_name(int code) { return "fake USB error"; }

ssize_t libusb_get_device_list(libusb_context *ctx, libusb_device ***list) {
    static libusb_device devices[8];
    static libusb_device *entries[9];
    // Always include an unrelated vendor and an unsupported DYMO.
    devices[0] = (libusb_device){0x1234, 0x0022};
    devices[1] = (libusb_device){0x0922, 0x0023};
    int count = 2;
    for (char *p = getenv("TEST_PIDS"); p && *p;) {
        assert(count < 8);
        long pid = strtol(p, &p, 10);
        assert(pid > 0 && pid <= 65535);
        devices[count++] = (libusb_device){0x0922, pid};
    }
    for (int i = 0; i < count; i++) entries[i] = &devices[i];
    *list = entries;
    return count;
}
void libusb_free_device_list(libusb_device **list, int unref) {}
int libusb_get_device_descriptor(libusb_device *dev, struct libusb_device_descriptor *desc) {
    desc->idVendor = dev->vendor;
    desc->idProduct = dev->product;
    return 0;
}
int libusb_open(libusb_device *dev, libusb_device_handle **out) {
    assert(!handle.device && dev->vendor == 0x0922 && dev->product <= 0x0022);
    handle.device = dev;
    *out = &handle;
    return 0;
}
void libusb_close(libusb_device_handle *h) {}
libusb_device *libusb_get_device(libusb_device_handle *h) { return h->device; }
int libusb_get_active_config_descriptor(libusb_device *dev, struct libusb_config_descriptor **out) {
    static const struct libusb_endpoint_descriptor endpoints[] = {
        {.bEndpointAddress = 1, .bmAttributes = LIBUSB_TRANSFER_TYPE_BULK},
        {.bEndpointAddress = 0x81, .bmAttributes = LIBUSB_TRANSFER_TYPE_BULK}
    };
    static const struct libusb_interface_descriptor alt = {
        .bInterfaceClass = LIBUSB_CLASS_PRINTER, .bNumEndpoints = 2, .endpoint = endpoints
    };
    static const struct libusb_interface interface = {.altsetting = &alt};
    static struct libusb_config_descriptor config = {.bNumInterfaces = 1, .interface = &interface};
    *out = &config;
    return 0;
}
void libusb_free_config_descriptor(struct libusb_config_descriptor *config) {}
int libusb_claim_interface(libusb_device_handle *h, int i) { return 0; }
int libusb_release_interface(libusb_device_handle *h, int i) { return 0; }
int libusb_bulk_transfer(libusb_device_handle *h, unsigned char ep, unsigned char *data,
                         int length, int *actual, unsigned timeout) {
    static int transfers;
    assert(h == &handle && !getenv("FORBID_TRANSFER"));
    if (transfers++ == 0) {
        assert(ep == 1 && length == 2 && !memcmp(data, "\x1b" "A", 2));
        *actual = 2;
    } else {
        assert(transfers == 2 && ep == 0x81 && length >= 1);
        data[0] = 3;
        *actual = 1;
    }
    return 0;
}
