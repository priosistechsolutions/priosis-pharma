
import { describe, expect, it } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import handler from "./resolve-tenant.js";

function createMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let jsonBody: unknown = null;

  const res = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
      return res;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(body: unknown) {
      jsonBody = body;
      return res;
    },
  } as unknown as VercelResponse;

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => jsonBody,
    getHeaders: () => headers,
  };
}

describe("Vercel Server-Side Tenant Resolver API", () => {
  it("rejects non-GET requests with 405", async () => {
    const req = { method: "POST", headers: {}, query: {} } as unknown as VercelRequest;
    const mock = createMockRes();

    await handler(req, mock.res);
    expect(mock.getStatus()).toBe(405);
  });

  it("prioritizes HTTP Host header over query string spoofing on platform domain", async () => {
    const req = {
      method: "GET",
      headers: { host: "priosis.online" },
      query: { host: "medicalstore1.in" },
    } as unknown as VercelRequest;
    const mock = createMockRes();

    await handler(req, mock.res);
    expect(mock.getStatus()).toBe(200);
    expect(mock.getBody()).toEqual({
      mode: "platform",
      hostname: "priosis.online",
      tenant: null,
    });
  });

  it("returns 503 cleanly for custom tenant host when server Supabase env vars are missing", async () => {
    const req = {
      method: "GET",
      headers: { host: "medicalstore1.in" },
      query: {},
    } as unknown as VercelRequest;
    const mock = createMockRes();

    await handler(req, mock.res);
    expect(mock.getStatus()).toBe(503);
    expect(mock.getBody()).toMatchObject({
      mode: "not_found",
      hostname: "medicalstore1.in",
      tenant: null,
    });
  });
});
