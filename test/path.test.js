"use strict";

const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { resolveAsset, serveAsset } = require("../desktop/asset-path.js");

const ROOT = path.join(__dirname, "..");

test("serves a legitimate nested asset", () => {
  const full = resolveAsset(ROOT, "/js/theme-boot.js");
  assert.equal(full, path.join(ROOT, "js", "theme-boot.js"));
});

test("serves the index for the app root", () => {
  assert.equal(resolveAsset(ROOT, "/"), path.join(ROOT, "index.html"));
});

test("refuses a sibling folder that shares the root prefix", () => {
  assert.equal(resolveAsset(ROOT, "/../Quartet Office-evil/x"), null);
  assert.equal(resolveAsset(ROOT, "/..\\Quartet Office-evil\\x"), null);
});

test("refuses encoded dot segments", () => {
  assert.equal(resolveAsset(ROOT, "/%2e%2e/Quartet Office-evil/x"), null);
  assert.equal(resolveAsset(ROOT, "/%2e%2e%5cQuartet Office-evil%5cx"), null);
});

test("refuses malformed percent escapes instead of throwing", () => {
  assert.equal(resolveAsset(ROOT, "/%zz"), null);
});

test("the responder answers 403 for plain and encoded traversal", async () => {
  assert.equal((await serveAsset(ROOT, "quartet://app/../Quartet%20Office-evil/x")).status, 403);
  assert.equal((await serveAsset(ROOT, "quartet://app/%2e%2e/Quartet%20Office-evil/x")).status, 403);
  assert.equal((await serveAsset(ROOT, "quartet://app/%2e%2e%5cQuartet%20Office-evil%5cx")).status, 403);
});

test("the responder serves a real asset and 404s a missing one", async () => {
  const asset = await serveAsset(ROOT, "quartet://app/js/theme-boot.js");
  assert.equal(asset.status, 200);
  assert.equal(asset.type, "text/javascript; charset=utf-8");
  assert.ok(asset.body.length > 100);
  assert.equal((await serveAsset(ROOT, "quartet://app/not-here.txt")).status, 404);
});
