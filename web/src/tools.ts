// The tools listed on the home page. To launch a tool, add its page folder
// (web/<slug>/index.html) and set `live: true` here.

export interface ToolEntry {
  slug: string;
  name: string;
  /** The error or question people search for, shown in monospace. */
  problem: string;
  summary: string;
  live: boolean;
}

export const TOOLS: ToolEntry[] = [
  {
    slug: "github-oidc-aws",
    name: "GitHub Actions OIDC trust lab",
    problem: "Not authorized to perform sts:AssumeRoleWithWebIdentity",
    summary:
      "Build the sub values and trust policy for your repository in classic or immutable form, or paste a policy to see why AWS refuses the role.",
    live: true,
  },
  {
    slug: "bedrock-model-id",
    name: "Bedrock model ID resolver",
    problem: "Invocation of model ID … with on-demand throughput isn’t supported",
    summary: "Find the model ID or inference profile to call from your Region, and the IAM permissions it needs.",
    live: true,
  },
  {
    slug: "cloudfront-behavior",
    name: "CloudFront path and header tester",
    problem: "CloudFront path pattern not matching",
    summary: "See which cache behavior serves a path, and which headers, cookies and query strings reach your origin.",
    live: true,
  },
  {
    slug: "s3-access-denied",
    name: "S3 Access Denied (403) explainer",
    problem: "AccessDenied when calling the GetObject operation",
    summary: "Paste the error to see which policy refused, or paste your policies to see why S3 says no.",
    live: true,
  },
  {
    slug: "sigv4-signature-mismatch",
    name: "SignatureDoesNotMatch decoder",
    problem: "The request signature we calculated does not match the signature you provided",
    summary: "Paste the S3 error, a presigned URL or your canonical request to find the part of the SigV4 signature that differs.",
    live: true,
  },
  {
    slug: "eks-unauthorized",
    name: "EKS Unauthorized fixer",
    problem: "error: You must be logged in to the server (Unauthorized)",
    summary: "Paste the kubectl error to learn whether it is a login or a permissions problem, find the missing access entry or aws-auth mapping, and get the fix.",
    live: true,
  },
];
