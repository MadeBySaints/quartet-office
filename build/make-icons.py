"""Draws the Quartet app icons and writes assets/icons/<app>.{png,ico}.

Everything is generated from shapes in normalised coordinates, rendered once
at 768px and box-filtered down to each icon size, so no image library or
binary asset is needed. Run from the project root:  py build/make-icons.py
"""

import math
import os
import struct
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), "assets", "icons")
MASTER = 768
SIZES = [16, 24, 32, 48, 64, 128, 256]
# Linux packages read one square PNG; AppImage tooling asks for at least 512 px.
PNG_SIZE = 512

ACCENTS = {
    "office": "#0f172a",
    "docs": "#2b579a",
    "sheets": "#217346",
    "slides": "#c43e1c",
    "photos": "#0f7b8a",
}

WHITE = (255, 255, 255, 255)
CLEAR = (0, 0, 0, 0)


def rgb(value):
    value = value.lstrip("#")
    return (int(value[0:2], 16), int(value[2:4], 16), int(value[4:6], 16), 255)


class Canvas:
    def __init__(self, size):
        self.size = size
        self.buf = bytearray(size * size * 4)

    def span(self, y, x0, x1, colour):
        x0 = max(0, int(math.ceil(x0)))
        x1 = min(self.size, int(math.floor(x1)))
        if x1 <= x0:
            return
        start = (y * self.size + x0) * 4
        self.buf[start:start + (x1 - x0) * 4] = bytes(colour) * (x1 - x0)

    def round_rect(self, x0, y0, x1, y1, r, colour):
        y0, y1 = min(y0, y1), max(y0, y1)
        r = max(0.0, min(r, (x1 - x0) / 2.0, (y1 - y0) / 2.0))
        top = max(0, int(y0))
        bottom = min(self.size, int(math.ceil(y1)))
        for y in range(top, bottom):
            yc = y + 0.5
            if yc < y0 + r:
                dy = (y0 + r) - yc
                dx = math.sqrt(max(0.0, r * r - dy * dy))
                self.span(y, x0 + r - dx, x1 - r + dx, colour)
            elif yc > y1 - r:
                dy = yc - (y1 - r)
                dx = math.sqrt(max(0.0, r * r - dy * dy))
                self.span(y, x0 + r - dx, x1 - r + dx, colour)
            else:
                self.span(y, x0, x1, colour)

    def circle(self, cx, cy, r, colour):
        top = max(0, int(cy - r))
        bottom = min(self.size, int(math.ceil(cy + r)))
        for y in range(top, bottom):
            dy = (y + 0.5) - cy
            if abs(dy) > r:
                continue
            dx = math.sqrt(max(0.0, r * r - dy * dy))
            self.span(y, cx - dx, cx + dx, colour)

    def polygon(self, points, colour):
        ys = [p[1] for p in points]
        top = max(0, int(min(ys)))
        bottom = min(self.size, int(math.ceil(max(ys))))
        for y in range(top, bottom):
            yc = y + 0.5
            hits = []
            for i in range(len(points)):
                x0, y0 = points[i]
                x1, y1 = points[(i + 1) % len(points)]
                if (y0 <= yc < y1) or (y1 <= yc < y0):
                    hits.append(x0 + (yc - y0) / (y1 - y0) * (x1 - x0))
            hits.sort()
            for i in range(0, len(hits) - 1, 2):
                self.span(y, hits[i], hits[i + 1], colour)

    def triangle(self, a, b, c, colour):
        ys = (a[1], b[1], c[1])
        top = max(0, int(min(ys)))
        bottom = min(self.size, int(math.ceil(max(ys))))
        for y in range(top, bottom):
            yc = y + 0.5
            hits = []
            for p, q in ((a, b), (b, c), (c, a)):
                if (p[1] <= yc < q[1]) or (q[1] <= yc < p[1]):
                    t = (yc - p[1]) / (q[1] - p[1])
                    hits.append(p[0] + t * (q[0] - p[0]))
            if len(hits) >= 2:
                self.span(y, min(hits), max(hits), colour)


