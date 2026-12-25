import { AlertTriangle, Lock, RefreshCw, ShieldCheck } from "lucide-react";
import type { Domain } from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function SslStatusCard({
  domain,
  isVerifying,
  onVerify,
  canVerify,
}: {
  domain: Domain;
  isVerifying?: boolean;
  onVerify?: () => void;
  canVerify?: boolean;
}) {
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Lock className="h-5 w-5 text-teal-600" />
            SSL Certificate &amp; HTTPS Status
          </CardTitle>
          <CardDescription>
            Live status reported strictly by server verification and Vercel certificate checks.
          </CardDescription>
        </div>
        {canVerify && onVerify ? (
          <Button
            type="button"
            variant="teal"
            size="sm"
            onClick={onVerify}
            disabled={isVerifying}
          >
            <RefreshCw className={`h-4 w-4 ${isVerifying ? "animate-spin" : ""}`} />
            {isVerifying ? "Checking..." : "Verify DNS & SSL"}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-4">
          <div>
            <p className="text-xs text-muted-foreground">Domain Status</p>
            <div className="mt-1">
              <StatusBadge status={domain.status} />
            </div>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Certificate Status</p>
            <div className="mt-1">
              <StatusBadge status={domain.ssl_status} />
            </div>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">HTTPS Availability</p>
            <div className="mt-1">
              {domain.https_available ? (
                <Badge variant="success" className="gap-1">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  HTTPS Active
                </Badge>
              ) : (
                <Badge variant="secondary">Not Available</Badge>
              )}
            </div>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Last Checked</p>
            <p className="mt-1 text-xs font-medium text-navy-900">
              {formatDateTime(domain.last_checked_at)}
            </p>
          </div>
        </div>

        {domain.last_error ? (
          <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">Verification / Integration Notice</p>
              <p className="mt-0.5">{domain.last_error}</p>
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
