// Offline tests of the site adapters: replies are canned, in the shape the real
// sites sent on 2027-01-01. test/live has the checks against the real sites.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import https from "node:https";
import { Readable } from "node:stream";
import { afterEach, mock, test } from "node:test";

// Set before the adapters load the HTTP client, so tests don't wait between requests.
process.env.MODEL_SEARCH_MIN_GAP_MS = "0";
const { CrealityCloud } = await import("../dist/sites/crealitycloud.js");
const { Sketchfab } = await import("../dist/sites/sketchfab.js");
const { parseModelUrl } = await import("../dist/service.js");

/** Answers every request with the next reply and records what was asked. */
function replies(...bodies) {
  const asked = [];
  mock.method(https, "request", (url, init, onReply) => {
    const req = new EventEmitter();
    let sent = "";
    req.write = (s) => (sent += s);
    req.end = () => {
      asked.push({ url: new URL(url), method: init.method, body: sent ? JSON.parse(sent) : undefined });
      const { status = 200, ...body } = bodies.shift();
      const res = Readable.from([Buffer.from(JSON.stringify(body))]);
      onReply(Object.assign(res, { statusCode: status, statusMessage: "", headers: {} }));
    };
    return req;
  });
  return asked;
}
afterEach(() => mock.restoreAll());

const UID = "a4d9ebd192ea4fea9c19a8ac45e7818c";
const sketch = {
  uid: UID,
  name: "3D Benchy",
  viewerUrl: `https://sketchfab.com/3d-models/none-${UID}`,
  likeCount: 2,
  commentCount: 2,
  publishedAt: "2025-06-08T09:29:22.213146",
  isAgeRestricted: false,
  isDownloadable: true,
  price: null,
  license: { label: "CC Attribution" },
  user: { username: "maker", displayName: "Maker", profileUrl: "https://sketchfab.com/maker", avatar: { images: [] } },
  thumbnails: { images: [{ url: "https://media.sketchfab.com/l.jpeg", width: 1920 }, { url: "https://media.sketchfab.com/s.jpeg", width: 64 }, { url: "https://media.sketchfab.com/m.jpeg", width: 720 }] },
};

test("sketchfab search asks for downloadable models and pages with the site's cursor", async () => {
  const asked = replies({ results: [sketch], cursors: { next: "24" } }, { results: [], cursors: { next: null } });
  const s = new Sketchfab();
  const page = await s.search("benchy", { limit: 50, sort: "newest" });
  const q = asked[0].url.searchParams;
  assert.equal(q.get("downloadable"), "true");
  assert.equal(q.get("count"), "24");
  assert.equal(q.get("sort_by"), "-publishedAt");
  assert.equal(page.next, "24");
  assert.deepEqual(page.items[0], {
    site: "sketchfab",
    id: UID,
    url: `https://sketchfab.com/models/${UID}`,
    title: "3D Benchy",
    author: { name: "Maker", url: "https://sketchfab.com/maker", avatar: undefined },
    thumbnail: "https://media.sketchfab.com/m.jpeg",
    license: "CC Attribution",
    published: sketch.publishedAt,
    stats: { likes: 2, downloads: undefined, comments: 2 },
    paid: false,
    nsfw: false,
  });
  const last = await s.search("benchy", { limit: 5, cursor: page.next });
  assert.equal(asked[1].url.searchParams.get("cursor"), "24");
  assert.equal(asked[1].url.searchParams.has("sort_by"), false);
  assert.equal(last.next, undefined);
});

test("sketchfab files point to the website, and view-only models have none", async () => {
  replies(sketch, { ...sketch, isDownloadable: false });
  const s = new Sketchfab();
  assert.equal((await s.files(UID))[0].websiteOnly, `https://sketchfab.com/models/${UID}`);
  assert.deepEqual(await s.files(UID), []);
  await assert.rejects(s.downloadLink(UID), (e) => e.code === "website_only");
});

test("sketchfab leaves out deleted comments", async () => {
  replies({ results: [{ uid: "1", body: "gone", isDeleted: true }, { uid: "2", body: "nice", user: null }], cursors: {} });
  const page = await new Sketchfab().comments(UID, { limit: 10 });
  assert.deepEqual(page.items.map((c) => c.text), ["nice"]);
});

