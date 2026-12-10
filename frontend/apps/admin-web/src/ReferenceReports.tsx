import { matchesClaimStatus, matchesPaymentStatus } from "./queue-filters";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, marketNames, type Campaign, type Claim, type Payment, type Report, type ReportRow } from "@gigabyte-cashback/api-client";
import { date, downloadCsv, money } from "@gigabyte-cashback/ui";
import { useLocale } from "./i18n";

const dimensions: [string, string][] = [["reviewStatus", "Registrations Status Overview Report"], ["product", "Registrations by Product Overview"], ["purchaseCountry", "Registrations by Country Overview"], ["retailer", "Registrations by Store Overview"], ["paymentStatus", "Status of Deliverables"], ["month", "Registrations per period"], ["week", "Registrations per week"], ["riskHold", "Risk Holds Overview"], ["market", "Campaign Market Overview"], ["residenceCountry", "Residence Country Overview"], ["bankCountry", "Bank Country Overview"], ["language", "Language Overview"], ["category", "Category Overview"]];
const errorText = (caught: unknown) => caught instanceof Error ? caught.message : String(caught);
function valueName(row: ReportRow, campaign: Campaign) {
  if (row.dimension === "product") return campaign.data.products.find(value => value.id === row.value)?.model ?? row.value;
  if (row.dimension === "retailer") return campaign.data.retailers.find(value => value.id === row.value)?.name ?? row.value;
  if (row.dimension.endsWith("Country") || row.dimension === "market") return marketNames[row.value] ?? row.value;
  return row.value === "None" ? "Not authorized" : row.value;
}
function ChartCard({ title, children, onReport }: { title: string; children: ReactNode; onReport?: () => void }) {
  const { t } = useLocale();
  return <section className="ra-report-card ra-chart-card"><header><h2>{t(title)}</h2>{onReport && <button className="ra-view-report" aria-label={t("View report for {title}", { title: t(title) })} onClick={onReport}>{t("View report")}</button>}</header>{children}</section>;
}
type CountRow = { label: string; count: number };
function CountList({ values, bars = false }: { values: CountRow[]; bars?: boolean }) {
  const { t } = useLocale();
  const maximum = Math.max(...values.map(value => value.count), 1);
  return values.length ? <ul className="ra-count-list">{values.map(value =>
    <li key={value.label}><span>{t(value.label)}</span>{bars && <div className="ra-count-track" aria-hidden="true"><i style={{ width: (100 * value.count / maximum) + "%" }} /></div>}<b>{value.count}</b></li>
  )}</ul> : <p className="ra-empty">{t("No matching data.")}</p>;
}
export function ReferenceDashboard({ campaign, claims, payments, refreshVersion, onSummary, onClaims, onPayments }: { campaign: Campaign; claims: Claim[]; payments: Payment[]; refreshVersion: number; onSummary: (dimension: string) => void; onClaims: (filter?: string) => void; onPayments: (filter?: string) => void }) {
  const { t } = useLocale();
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let live = true; setLoading(true); setReport(undefined); setError("");
    void api.reports({ campaignId: campaign.id }).then(value => { if (live) setReport(value); }).catch(caught => { if (live) setError(errorText(caught)); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [campaign.id, refreshVersion, retry]);
  const submitted = claims.filter(value => value.submittedAt !== null && value.reviewStatus !== "Draft");
  const paymentStates = [...new Set(payments.map(value => value.status))].map(label => ({ label, count: payments.filter(value => value.status === label).length }));
  const rowsFor = (dimension: string) => report?.rows.filter(value => value.dimension === dimension).sort((left, right) => right.claims - left.claims).slice(0, 10).map(value => ({ label: `${valueName(value, campaign)} · ${value.currency}`, count: value.claims })) ?? [];
  const reviewStates = [...new Set(submitted.map(c => c.reviewStatus))].map(label => ({ label, count: submitted.filter(c => c.reviewStatus === label).length }));
  const participants = new Set(submitted.map(value => value.data.email.trim().toLowerCase())).size;
  const reportUnavailable = loading || Boolean(error);
  const reportState = <p className="ra-empty">{t(loading ? "Loading report data…" : "Report data unavailable")}</p>;
  return <>
    <div className="ra-work-queues" aria-label={t("Case queue")}>
      {["Awaiting review", "MoreInfoRequired", "Payment exceptions"].map(filter =>
        <button key={filter} onClick={() => filter === "Payment exceptions" ? onPayments(filter) : onClaims(filter)}>
          <span>{t(filter === "MoreInfoRequired" ? "More information" : filter)}</span>
          <strong>{filter === "Payment exceptions" ? payments.filter(p => matchesPaymentStatus(p, filter)).length : claims.filter(c => matchesClaimStatus(c, filter)).length}</strong>
        </button>)}
    </div>
    {error && <div className="message error" role="alert"><p>{error}</p><button className="ra-primary" onClick={() => setRetry(value => value + 1)}>{t("Retry reports")}</button></div>}
    {loading && <p role="status">{t("Loading report data…")}</p>}
    <div className="ra-dashboard" aria-busy={loading}>
      <ChartCard title="Registrations by Status" onReport={() => onClaims()}><p>{t("Submitted claims")} · {submitted.length}</p><CountList values={reviewStates} bars /></ChartCard>
      <ChartCard title="Top 10 Stores" onReport={() => onSummary("retailer")}>{reportUnavailable ? reportState : <CountList values={rowsFor("retailer")} />}</ChartCard>
      <ChartCard title="Transactions by Status" onReport={() => onPayments()}><CountList values={paymentStates} /></ChartCard>
      <ChartCard title="Top 10 Products" onReport={() => onSummary("product")}>{reportUnavailable ? reportState : <CountList values={rowsFor("product")} />}</ChartCard>
      <ChartCard title="Top 10 Countries" onReport={() => onSummary("purchaseCountry")}>{reportUnavailable ? reportState : <CountList values={rowsFor("purchaseCountry")} />}</ChartCard>
      <ChartCard title="Participants" onReport={() => onClaims()}><CountList values={[{ label: "Distinct email addresses", count: participants }, { label: "Risk holds", count: submitted.filter(c => c.onHold).length }]} /></ChartCard>
    </div>
    <p className="ra-scope-note">{t("Fraud savings and customer enquiry breakdowns are unavailable.")}</p>
  </>;
}

export function ReferenceSummary({ campaign, refreshVersion, initialDimension = "purchaseCountry" }: { campaign: Campaign; refreshVersion: number; initialDimension?: string }) {
  const { t } = useLocale();
  const [dimension, setDimension] = useState(initialDimension);
  const [report, setReport] = useState<Report>();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState({ market: "", from: "", to: "" });
  const [applied, setApplied] = useState({ market: "", from: "", to: "" });
  const [busy, setBusy] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [retry, setRetry] = useState(0);
  const [validationError, setValidationError] = useState("");
  const [error, setError] = useState("");
  const untilInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let live = true; setBusy(true); setError(""); setReport(undefined);
    void api.reports({ campaignId: campaign.id, market: applied.market, from: applied.from ? applied.from + "T00:00:00Z" : "", to: applied.to ? applied.to + "T00:00:00Z" : "" }).then(value => { if (live) setReport(value); }).catch(caught => { if (live) setError(errorText(caught)); }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [campaign.id, applied.market, applied.from, applied.to, refreshVersion, retry]);
  const rows = report?.rows.filter(value => value.dimension === dimension).sort((left, right) => right.claims - left.claims) ?? [];
  const totals = new Map<string, number>();
  for (const row of rows) totals.set(row.currency, (totals.get(row.currency) ?? 0) + row.claims);
  const exportCsv = async () => {
    setExporting(true); setError("");
    try { const content = await api.exportReport({ campaignId: campaign.id, dimension, market: applied.market, from: applied.from ? applied.from + "T00:00:00Z" : "", to: applied.to ? applied.to + "T00:00:00Z" : "" }); downloadCsv(`promotion-${dimension}.csv`, content); }
    catch (caught) { setError(errorText(caught)); }
    finally { setExporting(false); }
  };
  return <section className="ra-report-card ra-summary">
    <header><h2>{dimensions.find(([key]) => key === dimension)?.[1]}</h2><button className="ra-download" disabled={busy || exporting || !report || !rows.length} onClick={() => void exportCsv()}>DOWNLOAD REPORT ↓{exporting ? " · Exporting…" : ""}</button></header>
    <div className="ra-summary-selector"><label>Summary report <select value={dimension} disabled={exporting} onChange={event => setDimension(event.target.value)}>{dimensions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div>
    <div className="ra-filter-strip"><span>Filters: <b>{Object.values(applied).filter(Boolean).length} Filters Applied</b></span><button aria-controls={filtersOpen ? "ra-report-filters" : undefined} aria-expanded={filtersOpen} onClick={() => setFiltersOpen(value => !value)}>Search Filters</button></div>
    {filtersOpen ? <form id="ra-report-filters" className="ra-report-filters" onSubmit={event => { event.preventDefault(); if (filters.from && filters.to && filters.to <= filters.from) { setValidationError("Until must be after the start date."); untilInput.current?.focus(); return; } setValidationError(""); setApplied({ ...filters }); }}><label>Campaign market<select value={filters.market} onChange={event => setFilters(value => ({ ...value, market: event.target.value }))}><option value="">All markets</option>{campaign.data.markets.map(value => <option key={value} value={value}>{marketNames[value] ?? value}</option>)}</select></label><label>Submitted from (inclusive, UTC)<input type="date" value={filters.from} onChange={event => { setValidationError(""); setFilters(value => ({ ...value, from: event.target.value })); }} /></label><label>Submitted until (exclusive, UTC)<input ref={untilInput} type="date" aria-label="Submitted until (exclusive, UTC)" aria-invalid={Boolean(validationError)} aria-describedby={validationError ? "ra-date-error" : undefined} value={filters.to} onChange={event => { setValidationError(""); setFilters(value => ({ ...value, to: event.target.value })); }} />{validationError ? <span id="ra-date-error" className="ra-field-error" role="alert">{validationError}</span> : null}</label><button className="ra-primary" disabled={busy || exporting}>Apply filters</button><button type="button" className="ra-reset" disabled={busy || exporting} onClick={() => { const cleared = { market: "", from: "", to: "" }; setFilters(cleared); setApplied(cleared); setValidationError(""); }}>Clear filters</button></form> : null}
    {error ? <div className="message error" role="alert"><p>{error}</p><button className="ra-primary" disabled={busy || exporting} onClick={() => setRetry(value => value + 1)}>Retry report</button></div> : null}{busy || exporting ? <p role="status">{busy ? "Loading report…" : "Exporting report…"}</p> : null}
    <p className="ra-scroll-hint">Scroll horizontally for all report columns. Keyboard: focus the table, then use the arrow keys.</p>
    <div className="table-wrap ra-summary-table" tabIndex={0} role="region" aria-label="Summary report table" aria-busy={busy}><table><caption className="ra-sr">{dimensions.find(([key]) => key === dimension)?.[1]}</caption><thead><tr>{["N", "Value", "Currency", "Count", "Percentage", "Items", "Claimed amount", "Approved", "Rejected", "Paid", "On hold", "SLA overdue"].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{rows.map((row, index) => <tr key={`${row.value}:${row.currency}`}><td>{index + 1}.</td><td>{t(valueName(row, campaign))}</td><td>{row.currency}</td><td>{row.claims}</td><td>{((row.claims / Math.max(totals.get(row.currency) ?? 0, 1)) * 100).toFixed(2)}%</td><td>{row.items}</td><td>{money(row.amountMinor, row.currency)}</td><td>{row.approved}</td><td>{row.rejected}</td><td>{row.paid}</td><td>{row.onHold}</td><td>{row.slaOverdue}</td></tr>)}</tbody></table></div>
    {!busy && !error && !rows.length ? <p className="ra-empty" role="status">No submitted cases match the filters. Try another report or clear the filters.</p> : null}
    <div className="ra-summary-footer"><span role="status">{busy ? "Loading results…" : error && !report ? "Report unavailable" : rows.length ? `1–${rows.length} of ${rows.length}` : "0 results"}</span><span>Generated {date(report?.generatedAt)} · {report?.timeZone ?? "UTC"}</span></div>
    <p className="ra-scope-note">Count = distinct submitted claims per group. Percentage = share of grouped counts within the same currency. Product and retailer groups may overlap; do not sum them into a total number of registrations. Export uses the latest matching data and records an audit event.</p>
  </section>;
}
export function StatusKey() {
  const statuses = [["Draft", "Claim saved, not submitted."], ["Submitted", "Submitted and awaiting review."], ["UnderReview", "Review in progress."], ["MoreInfoRequired", "Customer must provide additional information."], ["Approved", "Review accepted; payment is managed separately."], ["Rejected", "Review rejected."], ["Cancelled", "Claim cancelled."], ["On hold", "Risk or operational hold; separate from review status."], ["Succeeded", "Payment confirmed successful."], ["Failed / Unknown", "Payment exception requiring reconciliation."]];
  return <section className="ra-report-card"><h2>Status Key</h2><p>Review status, risk hold and payment status are tracked separately.</p><table><caption className="ra-sr">Claim and payment status definitions</caption><thead><tr><th scope="col">Status</th><th scope="col">Meaning</th></tr></thead><tbody>{statuses.map(([status, meaning]) => <tr key={status}><th scope="row">{status}</th><td>{meaning}</td></tr>)}</tbody></table></section>;
}
