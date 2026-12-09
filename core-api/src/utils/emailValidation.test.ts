/// <reference types="bun-types" />
import { describe, expect, test } from "bun:test";
import { checkEmailFormat, normalizeEmail } from "./emailValidation";

describe("normalizeEmail", () => {
  test("trims and lower-cases", () => {
    expect(normalizeEmail("  Ali.Khan@Gmail.COM ")).toBe("ali.khan@gmail.com");
  });
  test("non-strings become empty", () => {
    expect(normalizeEmail(undefined)).toBe("");
    expect(normalizeEmail(42)).toBe("");
  });
});

describe("checkEmailFormat", () => {
  const ok = ["ali.khan@gmail.com", "Student123@GMAIL.com", "ali.khan+news@gmail.com", "x@uni.edu.pk", "first.last@company.co"];
  for (const e of ok) {
    test(`accepts ${e}`, () => {
      const r = checkEmailFormat(e);
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.email).toBe(e.toLowerCase());
    });
  }

  const broken: [string, string][] = [
    ["", "format"],
    ["plainaddress", "format"],
    ["@gmail.com", "format"],
    ["ali@", "format"],
    ["ali..khan@gmail.com", "format"],
    ["ali@gmail", "format"],
    ["ali@-gmail.com", "format"],
    ["ali khan@gmail.com", "format"],
    ["ali@gmail.c", "format"],
    ["abc@gmail.com", "gmail"],
    ["ali_khan@gmail.com", "gmail"],
    ["test@mailinator.com", "disposable"],
    ["x@10minutemail.com", "disposable"],
  ];
  for (const [e, reason] of broken) {
    test(`rejects ${JSON.stringify(e)} (${reason})`, () => {
      const r = checkEmailFormat(e);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe(reason as typeof r.reason);
    });
  }
});
