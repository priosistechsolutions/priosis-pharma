import { ShieldAlert } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

export function ComplianceDisclaimerBanner({
  showTemplateNote = false,
}: {
  showTemplateNote?: boolean;
}) {
  return (
    <Card className="border-amber-200 bg-amber-50/40">
      <CardContent className="flex items-start gap-3 p-4 text-xs text-amber-950">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
        <div className="space-y-1">
          <p className="font-semibold">
            Platform Review Status vs. Official Government FSDA Licensing
          </p>
          <p>
            PRIOSIS PHARMA review statuses (<code>platform_verified</code>,{" "}
            <code>published</code>) indicate internal document and profile checks only. Official
            drug licensing and statutory FSDA approval remain solely with the respective state
            licensing authority.
          </p>
          {showTemplateNote ? (
            <p className="text-amber-900">
              Compliance requirement definitions are configurable templates—verify exact state-level
              obligations against official FDA/FSDA notifications.
            </p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
