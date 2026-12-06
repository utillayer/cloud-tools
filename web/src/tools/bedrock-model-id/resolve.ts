// Works out which ID to call with from a Region, where the request may run, and what is wrong.
// Facts: docs/bedrock-facts.md (RT-*, ID-*). Pure functions, no DOM.

import {
  type Catalog,
  type CatalogModel,
  type CatalogProfile,
  catalog,
  findModel,
  findProfile,
  geoDestinations,
  geoSources,
  knownRegions,
} from "./catalog.ts";
import { closestMatches, type Suggestion } from "./distance.ts";
import { KIND_LABELS, parse, type Parsed } from "./parse.ts";

export type Status =
  /** The input works as-is from this Region. */
  | "ok"
  /** The input names a real model, but needs a different ID from this Region. */
  | "use-other-id"
  /** The model or profile can't be used from this Region (or at all, e.g. past end of life). */
  | "unavailable"
  /** Not in the catalog. */
  | "unknown";

export type Level = "error" | "warning" | "info";

export interface Note {
  level: Level;
  text: string;
  /** Line IDs in docs/bedrock-facts.md. */
  facts: string[];
}

export type Scope = "in-region" | "geo" | "global" | "application" | "provisioned" | "custom";

export interface Option {
  /** What to pass as modelId. */
  id: string;
  scope: Scope;
  /** Regions the request may run in. For global profiles this is ["*"] (all commercial Regions). */
  destinations: string[];
  /** True when the routes came from the per-prefix default (RT-13). */
  routesInferred?: boolean;
}

export interface Resolution {
  parsed: Parsed;
  kindLabel: string;
  region: string;
  status: Status;
  model?: CatalogModel;
  /** The profile the input named, when it named one. */
  profile?: CatalogProfile;
  /** Best ID to call with from `region`, when there is one. */
  callWith?: Option;
  /** Every catalog ID that works from `region` for this model (callWith included). */
  options: Option[];
  /** Regions where this model can be called, for "try one of these Regions" hints. */
  availableFrom: string[];
  notes: Note[];
  suggestions: Suggestion[];
}

export interface ResolveOptions {
  /** ISO date used for end-of-life checks. Defaults to today. */
  today?: string;
  /** For an application inference profile: the model or system profile ID it was created from (ID-8). */
  applicationSource?: string;
  catalog?: Catalog;
}

export const REGION_RE = /^[a-z]{2}(-gov)?-[a-z]+-\d{1,2}$/;
export const ALL_COMMERCIAL = "*";

const todayIso = (): string => new Date().toISOString().slice(0, 10);

/** Profile options callable from `region` (RT-2, RT-6). Geo first, then global. */
export function profileOptions(model: CatalogModel, region: string, cat: Catalog = catalog): Option[] {
  const out: Option[] = [];
  for (const p of model.profiles) {
    if (p.kind === "geo") {
      const d = geoDestinations(p, region, cat);
      if (d) out.push({ id: p.id, scope: "geo", destinations: d, ...(p.routesInferred ? { routesInferred: true } : {}) });
    }
  }
  for (const p of model.profiles) {
    if (p.kind === "global" && p.sources?.includes(region)) out.push({ id: p.id, scope: "global", destinations: [ALL_COMMERCIAL] });
  }
  return out;
}

/** All ways to call `model` from `region`: bare ID if In-Region (RT-8), then profiles. */
export function optionsFor(model: CatalogModel, region: string, cat: Catalog = catalog): Option[] {
  const out: Option[] = [];
  if (model.runtime && model.inRegion.includes(region)) out.push({ id: model.id, scope: "in-region", destinations: [region] });
  return out.concat(model.runtime ? profileOptions(model, region, cat) : []);
}

export function availableFrom(model: CatalogModel, cat: Catalog = catalog): string[] {
  const s = new Set<string>(model.runtime ? model.inRegion : []);
  for (const p of model.profiles) {
    if (p.kind === "geo") geoSources(p, cat).forEach((r) => s.add(r));
    else p.sources?.forEach((r) => s.add(r));
  }
  return [...s].sort();
}

