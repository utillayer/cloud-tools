// Typed access to catalog.json (data only; regenerate it from the AWS model cards).
// Facts: docs/bedrock-facts.md. Pure functions, no DOM.

import raw from "./catalog.json" with { type: "json" };

export type GeoPrefix = "us" | "us-gov" | "ca" | "eu" | "apac" | "jp" | "au" | "in";
export type ProfilePrefix = GeoPrefix | "global";

/** Source Region -> destination Regions. */
export type RouteTable = Record<string, string[]>;

export interface GeoProfile {
  id: string;
  kind: "geo";
  prefix: string;
  /** Key into Catalog.routeTables. */
  routes?: string;
  /** True when the model card had no table and the per-prefix default was used (RT-13). */
  routesInferred?: boolean;
}

export interface GlobalProfile {
  id: string;
  kind: "global";
  prefix: "global";
  /** Source Regions from the card's Global column; null when the card gives none (RT-13). */
  sources: string[] | null;
}

export type CatalogProfile = GeoProfile | GlobalProfile;

export interface CatalogModel {
  id: string;
  name: string;
  provider: string;
  lifecycle: string;
  eolDate: string | null;
  /** Listed for the bedrock-runtime endpoint (InvokeModel, Converse). RT-11. */
  runtime: boolean;
  /** Regions where the bare model ID works on-demand (RT-8). */
  inRegion: string[];
  profiles: CatalogProfile[];
  mantleId?: string;
  mantleRegions?: string[];
  /** Regions the card marks "Geo" but no route table lists as a source (RT-13). */
  geoWithoutRoutes?: string[];
  sourceUrl: string;
  checkedOn: string;
}

export interface Catalog {
  schemaVersion: number;
  checkedOn: string;
  sourceIndex: string;
  note: string;
  prefixes: Record<string, string>;
  defaultRoutes: Record<string, string>;
  routeTables: Record<string, RouteTable>;
  models: CatalogModel[];
}

export const catalog: Catalog = raw as unknown as Catalog;

export interface ProfileMatch {
  model: CatalogModel;
  profile: CatalogProfile;
}

const cache = new WeakMap<Catalog, { models: Map<string, CatalogModel>; profiles: Map<string, ProfileMatch> }>();

function index(cat: Catalog) {
  let idx = cache.get(cat);
  if (!idx) {
    const models = new Map<string, CatalogModel>();
    const profiles = new Map<string, ProfileMatch>();
    for (const m of cat.models) {
      models.set(m.id, m);
      if (m.mantleId && !models.has(m.mantleId)) models.set(m.mantleId, m);
      for (const p of m.profiles) profiles.set(p.id, { model: m, profile: p });
    }
    idx = { models, profiles };
    cache.set(cat, idx);
  }
  return idx;
}

export const findModel = (id: string, cat: Catalog = catalog): CatalogModel | undefined => index(cat).models.get(id);

export const findProfile = (id: string, cat: Catalog = catalog): ProfileMatch | undefined =>
  index(cat).profiles.get(id);

/** Every ID a user could type: model IDs, mantle IDs and profile IDs. */
export function allIds(cat: Catalog = catalog): string[] {
  const idx = index(cat);
  return [...idx.models.keys(), ...idx.profiles.keys()];
}

/** Destination Regions for a geo profile called from `source`, or undefined if `source` is not a source Region (RT-2, RT-3). */
export function geoDestinations(p: GeoProfile, source: string, cat: Catalog = catalog): string[] | undefined {
  if (!p.routes) return undefined;
  return cat.routeTables[p.routes]?.[source];
}

export function geoSources(p: GeoProfile, cat: Catalog = catalog): string[] {
  if (!p.routes) return [];
  return Object.keys(cat.routeTables[p.routes] ?? {}).sort();
}

/** Every Region code that appears anywhere in the catalog. */
export function knownRegions(cat: Catalog = catalog): string[] {
  const s = new Set<string>();
  for (const t of Object.values(cat.routeTables)) {
    for (const [src, dests] of Object.entries(t)) {
      s.add(src);
      dests.forEach((d) => s.add(d));
    }
  }
  for (const m of cat.models) {
    m.inRegion.forEach((r) => s.add(r));
    m.mantleRegions?.forEach((r) => s.add(r));
    for (const p of m.profiles) if (p.kind === "global") p.sources?.forEach((r) => s.add(r));
  }
  return [...s].sort();
}
