import { describe, expect, it } from "vitest";
import {
  isPlatformManagedHostname,
  canRemoveCustomDomain,
  getDomainOwnershipLabel,
} from "./domainLifecycle";

describe("Domain lifecycle protection", () => {
  it.each([
    ["priosis.online", true],
    ["city-pharmacy.priosis.online", true],
    ["*.priosis.online", true],
    ["  CITY.PRIOSIS.ONLINE  ", true],
    ["citypharmacy.in", false],
    ["fakepriosis.online", false],
    ["priosis.online.example.com", false],
  ])("classifies hostname %s", (hostname, expected) => {
    expect(isPlatformManagedHostname(hostname)).toBe(expected);
  });

  it.each([
    {
      hostname: "city.priosis.online",
      kind: "platform_subdomain",
      removable: false,
      label: "Platform managed",
    },
    {
      hostname: "city.priosis.online",
      kind: "custom",
      removable: false,
      label: "Platform managed",
    },
    {
      hostname: "priosis.online",
      kind: "custom",
      removable: false,
      label: "Platform managed",
    },
    {
      hostname: "*.priosis.online",
      kind: "custom",
      removable: false,
      label: "Platform managed",
    },
    {
      hostname: "citypharmacy.in",
      kind: "custom",
      removable: true,
      label: "Custom domain",
    },
    {
      hostname: "citypharmacy.in",
      kind: undefined,
      removable: false,
      label: "Ownership unconfirmed",
    },
    {
      hostname: "citypharmacy.in",
      kind: null,
      removable: false,
      label: "Ownership unconfirmed",
    },
    {
      hostname: "citypharmacy.in",
      kind: "unknown",
      removable: false,
      label: "Ownership unconfirmed",
    },
    {
      hostname: "citypharmacy.in",
      kind: "platform_subdomain",
      removable: false,
      label: "Platform managed",
    },
  ])("protects $hostname with classification $kind", ({
    hostname,
    kind,
    removable,
    label,
  }) => {
    const domain = {
      hostname,
      domain_kind: kind,
    };

    expect(canRemoveCustomDomain(domain)).toBe(removable);
    expect(getDomainOwnershipLabel(domain)).toBe(label);
  });
});