def paint(app, size):
    c = Canvas(size)
    s = float(size)
    f = lambda v: v * s
    accent = rgb(ACCENTS[app])

    c.round_rect(f(0.02), f(0.02), f(0.98), f(0.98), f(0.23), accent)

    if app == "docs":
        for x0, y0, x1, y1 in ((0.26, 0.26, 0.74, 0.34),
                               (0.26, 0.44, 0.78, 0.52),
                               (0.26, 0.62, 0.58, 0.70)):
            c.round_rect(f(x0), f(y0), f(x1), f(y1), f(0.025), WHITE)

    elif app == "sheets":
        cells = ((0.22, 0.22, 0.78, 0.29),
                 (0.22, 0.71, 0.78, 0.78),
                 (0.22, 0.22, 0.29, 0.78),
                 (0.71, 0.22, 0.78, 0.78),
                 (0.475, 0.29, 0.525, 0.71),
                 (0.29, 0.475, 0.71, 0.525))
        for x0, y0, x1, y1 in cells:
            c.round_rect(f(x0), f(y0), f(x1), f(y1), f(0.015), WHITE)

    elif app == "slides":
        c.round_rect(f(0.20), f(0.18), f(0.80), f(0.64), f(0.06), WHITE)
        c.round_rect(f(0.25), f(0.23), f(0.75), f(0.59), f(0.035), accent)
        c.triangle((f(0.44), f(0.30)), (f(0.44), f(0.52)), (f(0.62), f(0.41)), WHITE)

    elif app == "photos":
        # White photo frame with a sun and two hills in the accent colour.
        c.round_rect(f(0.16), f(0.20), f(0.84), f(0.78), f(0.08), WHITE)
        c.circle(f(0.36), f(0.34), f(0.055), accent)
        c.triangle((f(0.18), f(0.72)), (f(0.42), f(0.44)), (f(0.62), f(0.72)), accent)
        c.triangle((f(0.46), f(0.72)), (f(0.63), f(0.50)), (f(0.82), f(0.72)), accent)

    elif app == "office":
        tiles = ((0.17, 0.17, 0.47, 0.47, ACCENTS["docs"]),
                 (0.53, 0.17, 0.83, 0.47, ACCENTS["sheets"]),
                 (0.17, 0.53, 0.47, 0.83, ACCENTS["slides"]),
                 (0.53, 0.53, 0.83, 0.83, ACCENTS["photos"]))
        for x0, y0, x1, y1, colour in tiles:
            c.round_rect(f(x0), f(y0), f(x1), f(y1), f(0.075), rgb(colour))

    return c


def downsample(canvas, factor):
    size = canvas.size // factor
    out = Canvas(size)
    src = canvas.buf
    stride = canvas.size * 4
    total = factor * factor
    for y in range(size):
        for x in range(size):
            r = g = b = a = 0
            start = (y * factor) * stride + (x * factor) * 4
            for yy in range(factor):
                row = src[start + yy * stride: start + yy * stride + factor * 4]
                r += sum(row[0::4])
                g += sum(row[1::4])
                b += sum(row[2::4])
                a += sum(row[3::4])
            o = (y * size + x) * 4
            out.buf[o:o + 4] = bytes((r // total, g // total, b // total, a // total))
    return out


def png_bytes(canvas):
    raw = bytearray()
    stride = canvas.size * 4
    for y in range(canvas.size):
        raw.append(0)
        raw += canvas.buf[y * stride: (y + 1) * stride]

    def chunk(kind, data):
        return (struct.pack(">I", len(data)) + kind + data +
                struct.pack(">I", zlib.crc32(kind + data) & 0xffffffff))

    return (b"\x89PNG\r\n\x1a\n" +
            chunk(b"IHDR", struct.pack(">IIBBBBB", canvas.size, canvas.size, 8, 6, 0, 0, 0)) +
            chunk(b"IDAT", zlib.compress(bytes(raw), 9)) +
            chunk(b"IEND", b""))


def ico_bytes(images):
    header = struct.pack("<HHH", 0, 1, len(images))
    entries = b""
    payload = b""
    offset = 6 + 16 * len(images)
    for size, data in images:
        entries += struct.pack("<BBBBHHII",
                               0 if size >= 256 else size,
                               0 if size >= 256 else size,
                               0, 0, 1, 32, len(data), offset)
        offset += len(data)
        payload += data
    return header + entries + payload


def main():
    os.makedirs(OUT, exist_ok=True)
    for app in ACCENTS:
        master = paint(app, MASTER)
        images = []
        for size in SIZES:
            frame = downsample(master, MASTER // size)
            images.append((size, png_bytes(frame)))
        with open(os.path.join(OUT, app + ".ico"), "wb") as handle:
            handle.write(ico_bytes(images))
        # The PNG is its own 512 px render: an .ico entry cannot hold more than
        # 256 px reliably, and the Linux packages need the larger square.
        with open(os.path.join(OUT, app + ".png"), "wb") as handle:
            handle.write(png_bytes(paint(app, PNG_SIZE)))
        print("wrote assets/icons/" + app + ".ico (" +
              ", ".join(str(s) for s in SIZES) + ") and " + app + ".png (" +
              str(PNG_SIZE) + " px)")


if __name__ == "__main__":
    main()
