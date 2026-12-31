#include <CoreGraphics/CoreGraphics.h>
#include <libusb.h>
#include <err.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <math.h>

// One process owns one job. Never detach other drivers or reset the USB device.
static libusb_device_handle *printer;
static int interface = -1;
static uint8_t in, out;

static void close_printer(void) {
    if (interface >= 0) libusb_release_interface(printer, interface);
    if (printer) libusb_close(printer);
    libusb_exit(NULL);
}

static void check(int rc, const char *operation) {
    if (rc < 0) errx(1, "%s: %s", operation, libusb_error_name(rc));
}

enum { LW450 = 0x0020, TURBO = 0x0021, TWIN = 0x0022 };
enum { UNSUPPORTED_ROLL = 3 };

static uint16_t open_printer(void) {
    check(libusb_init_context(NULL, NULL, 0), "Initialize USB");
    atexit(close_printer);
    libusb_device **devices;
    ssize_t count = libusb_get_device_list(NULL, &devices);
    check((int)count, "List USB devices");
    libusb_device *match = NULL;
    uint16_t product = 0;
    for (ssize_t i = 0; i < count; i++) {
        struct libusb_device_descriptor desc;
        if (libusb_get_device_descriptor(devices[i], &desc) ||
            desc.idVendor != 0x0922) continue;
        if (desc.idProduct != LW450 && desc.idProduct != TURBO && desc.idProduct != TWIN) continue;
        if (match) errx(1, "Multiple supported DYMO printers connected");
        match = devices[i];
        product = desc.idProduct;
    }
    if (!match) errx(2, "USB printer disconnected");
    check(libusb_open(match, &printer), "Open DYMO printer");
    libusb_free_device_list(devices, 1);
    struct libusb_config_descriptor *config;
    check(libusb_get_active_config_descriptor(libusb_get_device(printer), &config), "USB configuration");
    for (int i = 0; i < config->bNumInterfaces; i++) {
        const struct libusb_interface_descriptor *alt = config->interface[i].altsetting;
        if (!alt || alt->bInterfaceClass != LIBUSB_CLASS_PRINTER) continue;
        for (int j = 0; j < alt->bNumEndpoints; j++) {
            const struct libusb_endpoint_descriptor *ep = &alt->endpoint[j];
            if ((ep->bmAttributes & 3) != LIBUSB_TRANSFER_TYPE_BULK) continue;
            if (ep->bEndpointAddress & LIBUSB_ENDPOINT_IN) in = ep->bEndpointAddress;
            else out = ep->bEndpointAddress;
        }
        check(libusb_claim_interface(printer, alt->bInterfaceNumber), "Claim printer interface");
        interface = alt->bInterfaceNumber;
        break;
    }
    libusb_free_config_descriptor(config);
    if (!in || !out) errx(1, "Missing printer USB endpoints");
    return product;
}

static void send_bytes(uint8_t *bytes, int size) {
    int sent;
    check(libusb_bulk_transfer(printer, out, bytes, size, &sent, 10000), "USB write; check output before retrying");
    if (sent != size) errx(1, "Incomplete USB write; check output before retrying");
}

static uint8_t status(void) {
    uint8_t request[] = {27, 'A'}, reply[64];
    int received;
    send_bytes(request, sizeof request);
    check(libusb_bulk_transfer(printer, in, reply, sizeof reply, &received, 2000), "Read status");
    if (!received) errx(1, "Empty printer status");
    return reply[received - 1];
}

typedef struct {
    const char *id;
    int w, h, x, y, width, height;
} Stock;
static const Stock profiles[] = {
#include "profiles.h"
};
typedef struct {
    uint8_t data[1200 * (84 + 1) + 16];
    int size;
} Page;

static void encode(CGPDFPageRef page, Page *result, Stock s) {
    CGRect box = CGPDFPageGetBoxRect(page, kCGPDFMediaBox);
    if (fabs(box.size.width - s.w * .24) > .1 || fabs(box.size.height - s.h * .24) > .1 ||
        CGPDFPageGetRotationAngle(page)) errx(1, "Expected a portrait %s PDF", s.id);
    int stride = (s.width + 7) / 8;
    uint8_t *pixels = malloc(s.w * s.h);
    if (!pixels) err(1, "Allocate bitmap");
    memset(pixels, 255, s.w * s.h);
    CGColorSpaceRef gray = CGColorSpaceCreateDeviceGray();
    CGContextRef ctx = CGBitmapContextCreate(pixels, s.w, s.h, 8, s.w, gray, kCGImageAlphaNone);
    CGColorSpaceRelease(gray);
    if (!ctx) errx(1, "Cannot allocate label bitmap");
    CGContextScaleCTM(ctx, 300.0 / 72, 300.0 / 72);
    CGContextTranslateCTM(ctx, -box.origin.x, -box.origin.y);
    CGContextDrawPDFPage(ctx, page);
    CGContextRelease(ctx);

    // ESC L: stock length, ESC B: byte offset, ESC D: bytes per scan line.
    const uint8_t header[] = {27,'L',s.h >> 8,s.h & 255, 27,'B',0, 27,'D',stride};
    uint8_t *p = result->data;
    memcpy(p, header, sizeof header);
    p += sizeof header;
    uint8_t *end = p;
    for (int y = 0; y < s.h; y++) {
        for (int x = 0; x < s.w; x++) {
            if (pixels[y * s.w + x] < 128 &&
                (x < s.x || x >= s.x + s.width || y < s.y || y >= s.y + s.height))
                errx(4, "Text extends outside the printable area. Shorten the label.");
        }
    }
    for (int y = 0; y < s.height; y++) {
        *p++ = 0x16; // SYN: uncompressed row, black dots MSB first.
        memset(p, 0, stride);
        for (int x = 0; x < s.width; x++) {
            if (pixels[(s.y + y) * s.w + s.x + x] < 128) {
                p[x / 8] |= 0x80 >> (x % 8);
                end = p + stride;
            }
        }
        p += stride;
    }
    free(pixels);
    if (end == result->data + sizeof header) errx(1, "Empty label; check layout");
    *end++ = 27;
    *end++ = 'G'; // Short feed between labels; eject once at the end.
    result->size = (int)(end - result->data);
}

