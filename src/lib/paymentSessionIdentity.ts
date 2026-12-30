const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getPaymentSessionIdentity(
  accessToken: unknown,
  expectedAccountId: string
): string | null {
  if (
    typeof accessToken !== "string" ||
    accessToken.length > 32768 ||
    !UUID_PATTERN.test(expectedAccountId)
  ) {
    return null;
  }

  try {
    const parts = accessToken.split(".");

    if (
      parts.length !== 3 ||
      parts.some(
        (part) => !/^[A-Za-z0-9_-]+$/.test(part)
      )
    ) {
      return null;
    }

    const payload = parts[1]
      .replace(/-/g, "+")
      .replace(/_/g, "/");

    const padded = payload.padEnd(
      Math.ceil(payload.length / 4) * 4,
      "="
    );

    const bytes = Uint8Array.from(
      atob(padded),
      (character) => character.charCodeAt(0)
    );

    const claims: unknown = JSON.parse(
      new TextDecoder("utf-8", {
        fatal: true,
      }).decode(bytes)
    );

    if (
      typeof claims !== "object" ||
      claims === null ||
      Array.isArray(claims)
    ) {
      return null;
    }

    const { sub, session_id } =
      claims as Record<string, unknown>;

    if (
      typeof sub !== "string" ||
      sub !== expectedAccountId ||
      typeof session_id !== "string" ||
      !UUID_PATTERN.test(session_id)
    ) {
      return null;
    }

    return session_id.toLowerCase();
  } catch {
    return null;
  }
}
