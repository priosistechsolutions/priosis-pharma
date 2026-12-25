import { useCallback, useEffect, useState } from "react";
import { Activity } from "lucide-react";
import { fetchRecentAuditLogs } from "@/services/auditService";
import type { AuditLog } from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
import { PageHeader } from "@/components/common/StatCard";
import { DashboardLoadingSkeleton, EmptyState, ErrorState } from "@/components/common/States";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function AuditLogsPage() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const rows = await fetchRecentAuditLogs(100);
      setLogs(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audit logs.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform Audit Logs"
        description="Append-only security and administrative history recorded across all tenants."
        actions={
          <Button variant="outline" size="sm" onClick={() => void loadLogs()}>
            Refresh
          </Button>
        }
      />

      {error ? <ErrorState message={error} onRetry={() => void loadLogs()} /> : null}

      {isLoading ? (
        <DashboardLoadingSkeleton />
      ) : logs.length === 0 ? (
        <EmptyState
          icon={Activity}
          title="No audit events recorded yet"
          description="Authentication, pharmacy management, and member assignment actions will appear here."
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
                  <TableHead>Pharmacy ID</TableHead>
                  <TableHead>Timestamp</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="font-mono text-xs font-medium text-navy-900">
                      {log.action}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {log.resource_type}
                      {log.resource_id ? ` • ${log.resource_id.slice(0, 8)}` : ""}
                    </TableCell>
                    <TableCell>
                      {log.actor_role ? <StatusBadge status={log.actor_role} /> : "system"}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {log.pharmacy_id ? log.pharmacy_id.slice(0, 8) : "platform"}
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
