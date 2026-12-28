import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { readFile } from "node:fs/promises";

const mockRpc = vi.fn();

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: mockRpc,
  }),
}));

import handler from "./platform-homepage.js";

function createMockRes() {
  let statusCode = 200;
  let body = "";
  const headers: Record<string, string> = {};

  const res = {
    setHeader(key: string, value: string) {
      headers[key.toLowerCase()] = value;
      return res;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    send(payload: string) {
      body = payload;
      return res;
    },
    end() {
      return res;
    },
  } as unknown as VercelResponse;

  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
    getHeader: (key: string) => headers[key.toLowerCase()],
  };
}

describe("Vercel platform homepage SEO rendering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("SUPABASE_ANON_KEY", "anon-test-key");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("serves static SPA HTML to non-platform domains without calling Supabase", async () => {
    const req = {
      method: "GET",
      headers: { host: "preview.vercel.app" },
    } as unknown as VercelRequest;

    const mock = createMockRes();
    await handler(req, mock.res);

    const template = await readFile("dist/spa-shell.html", "utf8");

    expect(mock.getStatus()).toBe(200);
    expect(mock.getHeader("content-type")).toContain("text/html");
    expect(mock.getBody()).toBe(template);
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it("injects published SEO metadata and social image into the HTML", async () => {
    mockRpc.mockResolvedValueOnce({
      data: {
        seo: {
          title: "Published PRIOSIS PHARMA",
          description: "Published platform description",
          ogImageUrl: "https://cdn.example.com/og-image.png",
        },
        brand: { name: "PRIOSIS PHARMA" },
      },
      error: null,
    });

    const req = {
      method: "GET",
      headers: { host: "priosispharma.priosis.online" },
    } as unknown as VercelRequest;

    const mock = createMockRes();
    await handler(req, mock.res);

    expect(mock.getStatus()).toBe(200);
    expect(mock.getHeader("content-type")).toContain("text/html");
    expect(mock.getBody()).toContain("<title>Published PRIOSIS PHARMA</title>");
    expect(mock.getBody()).toContain('property="og:image"');
    expect(mock.getBody()).toContain('name="twitter:image"');
    expect(mock.getBody()).toContain("https://cdn.example.com/og-image.png");
  });

  it("escapes HTML characters in published metadata", async () => {
    mockRpc.mockResolvedValueOnce({
      data: {
        seo: {
          title: 'PRIOSIS <script>alert("x")</script>',
          description: 'Safe & secure "pharmacy" platform',
          ogImageUrl: null,
        },
      },
      error: null,
    });

    const req = {
      method: "GET",
      headers: { host: "priosispharma.priosis.online" },
    } as unknown as VercelRequest;

    const mock = createMockRes();
    await handler(req, mock.res);

    expect(mock.getStatus()).toBe(200);
    expect(mock.getBody()).toContain("&lt;script&gt;");
    expect(mock.getBody()).toContain("Safe &amp; secure");
    expect(mock.getBody()).not.toContain('<script>alert("x")</script>');
  });

  it("keeps static HTML when the public settings RPC returns an error", async () => {
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { message: "RPC unavailable" },
    });

    const req = {
      method: "GET",
      headers: { host: "priosispharma.priosis.online" },
    } as unknown as VercelRequest;

    const mock = createMockRes();
    await handler(req, mock.res);

    const template = await readFile("dist/spa-shell.html", "utf8");

    expect(mock.getStatus()).toBe(200);
    expect(mock.getBody()).toContain("<title>");
    expect(mock.getBody()).toContain("google-site-verification");
    expect(mock.getBody()).toContain(template.match(/<title>[\s\S]*?<\/title>/)?.[0] ?? "");
  });

  it("keeps static HTML when the public settings RPC throws a network exception", async () => {
    mockRpc.mockRejectedValueOnce(new Error("Network unavailable"));

    const req = {
      method: "GET",
      headers: { host: "priosispharma.priosis.online" },
    } as unknown as VercelRequest;

    const mock = createMockRes();
    await handler(req, mock.res);

    const template = await readFile("dist/spa-shell.html", "utf8");

    expect(mock.getStatus()).toBe(200);
    expect(mock.getBody()).toBe(template);
    expect(mock.getHeader("content-type")).toContain("text/html");
  });
  it("rejects non-GET and non-HEAD methods", async () => {
    const req = {
      method: "POST",
      headers: { host: "priosispharma.priosis.online" },
    } as unknown as VercelRequest;

    const mock = createMockRes();
    await handler(req, mock.res);

    expect(mock.getStatus()).toBe(405);
    expect(mock.getHeader("allow")).toBe("GET, HEAD");
  });
});



