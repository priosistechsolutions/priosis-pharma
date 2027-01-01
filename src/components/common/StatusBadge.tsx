import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { AlertCircle } from "lucide-react";
import { missingPublicEnvVars } from "@/lib/env";

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const normalized = status.toLowerCase();
  const display = label ?? status.replace(/_/g, " ");
  if (
    [
      "active",
      "verified",
      "published",
      "platform_verified",
      "connected",
      "passed",
      "submitted",
      "activated",
      "payment_verified",
    ].includes(normalized)
  ) {
    return <Badge variant="success">{display}</Badge>;
  }
  if (
    [
      "pending",
      "pending_dns",
      "verifying",
      "pending_review",
      "provisioning",
      "trialing",
      "discovered",
      "initiated",
      "under_review",
    ].includes(normalized)
  ) {
    return <Badge variant="warning">{display}</Badge>;
  }
  if (["failed", "rejected", "suspended", "error", "expired", "canceled", "revoked"].includes(normalized)) {
    return <Badge variant="destructive">{display}</Badge>;
  }
  return <Badge variant="secondary">{display}</Badge>;
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Confirm",
  destructive = false,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={onConfirm}
            className={destructive ? "bg-destructive text-white hover:bg-destructive/90" : undefined}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ConfigBanner() {
  if (missingPublicEnvVars.length === 0) return null;

  return (
    <div className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
      <div className="mx-auto flex max-w-7xl items-center gap-2">
        <AlertCircle className="h-4 w-4 shrink-0 text-amber-700" />
        <span>
          <strong>Supabase environment not yet linked:</strong> Missing{" "}
          <code className="rounded bg-amber-100 px-1 py-0.5 font-mono">
            {missingPublicEnvVars.join(", ")}
          </code>
          . Configure <code className="rounded bg-amber-100 px-1 py-0.5 font-mono">.env.local</code>{" "}
          to enable live authentication and database queries.
        </span>
      </div>
    </div>
  );
}
