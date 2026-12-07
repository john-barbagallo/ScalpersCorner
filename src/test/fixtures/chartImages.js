// SYNTHETIC image bytes for chart-attachment tests: tiny headers with the fields the validator reads, never real
// screenshots. PNG / JPEG / WebP (VP8, VP8L, VP8X) plus spoofs.
const u32be = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const u16be = (n) => [(n >>> 8) & 255, n & 255]
const u32le = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]
const ascii = (s) => [...s].map((c) => c.charCodeAt(0))

export function png(w = 4, h = 3, pad = 0, seed = 0) {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...u32be(13), ...ascii('IHDR'), ...u32be(w), ...u32be(h), 8, 6, 0, 0, 0, 0, 0, 0, 0,
    ...u32be(0), ...ascii('IEND'), 0xae, 0x42, 0x60, 0x82, ...new Array(pad).fill(seed & 255)])
}
export function jpeg(w = 5, h = 2, pad = 0) {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...u16be(16), ...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
    0xff, 0xc0, ...u16be(17), 8, ...u16be(h), ...u16be(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, ...new Array(pad).fill(0), 0xff, 0xd9])
}
export function webpVp8x(w = 7, h = 6) {
  const body = [...ascii('WEBP'), ...ascii('VP8X'), ...u32le(10), 0, 0, 0, 0, (w - 1) & 255, ((w - 1) >> 8) & 255, 0, (h - 1) & 255, ((h - 1) >> 8) & 255, 0, 0, 0]
  return new Uint8Array([...ascii('RIFF'), ...u32le(body.length), ...body])
}
export function webpVp8(w = 9, h = 8) {
  const body = [...ascii('WEBP'), ...ascii('VP8 '), ...u32le(10), 0, 0, 0, 0x9d, 0x01, 0x2a, w & 255, (w >> 8) & 0x3f, h & 255, (h >> 8) & 0x3f, 0, 0]
  return new Uint8Array([...ascii('RIFF'), ...u32le(body.length), ...body])
}
export const svg = () => new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>')
export const html = () => new TextEncoder().encode('<!doctype html><script>alert(1)</script>')
export const gif = () => new Uint8Array([...ascii('GIF89a'), 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
export const exe = () => new Uint8Array([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0, 0xff, 0xff, 0, 0, ...new Array(40).fill(0)])
