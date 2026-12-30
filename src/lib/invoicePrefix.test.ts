import { describe, expect, it } from "vitest";
import { billingSettingsSchema } from "./billingValidation";

describe("Central invoice prefix validation", () => {
  const schema = billingSettingsSchema.shape.invoice_prefix;

  it.each([
    "INV",
    "PP",
    "PRP",
    "A1",
    "123",
    "99",
    "AB3",
  ])("accepts valid prefix %s", (prefix) => {
    expect(schema.parse(prefix)).toBe(prefix);
  });

  it.each([
    ["inv", "INV"],
    ["pp", "PP"],
    [" Inv ", "INV"],
    [" a1 ", "A1"],
  ])("normalizes prefix %s", (input, expected) => {
    expect(schema.parse(input)).toBe(expected);
  });

  it.each([
    "",
    "A",
    "ABCD",
    "PRIOSIS",
    "INV-2026",
    "A-B",
    "A_B",
    "A B",
    "A/B",
    "<AB>",
    "A@",
    "A.",
    "A!",
    "A\nB",
  ])("rejects invalid prefix %s", (prefix) => {
    expect(schema.safeParse(prefix).success).toBe(false);
  });

  it.each([
    null,
    123,
    true,
    {},
    [],
  ])("rejects invalid input type %j", (prefix) => {
    expect(schema.safeParse(prefix).success).toBe(false);
  });

  it("uses INV when prefix is omitted", () => {
    expect(schema.parse(undefined)).toBe("INV");
  });
});