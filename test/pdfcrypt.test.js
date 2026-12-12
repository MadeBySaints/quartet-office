"use strict";

/* Known-answer tests for the primitives behind PDF decryption. They are
   independent of the PDF reader so a broken cipher shows up here first. */

const test = require("node:test");
const assert = require("node:assert");
const Crypt = require("../js/formats/pdfcrypt.js");

const hex = value => Buffer.from(value).toString("hex");

test("MD5, SHA-256, SHA-384 and SHA-512 match published vectors", () => {
  assert.equal(hex(Crypt.md5("abc")), "900150983cd24fb0d6963f7d28e17f72");
  assert.equal(hex(Crypt.sha256("abc")),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(hex(Crypt.sha384("abc")),
    "cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed" +
    "8086072ba1e7cc2358baeca134c825a7");
  assert.equal(hex(Crypt.sha512("abc")),
    "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a" +
    "2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f");
});

test("RC4 matches the published Key/Plaintext vector", () => {
  assert.equal(hex(Crypt.rc4(Buffer.from("Key"), Buffer.from("Plaintext"))),
    "bbf316e8d940af0ad3");
});

test("AES-128 matches the FIPS-197 block vector", () => {
  const key = Buffer.from("000102030405060708090a0b0c0d0e0f", "hex");
  const plain = Buffer.from("00112233445566778899aabbccddeeff", "hex");
  const iv = Buffer.alloc(16);
  const encrypted = Crypt.aesCbcEncrypt(key, iv, plain);
  assert.equal(hex(encrypted), "69c4e0d86a7b0430d8cdb78070b4c55a");
  assert.equal(hex(Crypt.aesCbcDecrypt(key, Buffer.concat([iv, encrypted]))), hex(plain));
});

test("AES-256 CBC decrypts data from Node's cipher without padding damage", () => {
  const crypto = require("node:crypto");
  const key = Buffer.alloc(32, 7);
  const iv = Buffer.from("0102030405060708090a0b0c0d0e0f10", "hex");
  const cipher = crypto.createCipheriv("aes-256-cbc", key, iv);
  const data = Buffer.concat([iv, cipher.update("hello world"), cipher.final()]);
  assert.equal(Buffer.from(Crypt.aesCbcDecrypt(key, data)).toString(), "hello world");
});

test("a Standard handler rejects a wrong password with a typed error", () => {
  const dict = {
    R: 2, P: -44, Length: 40,
    O: { bytes: Uint8Array.from(Crypt.padPassword("owner")) },
    U: { bytes: new Uint8Array(32) }
  };
  assert.throws(() => Crypt.handler(dict, new Uint8Array(16), "nope"),
    error => error.code === "PDF_PASSWORD");
});
