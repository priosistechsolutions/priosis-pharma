import { describe, expect, it } from "vitest";
import { classifyHostname, normalizeHostname } from "@/utils/hostname";

describe("Hostname Classification", () => {
  it("normalizes ports and comma-separated forwarded headers", () => {
    expect(normalizeHostname("MedicalStore1.IN:443")).toBe("medicalstore1.in");
    expect(normalizeHostname("citypharmacy.in, proxy.internal")).toBe("citypharmacy.in");
  });

  it("routes main platform hosts to platform mode", () => {
    expect(classifyHostname("priosis.online", "priosis.online").classification).toBe("platform");
    expect(classifyHostname("www.priosis.online", "priosis.online").classification).toBe("platform");
    expect(classifyHostname("localhost:5173", "priosis.online").classification).toBe("platform");
    expect(classifyHostname("priosis-preview.vercel.app", "priosis.online").classification).toBe(
      "platform"
    );
  });

  it("routes custom pharmacy domains strictly to tenant mode", () => {
    expect(classifyHostname("medicalstore1.in", "priosis.online").classification).toBe("tenant");
    expect(classifyHostname("citypharmacy.in", "priosis.online").classification).toBe("tenant");
    expect(classifyHostname("abcmedical.com", "priosis.online").classification).toBe("tenant");
  });
});
