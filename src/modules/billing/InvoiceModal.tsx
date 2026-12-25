import { Download, FileText } from "lucide-react";
import type { BillingInvoice } from "@/types/database";
import { formatDateTime } from "@/utils/formatting";
import { StatusBadge } from "@/components/common/StatusBadge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function downloadInvoiceHtmlDocument(invoice: BillingInvoice) {
  const buyer = (invoice.billing_snapshot ?? {}) as Record<string, string | undefined>;
  const seller = (invoice.tax_snapshot ?? {}) as Record<string, string | boolean | undefined>;
  const rowsHtml = (invoice.line_items ?? [])
    .map(
      (item) => `<tr>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;">${escapeHtml(item.description)}</td>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;">${item.quantity}</td>
        <td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;">${escapeHtml(invoice.currency)} ${Number(item.amount).toFixed(2)}</td>
      </tr>`
    )
    .join("");

  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Invoice ${escapeHtml(invoice.invoice_number)}</title></head>
<body style="font-family:Inter,Arial,sans-serif;color:#0f172a;max-width:760px;margin:32px auto;padding:24px;">
  <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0B1F3A;padding-bottom:16px;">
    <div>
      <h1 style="margin:0;color:#0B1F3A;">${escapeHtml(String(seller.seller_legal_name || "PRIOSIS PHARMA"))}</h1>
      ${seller.seller_address ? `<p style="margin:4px 0;font-size:12px;">${escapeHtml(String(seller.seller_address))}</p>` : ""}
      ${seller.tax_registration_number ? `<p style="margin:4px 0;font-size:12px;">Tax Reg: ${escapeHtml(String(seller.tax_registration_number))}</p>` : ""}
    </div>
    <div style="text-align:right;">
      <h2 style="margin:0;color:#0D9488;">INVOICE ${escapeHtml(invoice.invoice_number)}</h2>
      <p style="margin:4px 0;font-size:12px;">Status: ${escapeHtml(invoice.payment_status.toUpperCase())}</p>
      <p style="margin:4px 0;font-size:12px;">Date: ${escapeHtml(invoice.invoice_date.slice(0, 10))}</p>
    </div>
  </div>
  <div style="margin:20px 0;font-size:13px;">
    <strong>Billed To:</strong><br/>
    ${escapeHtml(buyer.pharmacy_name || "Pharmacy")}<br/>
    ${buyer.organization_name ? `${escapeHtml(buyer.organization_name)}<br/>` : ""}
    ${escapeHtml([buyer.address_line1, buyer.city, buyer.state, buyer.postal_code].filter(Boolean).join(", "))}
  </div>
  <table style="width:100%;border-collapse:collapse;font-size:13px;">
    <thead>
      <tr style="background:#f8fafc;">
        <th style="padding:8px;text-align:left;border-bottom:1px solid #cbd5e1;">Description</th>
        <th style="padding:8px;text-align:right;border-bottom:1px solid #cbd5e1;">Qty</th>
        <th style="padding:8px;text-align:right;border-bottom:1px solid #cbd5e1;">Amount</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <div style="margin-top:16px;text-align:right;font-size:13px;">
    <p>Subtotal: ${escapeHtml(invoice.currency)} ${Number(invoice.subtotal_amount).toFixed(2)}</p>
    ${Number(invoice.discount_amount) > 0 ? `<p>Discount: -${escapeHtml(invoice.currency)} ${Number(invoice.discount_amount).toFixed(2)}</p>` : ""}
    ${Number(invoice.tax_amount) > 0 ? `<p>${escapeHtml(invoice.tax_label || "Tax")} (${invoice.tax_rate_percent}%): ${escapeHtml(invoice.currency)} ${Number(invoice.tax_amount).toFixed(2)}</p>` : ""}
    <p style="font-size:16px;font-weight:700;color:#0B1F3A;">Total Paid / Payable: ${escapeHtml(invoice.currency)} ${Number(invoice.total_amount).toFixed(2)}</p>
    ${invoice.provider_transaction_ref ? `<p style="font-size:11px;color:#64748b;">Provider Ref: ${escapeHtml(invoice.provider_transaction_ref)}</p>` : ""}
  </div>
