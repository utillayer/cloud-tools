// Types for the CloudFront path and header tester. Pure data, no DOM.
// Fact IDs in comments refer to docs/cloudfront-facts.md.

export type Severity = "error" | "warning" | "info";

/** One message the tool shows, with the fact it traces to. */
export interface Finding {
  severity: Severity;
  code: string;
  message: string;
  /** Fact IDs in docs/cloudfront-facts.md, for example ["P1"]. */
  facts: string[];
  /** True when the rule is marked Inferred in the facts file. */
  inferred?: boolean;
}

/** A cache behavior as the user lists it (or as parsed from a distribution config). */
export interface Behavior {
  pathPattern: string;
  /** Origin ID or a label the user typed. */
  origin?: string;
  cachePolicyId?: string;
  originRequestPolicyId?: string;
  responseHeadersPolicyId?: string;
  /** True when the behavior uses legacy ForwardedValues instead of a cache policy [L1]. */
  legacy?: boolean;
  isDefault?: boolean;
}

// Cache key and origin request policy shapes use the CloudFront API names [C5] [C6] [C7].

export type CacheHeaderBehavior = "none" | "whitelist";
export type OriginHeaderBehavior =
  | "none"
  | "whitelist"
  | "allViewer"
  | "allViewerAndWhitelistCloudFront"
  | "allExcept";
export type ValueBehavior = "none" | "whitelist" | "allExcept" | "all";

export interface NameList<B extends string> {
  behavior: B;
  items: string[];
}

export interface CachePolicy {
  name: string;
  id?: string;
  managed?: boolean;
  minTTL: number;
  defaultTTL: number;
  maxTTL: number;
  headers: NameList<CacheHeaderBehavior>;
  cookies: NameList<ValueBehavior>;
  queryStrings: NameList<ValueBehavior>;
  enableAcceptEncodingGzip: boolean;
  enableAcceptEncodingBrotli: boolean;
  note?: string;
}

export interface OriginRequestPolicy {
  name: string;
  id?: string;
  managed?: boolean;
  headers: NameList<OriginHeaderBehavior>;
  cookies: NameList<ValueBehavior>;
  queryStrings: NameList<ValueBehavior>;
  /** Managed ORPs that skip response-content-* query strings for S3 [O8]. */
  dropsS3ResponseQueryStrings?: boolean;
  /** Text describing CloudFront headers a managed policy adds without listing them. */
  addsUnlistedCloudFrontHeaders?: string;
  note?: string;
}

export type OriginType =
  | "s3-oac" // S3 REST endpoint with origin access control
  | "s3" // S3 REST endpoint without OAC (public or legacy OAI)
  | "lambda-url-oac" // Lambda function URL with OAC (AuthType AWS_IAM)
  | "lambda-url" // Lambda function URL without OAC (AuthType NONE)
  | "api-gateway"
  | "custom"; // ALB, EC2, S3 website endpoint, anything else

export type OacSigning = "always" | "never" | "no-override";

export interface ViewerRequest {
  method?: string;
  /** Header names the viewer sends (values not needed). */
  headers?: string[];
}

export interface OriginRequestInput {
  /** Managed policy name or ID, or a full custom policy. */
  cachePolicy?: string | CachePolicy;
  originRequestPolicy?: string | OriginRequestPolicy;
  originType: OriginType;
  /** OAC signing behavior; defaults to "always" for OAC origin types. */
  oacSigning?: OacSigning;
  viewerRequest?: ViewerRequest;
}

/** A set of names: none, an explicit list, all, or all except a list. */
export interface ValueSet {
  mode: "none" | "list" | "all" | "allExcept";
  names: string[];
}

export interface OriginRequestResult {
  cachePolicy?: CachePolicy;
  originRequestPolicy?: OriginRequestPolicy;
  cacheKey: {
    headers: ValueSet;
    cookies: ValueSet;
    queryStrings: ValueSet;
    /** Normalized Accept-Encoding when compression caching is on [C10]. */
    acceptEncoding: string | null;
    cachingDisabled: boolean;
  };
  forwarded: {
    headers: ValueSet;
    cookies: ValueSet;
    queryStrings: ValueSet;
    /** CloudFront headers the origin request policy adds (by name). */
    cloudFrontHeaders: string[];
    /** Where the origin's Host header comes from [H1] [H2]. */
    host: "viewer" | "origin-domain";
    /** Headers CloudFront sets itself in every origin request. */
    setByCloudFront: string[];
  };
  findings: Finding[];
}
