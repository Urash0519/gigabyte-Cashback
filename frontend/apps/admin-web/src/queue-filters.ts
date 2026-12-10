import type { Claim, Payment } from "@gigabyte-cashback/api-client";

export function matchesClaimStatus(claim: Claim, filter: string) {
  switch (filter) {
    case "All": return true;
    case "Submitted claims": return claim.reviewStatus !== "Draft";
    case "Awaiting review": return ["Submitted", "UnderReview"].includes(claim.reviewStatus);
    case "Hold": return claim.onHold;
    default: return claim.reviewStatus === filter;
  }
}

export function matchesPaymentStatus(payment: Payment, filter: string) {
  if (filter === "Payment exceptions") return ["Failed", "Unknown"].includes(payment.status);
  return filter === "All" || payment.status === filter;
}