</body></html>`;

  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${invoice.invoice_number}.html`;
  link.click();
  URL.revokeObjectURL(url);
}

export function InvoiceModal({
  invoice,
  open,
  onOpenChange,
}: {
  invoice: BillingInvoice | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  if (!invoice) return null;

  const buyer = (invoice.billing_snapshot ?? {}) as Record<string, string | undefined>;
  const seller = (invoice.tax_snapshot ?? {}) as Record<string, string | boolean | undefined>;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-teal-600" />
              <DialogTitle>Invoice {invoice.invoice_number}</DialogTitle>
            </div>
            <StatusBadge status={invoice.payment_status === "paid" ? "verified" : invoice.payment_status} />
          </div>
          <DialogDescription>
            Issued {formatDateTime(invoice.invoice_date)} · Billing cycle: {invoice.billing_cycle} (
            {invoice.period_start.slice(0, 10)} to {invoice.period_end.slice(0, 10)})
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2 text-xs">
          <div className="grid gap-4 rounded-lg border border-slate-200 bg-slate-50/70 p-3 sm:grid-cols-2">
            <div>
              <p className="font-semibold uppercase text-slate-500">Issued By</p>
              <p className="mt-1 font-semibold text-navy-900">
                {String(seller.seller_legal_name || "PRIOSIS PHARMA")}
              </p>
              {seller.seller_address && <p className="text-slate-600">{String(seller.seller_address)}</p>}
              {seller.tax_registration_number && (
                <p className="text-slate-600">
                  Tax Reg: {String(seller.tax_registration_number)}
                </p>
              )}
            </div>
            <div>
              <p className="font-semibold uppercase text-slate-500">Billed To</p>
              <p className="mt-1 font-semibold text-navy-900">
                {buyer.pharmacy_name || "Pharmacy"}
              </p>
              {buyer.organization_name && (
                <p className="text-slate-600">{buyer.organization_name}</p>
              )}
              <p className="text-slate-600">
                {[buyer.address_line1, buyer.city, buyer.state, buyer.postal_code]
                  .filter(Boolean)
                  .join(", ") || buyer.email}
              </p>
            </div>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item Description</TableHead>
                <TableHead className="text-right">Qty</TableHead>
                <TableHead className="text-right">Amount ({invoice.currency})</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(invoice.line_items ?? []).map((item, i) => (
                <TableRow key={i}>
                  <TableCell>{item.description}</TableCell>
                  <TableCell className="text-right">{item.quantity}</TableCell>
                  <TableCell className="text-right">{Number(item.amount).toFixed(2)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <div className="space-y-1 rounded-lg border border-slate-200 p-3 text-right">
            <p className="text-slate-600">
              Subtotal: {invoice.currency} {Number(invoice.subtotal_amount).toFixed(2)}
            </p>
            {Number(invoice.discount_amount) > 0 && (
              <p className="text-teal-700">
                Discount: -{invoice.currency} {Number(invoice.discount_amount).toFixed(2)}
              </p>
            )}
            <p className="text-slate-600">
              {invoice.tax_label || "Configured Tax"} ({invoice.tax_rate_percent}%):{" "}
              {invoice.currency} {Number(invoice.tax_amount).toFixed(2)}
            </p>
            <p className="text-base font-bold text-navy-900">
              Total ({invoice.payment_status.toUpperCase()}): {invoice.currency}{" "}
              {Number(invoice.total_amount).toFixed(2)}
            </p>
            {invoice.provider_transaction_ref && (
              <p className="font-mono text-[11px] text-slate-500">
                Transaction Ref: {invoice.provider_transaction_ref}
              </p>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button type="button" onClick={() => downloadInvoiceHtmlDocument(invoice)}>
            <Download className="mr-2 h-4 w-4" />
            Download Invoice (.html)
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