const creality = {
  id: "6a53b3f534f979d35f1bba12",
  groupName: "Knitted Benchy",
  urlAlias: "knitted-benchy",
  createTime: 1783870453,
  likeCount: 41,
  downloadCount: 468,
  isPay: false,
  totalPrice: 0,
  license: "CXY-SL",
  maturityRating: "general",
  covers: [{ url: "https://pic2-cdn.creality.com/small.webp", originUrl: "https://pic2-cdn.creality.com/big.jpeg" }, { url: "https://pic2-cdn.creality.com/only.png", originUrl: null }],
  userInfo: { nickName: "Maker", avatar: "" },
};

test("creality cloud pages keep the first page's size and survive short pages", async () => {
  const asked = replies(
    { code: 0, result: { count: 15, list: [creality] } },
    { code: 0, result: { count: 15, list: [{ ...creality, id: "2", isPay: true, maturityRating: "adult" }] } },
    { code: 0, result: { count: 1000, list: [] } },
  );
  const c = new CrealityCloud();
  const first = await c.search("benchy", { limit: 10 });
  assert.deepEqual(asked[0].body, { page: 1, pageSize: 10, keyword: "benchy" });
  assert.equal(first.items[0].url, "https://www.crealitycloud.com/model-detail/knitted-benchy");
  assert.equal(first.items[0].published, "2026-07-12T15:34:13.000Z");
  assert.equal(first.items[0].nsfw, false);
  const second = await c.search("benchy", { limit: 50, cursor: first.next });
  assert.deepEqual(asked[1].body, { page: 2, pageSize: 10, keyword: "benchy" });
  assert.equal(second.next, undefined);
  assert.equal(second.items[0].paid, true);
  assert.equal(second.items[0].nsfw, true);
  // An empty page ends the list whatever the count says.
  assert.equal((await c.search("benchy", { limit: 10, cursor: "junk" })).next, undefined);
  assert.equal(asked[2].body.page, 1);
});

test("creality cloud hides paid models when asked", async () => {
  replies({ code: 0, result: { count: 2, list: [creality, { ...creality, id: "2", totalPrice: 5 }] } });
  const page = await new CrealityCloud().search("benchy", { limit: 10, freeOnly: true });
  assert.deepEqual(page.items.map((m) => m.id), [creality.id]);
});

test("creality cloud details, files and its errors inside HTTP 200", async () => {
  const item = { ...creality, model3mfCount: 2, groupDesc: "<p>Use <b>PLA</b></p>", tags: [{ name: "boat" }], categories: [{ enName: "Test Models" }] };
  replies(
    { code: 0, result: { groupItem: item, modelList: [] } },
    { code: 0, result: { groupItem: item, modelList: [{ id: "f", fileName: "Benchy", fileFormat: ".STL", fileSize: 5 }] } },
    { code: 512, msg: "The model has been deleted" },
  );
  const c = new CrealityCloud();
  const d = await c.details("knitted-benchy");
  assert.equal(d.id, creality.id);
  assert.equal(d.description, "Use PLA");
  assert.deepEqual(d.images.map((i) => i.url), ["https://pic2-cdn.creality.com/big.jpeg", "https://pic2-cdn.creality.com/only.png"]);
  const [file, projects] = await c.files(creality.id);
  assert.deepEqual([projects.name, projects.kind], ["2 print projects (3MF)", "profile"]);
  assert.equal(file.name, "Benchy.stl");
  assert.match(file.websiteOnly, /^https:\/\/www\.crealitycloud\.com\/model-detail\//);
  await assert.rejects(c.details("0"), /has been deleted/);
  await assert.rejects(c.comments(creality.id), (e) => e.code === "website_only");
});

test("model page URLs of the new sites", () => {
  assert.deepEqual(parseModelUrl(`https://sketchfab.com/3d-models/3d-benchy-${UID}`), { site: "sketchfab", id: UID });
  assert.deepEqual(parseModelUrl(`https://sketchfab.com/models/${UID}/embed`), { site: "sketchfab", id: UID });
  assert.equal(parseModelUrl("https://sketchfab.com/3d-models/popular"), undefined);
  assert.deepEqual(parseModelUrl("https://www.crealitycloud.com/de/model-detail/knitted-benchy?source=1"), { site: "crealitycloud", id: "knitted-benchy" });
  assert.equal(parseModelUrl("https://www.crealitycloud.com/search"), undefined);
});