function profileSourceRegions(p: CatalogProfile, cat: Catalog): string[] | null {
  return p.kind === "geo" ? geoSources(p, cat) : p.sources;
}

function modelNotes(model: CatalogModel, region: string, today: string): Note[] {
  const notes: Note[] = [];
  if (model.eolDate && model.eolDate <= today) {
    notes.push({
      level: "error",
      text: `${model.name} reached end of life on ${model.eolDate}. Requests fail with "ResourceNotFoundException: This model version has reached the end of its life." Move to a newer model.`,
      facts: ["RT-12", "ERR-6"],
    });
  } else if (model.eolDate) {
    notes.push({ level: "warning", text: `${model.name} is scheduled to reach end of life on ${model.eolDate}.`, facts: ["RT-12"] });
  }
  if (!model.runtime) {
    const where = model.mantleRegions?.length ? ` in ${model.mantleRegions.join(", ")}` : "";
    notes.push({
      level: "error",
      text: `AWS lists ${model.name} only on the bedrock-mantle endpoint${where} (model ID ${model.mantleId ?? model.id}). It has no bedrock-runtime ID, so InvokeModel and Converse can't call it.`,
      facts: ["RT-11"],
    });
  }
  if (model.geoWithoutRoutes?.includes(region)) {
    notes.push({
      level: "warning",
      text: `AWS marks ${region} as supporting a geographic profile for this model but publishes no route for it. Check with: aws bedrock list-inference-profiles --region ${region} --type-equals SYSTEM_DEFINED`,
      facts: ["RT-13", "RT-9"],
    });
  }
  return notes;
}

function inferredRouteNote(o: Option | undefined): Note[] {
  if (!o?.routesInferred) return [];
  return [
    {
      level: "warning",
      text: `AWS lists ${o.id} without a route table. The destinations shown are the usual ones for this prefix. Confirm with: aws bedrock get-inference-profile --inference-profile-identifier ${o.id} --query 'models[].modelArn'`,
      facts: ["RT-13", "RT-9"],
    },
  ];
}

function arnRegionNote(parsed: Parsed, region: string): Note[] {
  if (parsed.region && parsed.region !== region) {
    return [
      {
        level: "warning",
        text: `The ARN is for ${parsed.region}, but you chose ${region}. Send the request to the ARN's Region, or use the ID that matches your client's Region.`,
        facts: ["RT-2", "ID-4"],
      },
    ];
  }
  return [];
}

export function resolve(input: string, region: string, opts: ResolveOptions = {}): Resolution {
  const cat = opts.catalog ?? catalog;
  const today = opts.today ?? todayIso();
  const parsed = parse(input);
  const r = region.trim();
  const res: Resolution = {
    parsed,
    kindLabel: KIND_LABELS[parsed.kind],
    region: r,
    status: "unknown",
    options: [],
    availableFrom: [],
    notes: [],
    suggestions: [],
  };

  if (!REGION_RE.test(r)) {
    res.notes.push({ level: "error", text: "Use a Region code like us-east-1 or ap-south-1.", facts: [] });
  } else if (!knownRegions(cat).includes(r)) {
    res.notes.push({ level: "warning", text: `No model in the catalog (checked ${cat.checkedOn}) is offered from ${r}.`, facts: ["RT-8"] });
  }
  if (parsed.lowercased) {
    res.notes.push({ level: "warning", text: "Bedrock IDs are lower case. The tool lower-cased your input.", facts: ["ID-1"] });
  }

  switch (parsed.kind) {
    case "empty":
      return res;
    case "foundation-model-id":
    case "foundation-model-arn":
      return resolveModel(res, cat, today);
    case "inference-profile-id":
    case "inference-profile-arn":
      return resolveProfile(res, cat, today);
    case "application-inference-profile-arn":
      return resolveApplication(res, cat, today, opts.applicationSource);
    case "provisioned-model-arn":
      res.status = "ok";
      res.callWith = { id: parsed.arn!, scope: "provisioned", destinations: [parsed.region ?? r] };
      res.options = [res.callWith];
      res.notes.push(
        { level: "info", text: "Call a Provisioned Throughput by its ARN as modelId. Inference profiles don't support Provisioned Throughput.", facts: ["RT-10", "ID-6"] },
        ...arnRegionNote(parsed, r),
      );
      return res;
    case "custom-model-deployment-arn":
    case "imported-model-arn":
      res.status = "ok";
      res.callWith = { id: parsed.arn!, scope: "custom", destinations: [parsed.region ?? r] };
      res.options = [res.callWith];
      res.notes.push(...arnRegionNote(parsed, r));
      return res;
    default:
      res.suggestions = closestMatches(parsed.id ?? parsed.input, 3, cat);
      res.notes.push({
        level: "error",
        text: parsed.fromText
          ? "No model ID, inference profile ID or Bedrock ARN found in that text."
          : "That doesn't look like a Bedrock model ID, inference profile ID or ARN.",
        facts: ["ID-1", "ID-4"],
      });
      return res;
  }
}

