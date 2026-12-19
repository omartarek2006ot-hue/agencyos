import { describe, expect, it } from "vitest";
import {
  aov, budgetUtilization, cac, campaignMetrics, campaignProfit, conversionRate, cpa, cpc, cpl, cpm, ctr, fmtMultiple, fmtPct,
  fmtSignedPct, netRevenue, profitMargin, roas, roi, sumCampaigns, totalInvestment, variance, agencyPosition,
  type CampaignRollupRow,
} from "@/lib/finance/calc";

const s = (d: { toFixed: () => string } | null) => (d === null ? null : d.toFixed());

function row(over: Partial<CampaignRollupRow> = {}): CampaignRollupRow {
  return {
    campaign_id: "c", campaign_name: "C", client_id: "k", client_name: "K", status: "completed", start_date: null, end_date: null,
    gross_revenue: "0", refunds: "0", net_revenue: "0", attributed_revenue: "0", verified_revenue: "0", unverified_count: 0,
    orders: 0, new_customers: 0, ad_spend: "0", production: "0", influencer: "0", agency_fees: "0", other_costs: "0",
    has_budget: false, approved_budget: "0", expected_revenue: "0", expected_ad_spend: "0", expected_production: "0",
    expected_influencer: "0", expected_agency_fees: "0", expected_other: "0", budget_currency: null,
    impressions: 0, clicks: 0, conversions: "0", leads: 0, reported_spend: "0", ...over,
  };
}

describe("spec formulas", () => {
  it("total investment sums every cost bucket exactly", () => {
    expect(totalInvestment({ adSpend: "0.10", production: "0.20", influencer: "0.30", agencyFees: "1000000000.01", other: "0" }).toFixed())
      .toBe("1000000000.61");
  });
  it("net revenue, profit, ROI, ROAS and margin", () => {
    const net = netRevenue("10000.00", "500.00");
    expect(net.toFixed()).toBe("9500");
    const profit = campaignProfit(net, "4000");
    expect(profit.toFixed()).toBe("5500");
    expect(s(roi(profit, "4000"))).toBe("137.5");
    expect(s(roas("9000", "3000"))).toBe("3");
    expect(fmtPct(profitMargin(profit, net), 4)).toBe("57.8947%");
  });
  it("returns null (N/A) for every zero denominator", () => {
    for (const v of [roi("1", "0"), roas("1", "0"), profitMargin("1", "0"), budgetUtilization("1", "0"), cpm("1", 0), cpc("1", 0),
      ctr(1, 0), cpa("1", 0), cpl("1", 0), conversionRate(1, 0), cac("1", 0), aov("1", 0)]) {
      expect(v).toBeNull();
    }
    expect(fmtPct(roi("5", "0"))).toBe("N/A");
    expect(fmtMultiple(roas("5", "0"))).toBe("N/A");
  });
  it("delivery metrics", () => {
    expect(s(cpm("250", 100000))).toBe("2.5");
    expect(s(cpc("250", 500))).toBe("0.5");
    expect(s(ctr(500, 100000))).toBe("0.5");
    expect(s(cpa("250", "10"))).toBe("25");
    expect(s(cpl("250", 50))).toBe("5");
    expect(s(conversionRate("10", 500))).toBe("2");
    expect(s(cac("1000", 8))).toBe("125");
    expect(s(aov("1000", 3))?.startsWith("333.3333333")).toBe(true);
    expect(s(budgetUtilization("1200", "1000"))).toBe("120");
  });
  it("avoids floating-point drift", () => {
    expect(netRevenue("0.3", "0.1").toFixed()).toBe("0.2");
    expect(totalInvestment({ adSpend: "0.1", production: "0.2", influencer: "0", agencyFees: "0", other: "0" }).toFixed()).toBe("0.3");
  });
});

describe("variance", () => {
  it("computes absolute and percentage variance", () => {
    const v = variance("1000", "1250");
    expect(s(v.variance)).toBe("250");
    expect(s(v.variancePct)).toBe("25");
    expect(fmtSignedPct(v.variancePct)).toBe("+25.0%");
  });
  it("uses |expected| so a smaller loss reads as positive", () => {
    expect(s(variance("-200", "-100").variancePct)).toBe("50");
  });
  it("is N/A when expected is zero or a side is N/A", () => {
    expect(variance("0", "10").variancePct).toBeNull();
    expect(variance(null, "10").variance).toBeNull();
    expect(variance("10", null).variance).toBeNull();
  });
});

