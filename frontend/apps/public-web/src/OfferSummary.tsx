import type { Campaign, Product } from "@gigabyte-cashback/api-client";
import { useLocale } from "./i18n";

export function claimWindow(campaign: Campaign, now = Date.now()) {
  const { claimStart, claimEnd, acceptingClaims } = campaign.data;
  if (now > Date.parse(claimEnd)) return "closed";
  if (now < Date.parse(claimStart)) return "upcoming";
  return acceptingClaims && campaign.availableMinor > 0 ? "open" : "unavailable";
}

export function matchesProduct(product: Product, query: string) {
  return [product.model, product.series, product.id, product.category].join(" ").toLowerCase().includes(query);
}

function formatDate(iso: string, locale: string, zone: string) {
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: zone || "UTC" }).format(new Date(iso));
  } catch {
    // Historical records can contain a free-text zone. Retain the stored UTC date.
    return iso.slice(0, 10);
  }
}

export function CampaignPeriod({ campaign, kind }: { campaign: Campaign; kind: "purchase" | "claim" }) {
  const { locale } = useLocale();
  const d = campaign.data;
  return <>{formatDate(d[kind === "claim" ? "claimStart" : "purchaseStart"], locale, d.timeZone)} – {formatDate(d[kind === "claim" ? "claimEnd" : "purchaseEnd"], locale, d.timeZone)}</>;
}

export function ClaimWindowLabel({ campaign }: { campaign: Campaign }) {
  const { locale, t } = useLocale();
  const state = claimWindow(campaign);
  const labels = { open: "Claim by {date}", closed: "Claims closed on {date}", upcoming: "Claims open on {date}", unavailable: "Claims currently unavailable" };
  const iso = state === "upcoming" ? campaign.data.claimStart : campaign.data.claimEnd;
  const date = formatDate(iso, locale, campaign.data.timeZone);
  return <p className="offer-window">{t(labels[state], { date })}</p>;
}

export function RewardSummary({ campaign }: { campaign: Campaign }) {
  const { locale, t } = useLocale();
  const { currency, products, maxItemsPerCategory } = campaign.data;
  if (!products.length) return null;
  const format = (minor: number) => new Intl.NumberFormat(locale, {
    style: "currency", currency, minimumFractionDigits: minor % 100 ? 2 : 0,
  }).format(minor / 100);
  const maxima = new Map<string, number>();
  for (const p of products) maxima.set(p.category, Math.max(maxima.get(p.category) ?? 0, p.cashbackMinor));
  // A one-of-each basket is valid under both the historical and expanded category limits.
  const combined = [...maxima.values()].reduce((sum, amount) => sum + amount, 0);
  let label = "Up to {amount} on one invoice";
  if (maxItemsPerCategory > 1) {
    label = maxima.size > 1 ? "Up to {amount} for one of each category on one invoice" : "Up to {amount} per eligible product";
  }
  return <div className="offer-reward">
    <strong>{t(label, { amount: format(combined) })}</strong>
    <p>{[...maxima].map(([category, amount]) => t("{category} up to {amount}", { category: t(category), amount: format(amount) })).join(" · ")}</p>
  </div>;
}