function resolveModel(res: Resolution, cat: Catalog, today: string): Resolution {
  const { parsed, region } = res;
  const id = parsed.modelId!;
  const model = findModel(id, cat);
  if (parsed.kind === "foundation-model-arn" && parsed.region === "") {
    res.notes.push({
      level: "info",
      text: "This is the Region-less foundation model ARN used only in IAM policies for global profiles. You can't call it.",
      facts: ["IAM-3"],
    });
  } else {
    res.notes.push(...arnRegionNote(parsed, region));
  }
  if (!model) return unknownId(res, id, cat);
  res.model = model;
  res.availableFrom = availableFrom(model, cat);
  res.options = optionsFor(model, region, cat);
  res.notes.push(...modelNotes(model, region, today));
  const pastEol = model.eolDate !== null && model.eolDate <= today;
  const inRegion = res.options.find((o) => o.scope === "in-region");
  if (pastEol || !model.runtime) {
    res.status = "unavailable";
  } else if (inRegion) {
    res.status = "ok";
    res.callWith = inRegion;
  } else if (res.options.length) {
    res.status = "use-other-id";
    res.callWith = res.options[0];
    const ids = res.options.map((o) => o.id).join(" or ");
    res.notes.unshift({
      level: "error",
      text: `${model.name} has no on-demand (In-Region) access in ${region} with the bare model ID. Calling ${model.id} there fails with "Invocation of model ID ... with on-demand throughput isn't supported. Retry your request with the ID or ARN of an inference profile that contains this model." Use ${ids} instead.`,
      facts: ["RT-8", "RT-2", "ERR-1"],
    });
    res.notes.push(...inferredRouteNote(res.callWith));
  } else {
    res.status = "unavailable";
    res.notes.unshift({
      level: "error",
      text: `${model.name} can't be called from ${region}. ${res.availableFrom.length ? `It is available from: ${res.availableFrom.join(", ")}.` : ""}`.trim(),
      facts: ["RT-8", "RT-2"],
    });
  }
  return res;
}

