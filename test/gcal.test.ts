import assert from "node:assert/strict";
import { test } from "node:test";

process.env.GCAL_OWNER_EMAIL = "owner@gmail.com";
const { cleanGuests } = await import("../src/gcal.ts");

test("참석자 정리: 주최자·중복 제거, 소문자, 형식 검사", () => {
  assert.deepEqual(cleanGuests(["A@x.com", "a@x.com", "owner@gmail.com", " b@y.co "]), ["a@x.com", "b@y.co"]);
  assert.throws(() => cleanGuests(["nope"]));
});
