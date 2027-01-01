// Creality Cloud. Uses admin.crealitycloud.com, the backend crealitycloud.com
// itself calls. Search, details and the file list are public.
//
// Files are not offered for download: the site stores them encrypted (.cxbin)
// for its own apps, and this service does not try to get around that.

import { request } from "../http.js";
import { htmlToText, videoLinks } from "../text.js";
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

const API = "https://admin.crealitycloud.com/api/cxy";
const SITE = "https://www.crealitycloud.com";

/** `ref` is the model's id or its name in the address; the site takes both. */
function modelUrl(ref: string) {
  return `${SITE}/model-detail/${encodeURIComponent(ref)}`;
}

/** The API answers HTTP 200 for its own errors too, with a non-zero code. */
async function call(path: string, json: unknown): Promise<any> {
  const res = await request("crealitycloud", `${API}/${path}`, { json });
  if (res.code !== 0 || !res.result) {
    throw new SiteError("crealitycloud", `Creality Cloud: ${res.msg || "unexpected reply"}`, "upstream");
  }
  return res.result;
}

function toSummary(m: any): ModelSummary {
  return {
    site: "crealitycloud",
    id: String(m.id),
    url: modelUrl(m.urlAlias || String(m.id)),
    title: m.groupName,
    author: m.userInfo?.nickName ? { name: m.userInfo.nickName, avatar: m.userInfo.avatar || undefined } : undefined,
    thumbnail: m.covers?.[0]?.url || undefined,
    license: m.license || undefined,
    // Seconds since 1970, unlike the ISO dates of the other sites.
    published: m.createTime ? new Date(m.createTime * 1000).toISOString() : undefined,
    stats: {
      likes: m.likeCount ?? undefined,
      downloads: m.downloadCount ?? undefined,
      makes: m.printCountTotal ?? undefined,
      comments: m.commentCount ?? undefined,
      collections: m.collectionCount ?? undefined,
    },
    paid: Boolean(m.isPay) || Number(m.totalPrice) > 0,
    // "general" is the only rating that means "for everyone".
    nsfw: Boolean(m.maturityRating) && m.maturityRating !== "general",
  };
}

export class CrealityCloud implements SiteAdapter {
  readonly id = "crealitycloud" as const;
  readonly label = "Creality Cloud";

  // Results come in the site's own order: it has no documented sort option.
  async search(query: string, opts: SearchOptions): Promise<Page<ModelSummary>> {
    // The cursor is "page:size". Pages only line up when every one has the same
    // size, so the first page's size is kept even if a later call asks for another.
    const [page, size] = /^[1-9]\d*:[1-9]\d*$/.test(opts.cursor ?? "") ? opts.cursor!.split(":").map(Number) : [1, opts.limit];
    const data = await call("smart_search/v1/model", { page, pageSize: size, keyword: query });
    const list: any[] = data.list ?? [];
    let items = list.map(toSummary);
    if (opts.freeOnly) items = items.filter((i) => !i.paid);
    const total: number | undefined = data.count ?? undefined;
    // A page can hold fewer than `size` models although more follow (the site
    // drops hidden ones after counting), so only an empty page means the end.
    const more = list.length > 0 && (total === undefined || page * size < total);
    return { items, total, next: more ? `${page + 1}:${size}` : undefined };
  }

  private async model(id: string) {
    const data = await call("v3/model/modelGroupInfo", { id });
    if (!data.groupItem?.id) throw new SiteError("crealitycloud", `Creality Cloud has no model ${id}.`, "not_found");
    return data;
  }

  async details(id: string): Promise<ModelDetail> {
    const m = (await this.model(id)).groupItem;
    const html = m.groupDesc ?? "";
    return {
      ...toSummary(m),
      description: htmlToText(html),
      tags: (m.tags ?? []).map((t: any) => t.name),
      category: (m.categories ?? []).map((c: any) => c.enName || c.name).join(" / ") || undefined,
      images: (m.covers ?? [])
        .filter((c: any) => c.url)
        .map((c: any) => ({ url: c.originUrl || c.url, preview: c.url, kind: "image" as const })),
      videos: videoLinks(html).map((url) => ({ url, kind: "video" as const, embed: !/\.(mp4|webm|mov)(\?|$)/i.test(url) })),
    };
  }

  async files(id: string): Promise<ModelFile[]> {
    const { groupItem, modelList } = await this.model(id);
    const files: ModelFile[] = (modelList ?? []).map((f: any) => {
      const format = String(f.fileFormat ?? "").replace(/^\./, "").toLowerCase() || undefined;
      return {
        id: String(f.id),
        name: format ? `${f.fileName}.${format}` : f.fileName,
        kind: "model" as const,
        format,
        size: f.fileSize || undefined,
        note: "Only downloadable on the Creality Cloud website.",
        websiteOnly: modelUrl(id),
      };
    });
    // Print projects are only counted here, not listed. Many models have
    // nothing else, and would look as if they had no files at all.
    const projects = Number(groupItem.model3mfCount) || 0;
    if (projects > 0) {
      files.push({
        id: "3mf",
        name: projects === 1 ? "Print project (3MF)" : `${projects} print projects (3MF)`,
        kind: "profile",
        format: "3mf",
        note: "Only downloadable on the Creality Cloud website.",
        websiteOnly: modelUrl(id),
      });
    }
    return files;
  }

  async downloadLink(modelId: string): Promise<DownloadLink> {
    throw new SiteError("crealitycloud", `Creality Cloud only serves files from its website and apps. Get them at ${modelUrl(modelId)}.`, "website_only");
  }

  async comments(id: string): Promise<Page<Comment>> {
    throw new SiteError("crealitycloud", `Creality Cloud comments can only be read on its website: ${modelUrl(id)}.`, "website_only");
  }

  async status(): Promise<SiteStatus> {
    return {
      site: "crealitycloud",
      signedIn: false,
      note: "Search, details and the file list work without signing in. Files and comments are on the Creality Cloud website.",
    };
  }
}