function resolveProfile(res: Resolution, cat: Catalog, today: string): Resolution {
  const { parsed, region } = res;
  const id = parsed.id!;
  res.notes.push(...arnRegionNote(parsed, region));
  if (parsed.unknownPrefix) {
    res.notes.push({
      level: "warning",
      text: `"${parsed.prefix}." is not a prefix AWS documented on ${cat.checkedOn}. Known prefixes: us., us-gov., ca., eu., apac., jp., au., in., global.`,
      facts: ["ID-3"],
    });
  }
  const match = findProfile(id, cat);
  if (!match) {
    const model = parsed.modelId ? findModel(parsed.modelId, cat) : undefined;
    if (!model) return unknownId(res, id, cat);
    res.model = model;
    res.availableFrom = availableFrom(model, cat);
    res.options = optionsFor(model, region, cat);
    res.callWith = res.options[0];
    res.status = res.callWith ? "use-other-id" : "unavailable";
    res.notes.push(...modelNotes(model, region, today));
    res.notes.unshift({
      level: "error",
      text: `${model.name} has no "${parsed.prefix}." profile. AWS offers: ${[...(model.inRegion.length ? [model.id + " (In-Region)"] : []), ...model.profiles.map((p) => p.id)].join(", ") || "none on bedrock-runtime"}. Calling ${id} fails with "The provided model identifier is invalid."`,
      facts: ["ID-2", "ERR-2"],
    });
    return res;
  }
  const { model, profile } = match;
  res.model = model;
  res.profile = profile;
  res.availableFrom = availableFrom(model, cat);
  res.options = optionsFor(model, region, cat);
  res.notes.push(...modelNotes(model, region, today));
  const pastEol = model.eolDate !== null && model.eolDate <= today;
  const own = res.options.find((o) => o.id === profile.id);
  if (own && !pastEol) {
    res.status = "ok";
    res.callWith = own;
    if (profile.kind === "global") {
      res.notes.push({
        level: "info",
        text: "Global profiles can run the request in any commercial AWS Region. The list can grow over time.",
        facts: ["RT-6", "RT-4"],
      });
    }
    res.notes.push(...inferredRouteNote(own));
  } else if (pastEol) {
    res.status = "unavailable";
  } else if (profile.kind === "global" && profile.sources === null) {
    res.status = "ok";
    res.callWith = { id: profile.id, scope: "global", destinations: [ALL_COMMERCIAL] };
    res.notes.push({
      level: "warning",
      text: `AWS doesn't list the source Regions for ${profile.id}. Check that ${region} is one with: aws bedrock list-inference-profiles --region ${region}`,
      facts: ["RT-13", "RT-9"],
    });
  } else {
    const sources = profileSourceRegions(profile, cat) ?? [];
    const alt = res.options[0];
    res.status = alt ? "use-other-id" : "unavailable";
    res.callWith = alt;
    res.notes.unshift({
      level: "error",
      text: `${profile.id} can only be called from ${sources.join(", ") || "Regions AWS hasn't listed"}, not ${region}. ${alt ? `From ${region}, use ${res.options.map((o) => o.id).join(" or ")}.` : `${model.name} isn't offered from ${region}.`}`,
      facts: ["RT-2", "ERR-2"],
    });
    res.notes.push(...inferredRouteNote(alt));
  }
  return res;
}

function resolveApplication(res: Resolution, cat: Catalog, today: string, source?: string): Resolution {
  const { parsed, region } = res;
  res.status = "ok";
  res.callWith = { id: parsed.arn!, scope: "application", destinations: [] };
  res.notes.push(...arnRegionNote(parsed, region));
  res.notes.push({
    level: "info",
    text: `Application inference profile ARNs don't say which model is behind them. Look it up with: aws bedrock get-inference-profile --region ${parsed.region || region} --inference-profile-identifier ${parsed.arn} --query 'models[].modelArn'`,
    facts: ["ID-8", "RT-9"],
  });
  if (source) {
    const inner = resolve(source, parsed.region || region, { today, catalog: cat });
    if (inner.model) {
      res.model = inner.model;
      res.availableFrom = inner.availableFrom;
      res.callWith.destinations = inner.callWith?.destinations ?? [];
      res.profile = inner.profile;
      res.notes.push(...inner.notes.filter((n) => n.level !== "info"));
    } else {
      res.notes.push({ level: "warning", text: `"${source}" isn't in the catalog, so the tool can't list destination Regions.`, facts: ["ID-8"] });
    }
  }
  res.options = [res.callWith];
  return res;
}

function unknownId(res: Resolution, id: string, cat: Catalog): Resolution {
  res.status = "unknown";
  res.suggestions = closestMatches(id, 3, cat);
  res.notes.unshift({
    level: "error",
    text: `${id} isn't in the catalog (checked ${cat.checkedOn}). Calling it gives "The provided model identifier is invalid."${res.suggestions.length ? ` Did you mean ${res.suggestions.map((s) => s.id).join(", ")}?` : ""}`,
    facts: ["ERR-2"],
  });
  return res;
}
