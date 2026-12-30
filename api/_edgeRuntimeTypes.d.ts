// Compatibility declarations for Node-based Edge unit tests.
// Actual Edge runtime validation must be performed with Deno.

declare module "https://esm.sh/@supabase/supabase-js@2.49.1" {
  export const createClient:
    typeof import("@supabase/supabase-js").createClient;
}

declare namespace Deno {
  namespace env {
    function get(key: string): string | undefined;
  }
}