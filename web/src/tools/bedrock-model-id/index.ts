// Public API of the Bedrock model ID resolver (pure logic, no DOM).
export { catalog, findModel, findProfile, knownRegions } from "./catalog.ts";
export type { Catalog, CatalogModel, CatalogProfile } from "./catalog.ts";
export { parse, KIND_LABELS } from "./parse.ts";
export type { InputKind, Parsed } from "./parse.ts";
export { resolve, REGION_RE, ALL_COMMERCIAL } from "./resolve.ts";
export type { Note, Option, Resolution, ResolveOptions, Scope, Status } from "./resolve.ts";
export { closestMatches, editDistance } from "./distance.ts";
export type { Suggestion } from "./distance.ts";
export { iamPolicy, toTerraform, foundationModelArn, inferenceProfileArn, globalFoundationModelArn } from "./iam.ts";
export type { IamOptions, IamResult, PolicyDocument } from "./iam.ts";
export { snippet, SDK_LABELS } from "./snippet.ts";
export type { Sdk } from "./snippet.ts";
export { explainError } from "./errors.ts";
export type { ErrorCode, ErrorExplanation } from "./errors.ts";
