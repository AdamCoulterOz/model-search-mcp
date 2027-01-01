// Small live checks against the real sites (anonymous only). A handful of
// requests per run; not part of `npm test`.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseModelUrl } from "../../dist/service.js";
import { CrealityCloud } from "../../dist/sites/crealitycloud.js";
import { MakerWorld } from "../../dist/sites/makerworld.js";
import { Printables } from "../../dist/sites/printables.js";
import { Sketchfab } from "../../dist/sites/sketchfab.js";

const noVault = { async get() { return undefined; }, async set() {} };

test("printables: search, details, files, link, comments", async () => {
  const p = new Printables();
  const s = await p.search("gridfinity baseplate", { limit: 3 });
  assert.ok(s.items.length > 0);
  const id = s.items[0].id;
  const d = await p.details(id);
  assert.ok(d.title && d.images.length > 0);
  const files = await p.files(id);
  const file = files.find((f) => f.kind === "model");
  assert.ok(file, "a model file");
  const link = await p.downloadLink(id, file.id);
  assert.match(link.url, /^https:\/\/files\.printables\.com\//);
  const c = await p.comments(id, { limit: 2 });
  assert.ok(Array.isArray(c.items));
});

test("makerworld: search, details, profiles, comments; download needs sign-in", async () => {
  const m = new MakerWorld(noVault);
  const s = await m.search("benchy", { limit: 3 });
  assert.ok(s.items.length > 0);
  const id = s.items[0].id;
  const d = await m.details(id);
  assert.ok(d.title && d.images.length > 0);
  const files = await m.files(id);
  const profile = files.find((f) => f.kind === "profile");
  assert.ok(profile?.needsSignIn);
  await assert.rejects(m.downloadLink(id, profile.id), /sign/i);
  const c = await m.comments(id, { limit: 2 });
  assert.ok(c.items.length > 0);
});

test("creality cloud: search, next page, details by address, files", async () => {
  const c = new CrealityCloud();
  const s = await c.search("benchy", { limit: 5 });
  assert.ok(s.items.length > 0 && s.next);
  const second = await c.search("benchy", { limit: 5, cursor: s.next });
  assert.notEqual(second.items[0]?.id, s.items[0].id);
  const d = await c.details(parseModelUrl(s.items[0].url).id);
  assert.equal(d.id, s.items[0].id);
  assert.ok(d.title && d.images.length > 0);
  assert.ok((await c.files(d.id))[0].websiteOnly);
});

test("sketchfab: search, next page, details, files, comments", async () => {
  const k = new Sketchfab();
  const s = await k.search("benchy", { limit: 3 });
  assert.ok(s.items.length > 0 && s.next);
  const second = await k.search("benchy", { limit: 3, cursor: s.next });
  assert.notEqual(second.items[0]?.id, s.items[0].id);
  const d = await k.details(s.items[0].id);
  assert.ok(d.title && d.images.length > 0);
  assert.ok((await k.files(d.id))[0].websiteOnly);
  assert.ok(Array.isArray((await k.comments(d.id, { limit: 2 })).items));
});
