// Sketchfab. Uses the documented Data API v3 (api.sketchfab.com), which serves
// search, details and comments without a sign-in. Downloads need a Sketchfab
// account, which this service does not store, so files point to the website.
//
// Sketchfab is a general 3D site, not a printing one: models are made for
// screens first, and may need repair before they print.

import { request } from "../http.js";
import { videoLinks } from "../text.js";
import {
  SiteError,
  type Comment,
  type DownloadLink,
  type ModelDetail,
  type ModelFile,
  type ModelSummary,
  type Page,
  type SearchOptions,
  type SiteAdapter,
  type SiteStatus,
} from "../types.js";

const API = "https://api.sketchfab.com/v3";
const SITE = "https://sketchfab.com";
/** The API answers with at most 24 results, whatever count asks for. */
const MAX_COUNT = 24;

// No entry for relevance: it is what the API does when sort_by is left out.
// It cannot sort by downloads, so that falls back to likes, like "popular".
const SORT: Record<string, string> = { popular: "-likeCount", downloads: "-likeCount", newest: "-publishedAt" };

function modelUrl(uid: string) {
  return `${SITE}/models/${uid}`;
}

/** The smallest picture at least `width` wide, or the largest there is. */
function picture(images: any, width: number): string | undefined {
  const list = (Array.isArray(images) ? images : []).filter((i: any) => i?.url).sort((a: any, b: any) => a.width - b.width);
  return (list.find((i: any) => i.width >= width) ?? list.at(-1))?.url;
}

function person(user: any) {
  if (!user) return undefined;
  return {
    name: user.displayName || user.username || "unknown",
    url: user.profileUrl || undefined,
    avatar: picture(user.avatar?.images, 90),
  };
}

function toSummary(m: any): ModelSummary {
  return {
    site: "sketchfab",
    id: String(m.uid),
    // Search puts a placeholder ("none-<uid>") in viewerUrl, so the link is built from the uid.
    url: modelUrl(m.uid),
    title: m.name,
    author: person(m.user),
    thumbnail: picture(m.thumbnails?.images, 640),
    license: m.license?.label || undefined,
    published: m.publishedAt || undefined,
    stats: {
      likes: m.likeCount ?? undefined,
      downloads: m.downloadCount ?? undefined,
      comments: m.commentCount ?? undefined,
    },
    paid: Number(m.price) > 0,
    nsfw: Boolean(m.isAgeRestricted),
  };
}

export class Sketchfab implements SiteAdapter {
  readonly id = "sketchfab" as const;
  readonly label = "Sketchfab";

  async search(query: string, opts: SearchOptions): Promise<Page<ModelSummary>> {
    const params = new URLSearchParams({
      type: "models",
      q: query,
      // View-only models cannot be printed. This also leaves out the paid store.
      downloadable: "true",
      count: String(Math.min(opts.limit, MAX_COUNT)),
    });
    const sort = SORT[opts.sort ?? "relevance"];
    if (sort) params.set("sort_by", sort);
    if (opts.cursor) params.set("cursor", opts.cursor);
    const data = await request("sketchfab", `${API}/search?${params}`);
    // The API never says how many results there are, so there is no total.
    return { items: (data.results ?? []).map(toSummary), next: data.cursors?.next || undefined };
  }

  private model(id: string) {
    return request("sketchfab", `${API}/models/${encodeURIComponent(id)}`);
  }

  async details(id: string): Promise<ModelDetail> {
    const m = await this.model(id);
    const large = picture(m.thumbnails?.images, 1920);
    const description = m.description ?? "";
    return {
      ...toSummary(m),
      // Markdown, already readable as text.
      description,
      tags: (m.tags ?? []).map((t: any) => t.name),
      category: (m.categories ?? []).map((c: any) => c.name).join(" / ") || undefined,
      // One render of the model; the rest of the page is an interactive viewer.
      images: large ? [{ url: large, preview: picture(m.thumbnails?.images, 800), kind: "image" as const }] : [],
      videos: videoLinks(description).map((url) => ({ url, kind: "video" as const, embed: true })),
      extra: { faces: m.faceCount ?? undefined, vertices: m.vertexCount ?? undefined },
    };
  }

  async files(id: string): Promise<ModelFile[]> {
    const m = await this.model(id);
    if (!m.isDownloadable) return [];
    return [
      {
        id: "all",
        name: m.name,
        kind: "model",
        note: "Offered as glTF, GLB or USDZ, often with the designer's original file. Only downloadable on the Sketchfab website.",
        websiteOnly: modelUrl(id),
      },
    ];
  }

  async downloadLink(modelId: string): Promise<DownloadLink> {
    throw new SiteError("sketchfab", `Sketchfab needs its own sign-in to download. Get the files at ${modelUrl(modelId)}.`, "website_only");
  }

  async comments(id: string, opts: { limit: number; cursor?: string }): Promise<Page<Comment>> {
    const params = new URLSearchParams({ model: id, count: String(Math.min(opts.limit, MAX_COUNT)) });
    if (opts.cursor) params.set("cursor", opts.cursor);
    const data = await request("sketchfab", `${API}/comments?${params}`);
    return {
      items: (data.results ?? [])
        .filter((c: any) => !c.isDeleted)
        .map((c: any) => ({ id: String(c.uid), author: person(c.user), text: c.body ?? "", created: c.createdAt || undefined })),
      next: data.cursors?.next || undefined,
    };
  }

  async status(): Promise<SiteStatus> {
    return {
      site: "sketchfab",
      signedIn: false,
      note: "Search, details and comments work without signing in. Files are downloaded on the Sketchfab website.",
    };
  }
}
