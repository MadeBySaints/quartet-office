"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");

test("every system theme button names the system, not Windows", () => {
  const page = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const buttons = page.match(/<button[^>]*data-theme-pref="system"[^>]*>/g) || [];
  assert.equal(buttons.length, 5, "all five theme switches must be present");
  buttons.forEach(button => {
    assert.match(button, /title="Match the system theme"/);
    assert.doesNotMatch(button, /windows/i);
  });
  assert.doesNotMatch(page, /match windows/i);
});

test("theme messages and commands do not claim a Windows setting", () => {
  const shared = fs.readFileSync(path.join(ROOT, "js", "shared.js"), "utf8");
  assert.doesNotMatch(shared, /windows theme/i);
  assert.match(shared, /Following the system theme/);
  assert.match(shared, /Follow the system theme/);
});