describe("campaignMetrics", () => {
  it("builds actual and expected figures from a rollup row", () => {
    const m = campaignMetrics(row({
      gross_revenue: "20000.00", refunds: "1000.00", attributed_revenue: "15000.00", orders: 40, new_customers: 10,
      ad_spend: "3000.00", production: "2000.00", influencer: "1000.00", agency_fees: "1500.00", other_costs: "500.00",
      has_budget: true, approved_budget: "10000.00", expected_revenue: "25000.00", expected_ad_spend: "4000.00",
      expected_production: "2000.00", expected_agency_fees: "1500.00",
      impressions: 200000, clicks: 4000, conversions: "80", leads: 0, reported_spend: "2900.00",
    }));
    expect(m.netRevenue.toFixed()).toBe("19000");
    expect(m.totalInvestment.toFixed()).toBe("8000");
    expect(m.profit.toFixed()).toBe("11000");
    expect(s(m.roi)).toBe("137.5");
    expect(s(m.roas)).toBe("5");
    expect(s(m.budgetUtilization)).toBe("80");
    expect(s(m.aov)).toBe("475");
    expect(s(m.cac)).toBe("800");
    expect(s(m.delivery.cpm)).toBe("14.5");
    expect(s(m.delivery.ctr)).toBe("2");
    expect(m.delivery.cpl).toBeNull();
    expect(m.expected.totalInvestment.toFixed()).toBe("7500");
    expect(m.expected.profit.toFixed()).toBe("17500");
    expect(s(m.expected.roas)).toBe("6.25");
    expect(m.status).toBe("below_plan");
  });
  it("classifies status", () => {
    const behind = { has_budget: true, approved_budget: "5000", expected_revenue: "9000", gross_revenue: "1000", ad_spend: "500" };
    expect(campaignMetrics(row({ ...behind, status: "completed" })).status).toBe("below_plan");
    expect(campaignMetrics(row({ ...behind, status: "active" })).status).toBe("on_track");
    expect(campaignMetrics(row()).status).toBe("no_activity");
    expect(campaignMetrics(row({ ad_spend: "100" })).status).toBe("loss");
    expect(campaignMetrics(row({ ad_spend: "1100", has_budget: true, approved_budget: "1000", gross_revenue: "9000" })).status).toBe("over_budget");
    expect(campaignMetrics(row({ ad_spend: "100", gross_revenue: "500" })).status).toBe("on_track");
  });
  it("only attributed revenue counts toward ROAS", () => {
    const m = campaignMetrics(row({ gross_revenue: "1000", attributed_revenue: "0", ad_spend: "100" }));
    expect(s(m.roas)).toBe("0");
    expect(m.netRevenue.toFixed()).toBe("1000");
  });
});

describe("sumCampaigns", () => {
  it("recomputes ratios from totals (investment-weighted, not a mean of percentages)", () => {
    const t = sumCampaigns([
      row({ gross_revenue: "200", ad_spend: "100" }),     // ROI 100%
      row({ gross_revenue: "0", ad_spend: "900" }),       // ROI -100%
    ]);
    expect(t.totalInvestment.toFixed()).toBe("1000");
    expect(s(t.roi)).toBe("-80");
  });
  it("handles an empty list with N/A ratios", () => {
    const t = sumCampaigns([]);
    expect(t.totalInvestment.toFixed()).toBe("0");
    expect(t.roi).toBeNull();
    expect(t.roas).toBeNull();
  });
});

describe("agencyPosition", () => {
  it("keeps MUSE profit to invoices minus agency-borne costs", () => {
    const a = agencyPosition({ invoiced: "50000.00", collected: "30000.00", outstanding: "20000.00", outstanding_count: 2, overdue: "5000.00",
      overdue_count: 1, agency_expenses: "12000.50", internal_expenses: "2000.00", unpaid_expenses: "0", all_expenses: "40000.00" });
    expect(a.profit.toFixed()).toBe("37999.5");
    expect(s(a.collectionRate)).toBe("60");
    expect(agencyPosition({ invoiced: "0", collected: "0", outstanding: "0", outstanding_count: 0, overdue: "0", overdue_count: 0,
      agency_expenses: "10", internal_expenses: "0", unpaid_expenses: "0", all_expenses: "10" }).margin).toBeNull();
  });
});
