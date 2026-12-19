"use client";

import { NativeSelect } from "@/components/ui/input";
import { ClearFilters, FilterBar, FilterSelect, useUpdateParams } from "@/components/shared/list-controls";
import { DateRangeFilter } from "@/features/dashboard/date-range-filter";
import type { DateRange } from "@/lib/date-range";
import { AD_PLATFORMS, PLATFORM_LABEL } from "./schema";

type Opts = {
  clients: { id: string; name: string }[];
  campaigns: { id: string; name: string; client_id: string }[];
  currencies: string[];
};

/** Campaign choices follow the selected client; changing client clears the campaign. */
function CampaignSelect({ campaigns }: { campaigns: Opts["campaigns"] }) {
  const { update, params } = useUpdateParams();
  const client = params.get("client");
  const list = client ? campaigns.filter((c) => c.client_id === client) : campaigns;
  return (
    <NativeSelect aria-label="Campaign" className="w-full sm:w-48" value={params.get("campaign") ?? ""}
      onChange={(e) => update({ campaign: e.target.value || null })}>
      <option value="">All campaigns</option>
      {list.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </NativeSelect>
  );
}

function ClientSelect({ clients, campaigns }: { clients: Opts["clients"]; campaigns: Opts["campaigns"] }) {
  const { update, params } = useUpdateParams();
  return (
    <NativeSelect aria-label="Client" className="w-full sm:w-44" value={params.get("client") ?? ""}
      onChange={(e) => {
        const client = e.target.value || null;
        const campaign = params.get("campaign");
        const keep = campaign && client && campaigns.some((c) => c.id === campaign && c.client_id === client);
        update({ client, campaign: keep ? campaign : null });
      }}>
      <option value="">All clients</option>
      {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </NativeSelect>
  );
}

export function FinanceFilterBar({
  range,
  options,
  show = { client: true, campaign: true, platform: true, currency: true },
  extra,
  lead,
}: {
  range: DateRange;
  options: Opts;
  show?: { dates?: boolean; client?: boolean; campaign?: boolean; platform?: boolean; currency?: boolean };
  extra?: React.ReactNode;
  lead?: React.ReactNode;
}) {
  return (
    <FilterBar>
      {lead}
      {show.dates !== false && <DateRangeFilter range={range} />}
      {show.client && <ClientSelect clients={options.clients} campaigns={options.campaigns} />}
      {show.campaign && <CampaignSelect campaigns={options.campaigns} />}
      {show.platform && (
        <FilterSelect label="Advertising platform" param="platform" allLabel="All platforms" className="sm:w-40"
          options={AD_PLATFORMS.map((p) => ({ value: p, label: PLATFORM_LABEL[p] }))} />
      )}
      {show.currency && (
        <FilterSelect label="Currency" param="currency" allLabel="All currencies" className="sm:w-36"
          options={options.currencies.map((c) => ({ value: c, label: `Recorded in ${c}` }))} />
      )}
      {extra}
      <ClearFilters params={["scope", "status", "range", "from", "to", "client", "campaign", "platform", "currency", "q", "category", "attribution", "verification", "payment", "scope", "voided"]} />
    </FilterBar>
  );
}
