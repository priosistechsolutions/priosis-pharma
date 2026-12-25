import { useCallback, useEffect, useState } from "react";
import { History } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { fetchRecentAuditLogs } from "@/services/auditService";
import type { AuditLog } from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function OwnerUpdateHistoryPage() {
  const { activePharmacyId, memberships } = useAuth();
  const targetPharmacyId = activePharmacyId ?? memberships[0]?.pharmacy_id ?? null;

  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    if (!targetPharmacyId) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const rows = await fetchRecentAuditLogs(50, targetPharmacyId);
      setLogs(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load update history.");
    } finally {
      setIsLoading(false);
    }
  }, [targetPharmacyId]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  if (isLoading) return <DashboardLoadingSkeleton />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pharmacy Update & Compliance History"
        description="Immutable chronological record of profile, website, compliance, and document events."
      />

      {error ? <ErrorState message={error} onRetry={() => void loadHistory()} /> : null}

      {logs.length === 0 ? (
        <EmptyState
          icon={History}
          title="No updates recorded yet"
          description="Events will appear here as your team edits records and uploads compliance files."
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Action</TableHead>
                  <TableHead>Resource</TableHead>
                  <TableHead>Actor Role</TableHead>
                  <TableHead>Timestamp</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="font-mono text-xs">{log.action}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {log.resource_type}
                    </TableCell>
                    <TableCell>
                      {log.actor_role ? <StatusBadge status={log.actor_role} /> : "system"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(log.created_at)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
