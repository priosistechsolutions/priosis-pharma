import { Clock } from "lucide-react";
import { PageHeader } from "@/components/common/StatCard";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export function ModulePendingNotice({
  title,
  phase,
  description,
}: {
  title: string;
  phase: string;
  description: string;
}) {
  return (
    <div className="space-y-6">
      <PageHeader
        title={title}
        description={description}
        actions={<Badge variant="teal">Scheduled for {phase}</Badge>}
      />
      <Card className="border-dashed">
        <CardContent className="flex flex-col items-center justify-center px-6 py-14 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-teal-50 text-teal-600">
            <Clock className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-navy-900">
            {title} — Schema &amp; Guard Ready
          </h2>
          <p className="mt-2 max-w-lg text-sm text-muted-foreground">
            The database tables, Row Level Security policies, and role-based route guards for this
            module are implemented in Phase 1. The interactive UI and API handlers will be delivered in{" "}
            <strong>{phase}</strong>.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
