import { ArrowLeft, Printer } from "lucide-react";
import { Link, useParams } from "react-router-dom";

import { useInvoice } from "@/api/hooks";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/utils";
import { BrandLogo } from "@/ui/brand";
import { Button } from "@/ui/button";

import { InvoiceStatus } from "./parts";
import { periodLabel } from "./deal";

/** One invoice, laid out to print or save as PDF (the browser's print dialog). */
export default function InvoicePage() {
  const { id } = useParams();
  const { data, isLoading, error } = useInvoice(id);
  if (isLoading) return null;
  if (error) return <p className="p-8 text-sm text-destructive">{error.message}</p>;
  const { invoice: inv, client, payments, from } = data;
  const co = from.company ?? {};
  const sh = inv.shares;
  const segs = sh?.segments ?? [];
  return (
    <div className="min-h-screen bg-background px-4 py-6 print:bg-white print:p-0">
      <div className="mx-auto mb-4 flex max-w-3xl items-center justify-between print:hidden">
        <Button variant="ghost" asChild>
          <Link to={client ? `/clients/${client._id}` : "/billing"}>
            <ArrowLeft /> Back
          </Link>
        </Button>
        <Button onClick={() => window.print()}>
          <Printer /> Print / save as PDF
        </Button>
      </div>
      <article className="mx-auto max-w-3xl space-y-8 rounded-2xl border bg-card p-10 text-sm text-card-foreground shadow-sm print:max-w-none print:rounded-none print:border-0 print:bg-white print:text-black print:shadow-none">
        <header className="flex flex-wrap items-start justify-between gap-6">
          <div className="space-y-1">
            <BrandLogo className="mb-3 h-11 print:hidden" />
            <BrandLogo light className="mb-3 hidden h-11 print:block" />
            <p className="text-xl font-semibold">{co.name || "Invoice"}</p>
            {co.address && <p className="whitespace-pre-line text-muted-foreground print:text-black">{co.address}</p>}
            <p className="text-muted-foreground print:text-black">{[co.email, co.phone].filter(Boolean).join(" · ")}</p>
            {co.tax_id && <p className="text-muted-foreground print:text-black">Tax id {co.tax_id}</p>}
          </div>
          <div className="space-y-1 text-right">
            <p className="font-mono text-lg font-semibold">{inv.number}</p>
            <div className="print:hidden">
              <InvoiceStatus invoice={inv} />
            </div>
            <p>{inv.issued_at ? `Issued ${formatDate(inv.issued_at)}` : `Made ${formatDate(inv.createdAt)}`}</p>
            {inv.due_at && <p>Due {formatDate(inv.due_at)}</p>}
          </div>
        </header>

        <section className="grid gap-6 sm:grid-cols-2">
          <div className="space-y-1">
            <p className="text-xs uppercase tracking-wider text-muted-foreground print:text-black">Billed to</p>
            <p className="font-semibold">{client?.name}</p>
            <p>{[client?.contact?.name, client?.contact?.phone, client?.contact?.email].filter(Boolean).join(" · ")}</p>
            {client?.sites?.length ? <p>{client.sites.map((s) => s.domain).join(" · ")}</p> : client?.domains?.player && <p>{client.domains.player.replace(/^https?:\/\//, "").replace(/\/$/, "")}</p>}
          </div>
          <div className="space-y-1 sm:text-right">
            <p className="text-xs uppercase tracking-wider text-muted-foreground print:text-black">For</p>
            <p className="font-semibold">{inv.period?.from ? periodLabel(inv.period.from, inv.period.to) : inv.month ?? "One-off"}</p>
            <p>{client?.product === "matka" ? "Matka panel" : "Games panel"} · {client?.code}</p>
          </div>
        </section>

        {segs.length > 0 && (
          <section className="space-y-2">
            <p className="text-xs uppercase tracking-wider text-muted-foreground print:text-black">Their figures and the split</p>
            <table className="w-full text-right tabular-nums">
              <thead className="text-xs text-muted-foreground print:text-black">
                <tr className="border-b">
                  <th className="py-1.5 text-left font-medium">Days</th>
                  <th className="font-medium">Turnover</th>
                  <th className="font-medium">GGR</th>
                  <th className="font-medium">NGR</th>
                  <th className="font-medium">Split (ours / theirs)</th>
                  <th className="font-medium">Ours</th>
                  <th className="font-medium">Theirs</th>
                </tr>
              </thead>
              <tbody>
                {segs.map((p) => (
                  <tr key={p.from} className="border-b">
                    <td className="py-1.5 text-left">{periodLabel(p.from, p.to)}</td>
                    <td>{p.turnover == null ? "—" : formatINR(p.turnover)}</td>
                    <td>{p.ggr == null ? "—" : formatINR(p.ggr)}</td>
                    <td>{p.ngr == null ? "—" : formatINR(p.ngr)}</td>
                    <td>
                      {p.our_share} / {p.their_share} of {p.basis.toUpperCase()}
                    </td>
                    <td className="font-medium">{formatINR(p.ours)}</td>
                    <td>{formatINR(p.theirs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <section className="space-y-2">
          <table className="w-full tabular-nums">
            <thead className="text-xs text-muted-foreground print:text-black">
              <tr className="border-b">
                <th className="py-1.5 text-left font-medium">Description</th>
                <th className="text-right font-medium">Amount ({inv.currency})</th>
              </tr>
            </thead>
            <tbody>
              {inv.lines.map((l, i) => (
                <tr key={i} className="border-b">
                  <td className="py-2 pr-4">{l.label}</td>
                  <td className="text-right">{formatINR(l.amount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className="py-2 text-right font-semibold">Total</td>
                <td className="text-right text-lg font-semibold">{formatINR(inv.total)}</td>
              </tr>
              {inv.paid_amount > 0 && (
                <>
                  <tr>
                    <td className="py-1 text-right">Paid</td>
                    <td className="text-right">{formatINR(inv.paid_amount)}</td>
                  </tr>
                  <tr>
                    <td className="py-1 text-right font-semibold">Balance</td>
                    <td className="text-right font-semibold">{formatINR(inv.balance)}</td>
                  </tr>
                </>
              )}
            </tfoot>
          </table>
        </section>

        {payments.length > 0 && (
          <section className="space-y-1 text-xs">
            <p className="uppercase tracking-wider text-muted-foreground print:text-black">Payments</p>
            {payments.map((p) => (
              <p key={p._id}>
                {formatDate(p.received_at)} · {formatINR(p.amount)} · {p.method.toUpperCase()} {p.reference}
              </p>
            ))}
          </section>
        )}
        {from.payment_details && (
          <section className="space-y-1">
            <p className="text-xs uppercase tracking-wider text-muted-foreground print:text-black">How to pay</p>
            <p className="whitespace-pre-line">{from.payment_details}</p>
          </section>
        )}
        {(inv.note || from.invoice_note) && <p className="text-xs text-muted-foreground print:text-black">{[inv.note, from.invoice_note].filter(Boolean).join(" · ")}</p>}
      </article>
    </div>
  );
}