static void ready(void) {
    for (int i = 0; i < 50; i++) {
        uint8_t s = status();
        if (s & 0x20) errx(1, "Out of labels; check roll before retrying");
        if (s & 0x80) errx(1, "Printer error; check output before retrying");
        if (!(s & 0x40) && (s & 2)) return;
        usleep(100000);
    }
    errx(1, "Printer busy; check output before retrying");
}

static void emit(bool offline, uint8_t *data, int size) {
    if (offline) {
        if (fwrite(data, 1, size, stdout) != (size_t)size) err(1, "Write stream");
    } else send_bytes(data, size);
}

int main(int argc, char **argv) {
    if (argc == 2 && (!strcmp(argv[1], "status") || !strcmp(argv[1], "status-json"))) {
        unsigned product = open_printer();
        unsigned bits = status();
        if (!strcmp(argv[1], "status-json"))
            printf("{\"productId\":%u,\"status\":%u}\n", product, bits);
        else printf("%u\n", bits);
        return 0;
    }
    bool offline = argc > 1 && !strcmp(argv[1], "encode");
    const Stock *stock = profiles;
    if (argc >= 5 && !strncmp(argv[4], "--stock=", 8)) {
        stock = NULL;
        for (size_t i = 0; i < sizeof profiles / sizeof *profiles; i++)
            if (!strcmp(argv[4] + 8, profiles[i].id)) stock = profiles + i;
        if (!stock) errx(1, "Unknown DYMO label size");
        argv[4] = argv[5];
        argc--;
    }
    if ((argc != 4 && !(offline && argc == 5)) || (!offline && strcmp(argv[1], "print")) ||
        (strcmp(argv[2], "Left") && strcmp(argv[2], "Right")))
        errx(1, "Usage: livmo-usb status | status-json | print (Left|Right) label.pdf | encode (Left|Right) label.pdf [32|33|34]");
    uint16_t product = TWIN;
    if (argc == 5) {
        if (!strcmp(argv[4], "32")) product = LW450;
        else if (!strcmp(argv[4], "33")) product = TURBO;
        else if (strcmp(argv[4], "34")) errx(1, "Unsupported product ID");
    }
    CGDataProviderRef provider = CGDataProviderCreateWithFilename(argv[3]);
    if (!provider) errx(1, "Cannot open PDF");
    CGPDFDocumentRef doc = CGPDFDocumentCreateWithProvider(provider);
    CGDataProviderRelease(provider);
    if (!doc) errx(1, "Invalid PDF");
    size_t count = CGPDFDocumentGetNumberOfPages(doc);
    if (!count || count > 99) errx(1, "Expected 1–99 pages");
    Page *pages = calloc(count, sizeof(Page));
    if (!pages) err(1, "Allocate pages");
    for (size_t i = 0; i < count; i++) {
        CGPDFPageRef page = CGPDFDocumentGetPage(doc, i + 1);
        if (!page) errx(1, "Missing PDF page");
        encode(page, &pages[i], *stock);
    }
    CGPDFDocumentRelease(doc);

    uint8_t reset[156], setup[] = {27,'Q',0,0, 27,'B',0, 27,'h', 27,'e',
        27,'q', !strcmp(argv[2], "Left") ? '1' : '2'};
    uint8_t eject[] = {27,'E'};
    memset(reset, 27, sizeof reset);
    if (!offline) product = open_printer();
    if (product != TWIN && !strcmp(argv[2], "Right"))
        errx(UNSUPPORTED_ROLL, "Right roll requires a 450 Twin Turbo");
    emit(offline, reset, sizeof reset);
    // Only the Twin Turbo understands the final three bytes (ESC q n).
    emit(offline, setup, product == TWIN ? sizeof setup : sizeof setup - 3);
    for (size_t i = 0; i < count; i++) {
        if (!offline) ready();
        emit(offline, pages[i].data, pages[i].size);
    }
    emit(offline, eject, sizeof eject);
    free(pages);
    return 0;
}
