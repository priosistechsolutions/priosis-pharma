interface DomainLifecycleRecord {
  hostname: string;
  domain_kind?: unknown;
}

export function isPlatformManagedHostname(
  hostname: string
): boolean {
  const normalized = hostname.trim().toLowerCase();

  return (
    normalized === "priosis.online" ||
    normalized.endsWith(".priosis.online")
  );
}

export function canRemoveCustomDomain(
  domain: DomainLifecycleRecord
): boolean {
  return (
    domain.domain_kind === "custom" &&
    !isPlatformManagedHostname(domain.hostname)
  );
}

export function getDomainOwnershipLabel(
  domain: DomainLifecycleRecord
): string {
  if (
    domain.domain_kind === "platform_subdomain" ||
    isPlatformManagedHostname(domain.hostname)
  ) {
    return "Platform managed";
  }

  if (domain.domain_kind === "custom") {
    return "Custom domain";
  }

  return "Ownership unconfirmed";
}