import { Check, Copy, Globe } from "lucide-react";
import { useState } from "react";
import type { Domain } from "@/types/database";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function DnsInstructionsPanel({ domain }: { domain: Domain }) {
  const [copiedValue, setCopiedValue] = useState<string | null>(null);

  const handleCopy = async (value: string) => {
    try {
      await navigator.clipboard?.writeText(value);
      setCopiedValue(value);
      setTimeout(() => setCopiedValue(null), 1500);
    } catch {
      // Ignore clipboard failures in restricted browsers
    }
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Globe className="h-5 w-5 text-teal-600" />
              DNS Configuration Instructions
            </CardTitle>
            <CardDescription>
              Configure these exact records at your DNS registrar for{" "}
              <code className="font-mono font-semibold text-navy-900">{domain.hostname}</code>.
            </CardDescription>
          </div>
          <Badge variant="outline">
            {domain.is_apex ? "Apex Domain" : "Subdomain / WWW"}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {domain.dns_records.length === 0 ? (
          <p className="text-sm text-muted-foreground">No DNS instructions generated yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Type</TableHead>
                <TableHead>Name / Host</TableHead>
                <TableHead>Value / Target</TableHead>
                <TableHead>Purpose</TableHead>
                <TableHead className="text-right">Copy</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {domain.dns_records.map((rec, idx) => (
                <TableRow key={`${rec.type}-${rec.name}-${idx}`}>
                  <TableCell>
                    <Badge variant="teal">{rec.type}</Badge>
                  </TableCell>
                  <TableCell className="font-mono text-xs">{rec.name}</TableCell>
                  <TableCell className="max-w-xs break-all font-mono text-xs">{rec.value}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {rec.purpose || "Domain routing / verification"}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => void handleCopy(rec.value)}
                      aria-label={`Copy ${rec.type} value`}
                    >
                      {copiedValue === rec.value ? (
                        <Check className="h-4 w-4 text-emerald-600" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
