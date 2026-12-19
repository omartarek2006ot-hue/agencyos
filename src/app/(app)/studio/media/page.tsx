import type { Metadata } from "next";
import { Images } from "lucide-react";
import { requireContext } from "@/lib/auth/context";
import { formatInTz } from "@/lib/tz";
import { PageHeader } from "@/components/shared/page-header";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/shared/empty-state";
import { ClearFilters, FilterBar, FilterSelect, Pagination, SearchBox } from "@/components/shared/list-controls";
import { humanize } from "@/lib/utils";
import type { SearchParams } from "@/lib/list-params";
import {
  MEDIA_PAGE, contentForApproval, getMedia, getStudioOptions, listMedia, parseMediaParams, signedUrls, storagePaths, type MediaRow,
} from "@/features/studio/queries";
import { MEDIA_KINDS } from "@/features/studio/schema";
import { AssetDialog, MediaGrid, UploadMediaButton, type MediaCard } from "@/features/studio/media-library";

export const metadata: Metadata = { title: "Media Library" };

function toCard(m: MediaRow, tz: string, thumb: string | null): MediaCard {
  return {
    id: m.id,
    title: m.title,
    description: m.description,
    tags: m.tags,
    kind: m.kind,
    file_name: m.file_name,
    mime_type: m.mime_type,
    size_bytes: Number(m.size_bytes),
    width: m.width,
    height: m.height,
    duration_seconds: m.duration_seconds != null ? Number(m.duration_seconds) : null,
    created_at_label: formatInTz(m.created_at, tz, "date"),
    client_id: m.client_id,
    client_name: m.client?.name ?? "Client",
    project_id: m.project_id,
    project_name: m.project?.name ?? null,
    uploader: m.uploader?.full_name ?? null,
    in_review: m.in_review.length > 0,
    thumb,
  };
}

function hrefWith(raw: SearchParams, changes: Record<string, string | null>) {
  const next = new URLSearchParams();
  for (const [k, v] of Object.entries(raw)) if (typeof v === "string" && v) next.set(k, v);
  for (const [k, v] of Object.entries(changes)) {
    if (v === null) next.delete(k);
    else next.set(k, v);
  }
  const qs = next.toString();
  return qs ? `/studio/media?${qs}` : "/studio/media";
}

export default async function MediaLibraryPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const ctx = await requireContext("creative.read");
  const raw = await searchParams;
  const p = parseMediaParams(raw);
  const canWrite = ctx.permissions.has("creative.write");
  const tz = ctx.organization.timezone;
  const [options, { rows, total }, contentOptions] = await Promise.all([
    getStudioOptions(ctx),
    listMedia(ctx, p),
    canWrite ? contentForApproval(ctx) : Promise.resolve([]),
  ]);
  const opened = p.asset ? (rows.find((r) => r.id === p.asset) ?? (await getMedia(ctx, p.asset))) : null;
  const paths = await storagePaths(ctx, [...rows.filter((r) => r.kind === "image").map((r) => r.id), ...(opened ? [opened.id] : [])]);
  const urls = await signedUrls(paths);
  const cards = rows.map((r) => toCard(r, tz, urls[r.id] ?? null));
  const filterKeys = ["q", "client", "project", "kind", "tag"];
  const filtered = filterKeys.some((k) => (p as Record<string, unknown>)[k]);
  const projects = p.client ? options.projects.filter((x) => x.client_id === p.client) : options.projects;
  const assetBase = { ...raw };
  delete assetBase.asset;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow="Creative Studio"
        title="Media Library"
        description="Photos, videos and documents, organised by client and project. Private to the team until sent for approval."
        actions={canWrite ? <UploadMediaButton organizationId={ctx.organization.id} options={options} defaults={{ clientId: p.client, projectId: p.project }} /> : null}
      />
      <FilterBar>
        <SearchBox placeholder="Search title, file name or description" className="sm:w-64" />
        <FilterSelect label="Client" param="client" allLabel="All clients" className="sm:w-40" options={options.clients.map((c) => ({ value: c.id, label: c.name }))} />
        <FilterSelect label="Project" param="project" allLabel="All projects" className="sm:w-44" options={projects.map((x) => ({ value: x.id, label: x.name }))} />
        <FilterSelect label="Type" param="kind" allLabel="All types" className="sm:w-32" options={MEDIA_KINDS.map((k) => ({ value: k, label: `${humanize(k)}s` }))} />
        <SearchBox placeholder="Tag" param="tag" className="sm:w-32" />
        <ClearFilters params={filterKeys} />
      </FilterBar>

      {cards.length === 0 ? (
        <Card>
          <EmptyState
            icon={Images}
            title={filtered ? "No files match these filters" : "The media library is empty"}
            description={filtered ? "Try a different search or clear the filters." : "Upload shoot selects, edits and finals for your clients."}
            action={!filtered && canWrite ? <UploadMediaButton organizationId={ctx.organization.id} options={options} /> : undefined}
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-xs text-subtle">
            {total} file{total === 1 ? "" : "s"}{canWrite ? ". Tick files of one client to send them for approval." : "."}
          </p>
          <MediaGrid items={cards} canWrite={canWrite} options={options} contentOptions={contentOptions}
            assetHrefs={Object.fromEntries(cards.map((c) => [c.id, hrefWith(assetBase, { asset: c.id })]))} />
          {total > MEDIA_PAGE && <Card><Pagination page={p.page} pageSize={MEDIA_PAGE} total={total} /></Card>}
        </div>
      )}

      {opened && (
        <AssetDialog key={opened.id} asset={toCard(opened, tz, null)} previewUrl={urls[opened.id] ?? null} canWrite={canWrite} options={options} />
      )}
    </div>
  );
}
