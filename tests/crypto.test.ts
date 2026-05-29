import assert from "node:assert/strict";
import { test } from "node:test";
import { setRequiredEnv } from "./helpers/env";

test("token helpers hash and encrypt without exposing plaintext", async () => {
  setRequiredEnv();

  const {
    decryptSecret,
    encryptSecret,
    randomOpaqueToken,
    sha256Hex,
  } = await import("../src/services/crypto");

  assert.equal(
    sha256Hex("voice-calendar-agent"),
    "88d15fc6ff0944f3459e4a5a26f09fc29593330773ff408c85bd63aa831d87f7"
  );

  const token = randomOpaqueToken(24);
  assert.match(token, /^[A-Za-z0-9_-]+$/);

  const encrypted = encryptSecret("refresh-token-value");
  assert.notEqual(encrypted, "refresh-token-value");
  assert.match(encrypted, /^enc:v1:/);
  assert.equal(decryptSecret(encrypted), "refresh-token-value");
});
