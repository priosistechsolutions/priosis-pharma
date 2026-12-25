import { handleCorsPreflight, jsonResponse } from "../_shared/cors.ts";

Deno.serve((req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  return jsonResponse({
    ok: true,
    service: "priosis-pharma-edge",
    timestamp: new Date().toISOString(),
  });
});
