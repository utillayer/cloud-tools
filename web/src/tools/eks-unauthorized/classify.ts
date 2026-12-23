// Part A: classify a pasted kubectl or AWS CLI error. Pure. Facts: M1 to M10, Q7 and the
// facts each step cites, in docs/eks-auth-facts.md.

import { findArn, parseArn } from "./arn.ts";
import type { Step } from "./types.ts";

export type ErrorClass =
  | "empty"
  | "unauthorized"
  | "forbidden"
  | "token"
  | "kubeconfig-version"
  | "describe-cluster"
  | "aws-auth-missing"
  | "network"
  | "unknown";

export interface ForbiddenParts {
  user?: string;
  verb?: string;
  resource?: string;
  group?: string;
  /** A namespace name, or "cluster" when the message says "at the cluster scope". */
  namespace?: string;
}

export interface Classified {
  kind: ErrorClass;
  /** True for every class except empty and unknown. */
  recognized: boolean;
  /** "401", "403" or undefined. */
  status?: "401" | "403";
  title: string;
  meaning: string;
  /** Labelled Inferred in the output: the wording to class mapping is not on a docs page (M3, M5, M6, M7, M10). */
  inferred: boolean;
  forbidden?: ForbiddenParts;
  describe?: { principal?: string; cluster?: string; region?: string };
  apiVersion?: string;
  steps: Step[];
  /** True when the steps are the generic checklist. */
  checklist: boolean;
}

const WHO: Step = { text: "Find out who you are to the cluster: run `aws sts get-caller-identity` and read the `Arn`. It needs no permissions.", facts: ["T6"] };
const COMPARE: Step = {
  text: "Compare that identity with the cluster creator and with the cluster's mappings. If a role created the cluster, you must assume that same role: `aws eks update-kubeconfig --name NAME --role-arn ROLE_ARN`.",
  facts: ["M2", "B1", "B4"],
};
const PART_B: Step = {
  text: "Use “Find the missing mapping” below: it turns the role session ARN into the role ARN, checks the access entries and `aws-auth` for it, and writes the fix.",
  facts: ["E3", "C6", "N2"],
  inferred: true,
};

export const UNAUTHORIZED_STEPS: Step[] = [
  WHO,
  COMPARE,
  PART_B,
  {
    text: "Check the kubeconfig `exec` block uses the Region, cluster name, role and profile you meant. “Check your kubeconfig” below reads it.",
    facts: ["T7", "T8"],
    inferred: true,
  },
  {
    text: "If the cluster has an `aws-auth` entry with a path in `rolearn` (common for IAM Identity Center roles), remove the path. `aws-auth` does not accept one.",
    facts: ["C4", "C5"],
  },
];

export const GENERIC_CHECKLIST: Step[] = [
  { ...WHO },
  { text: "Check the error again: `Unauthorized` means the cluster did not accept who you are, `Forbidden` means it did but RBAC or an access policy said no. They have different fixes.", facts: ["M3", "M4"], inferred: true },
  { ...COMPARE },
  { ...PART_B },
  { text: "Check that your AWS credentials are valid and not expired, and that `aws eks get-token --cluster-name NAME` runs on its own.", facts: ["T5", "T2"] },
  { text: "Check the kubeconfig `exec` block (Region, cluster name, role, profile).", facts: ["T7", "T8"], inferred: true },
  { text: "If the error is about the network, such as a timeout, it is not an authentication error.", facts: ["M10"], inferred: true },
];

export function parseForbidden(text: string): ForbiddenParts {
  const out: ForbiddenParts = {};
  const m = /User\s+"([^"]*)"\s+cannot\s+(\S+)\s+resource\s+"([^"]*)"(?:\s+in\s+API\s+group\s+"([^"]*)")?(?:\s+(?:in\s+the\s+namespace\s+"([^"]*)"|at\s+the\s+cluster\s+scope))?/i.exec(text);
  if (!m) {
    const u = /User\s+"([^"]*)"/i.exec(text);
    if (u) out.user = u[1];
    return out;
  }
  out.user = m[1];
  out.verb = m[2];
  out.resource = m[3];
  if (m[4] !== undefined) out.group = m[4];
  if (m[5] !== undefined) out.namespace = m[5];
  else if (/at\s+the\s+cluster\s+scope/i.test(m[0])) out.namespace = "cluster";
  return out;
}

const empty = (): Classified => ({
  kind: "empty",
  recognized: false,
  title: "",
  meaning: "",
  inferred: false,
  steps: [],
  checklist: false,
});

export function classifyError(text: string): Classified {
  const t = text.trim();
  if (!t) return empty();

  // 403 first: a Forbidden message also carries other words.
  if (/\(Forbidden\)|\bis forbidden:|\bcannot\s+\S+\s+resource\s+"/i.test(t)) {
    const f = parseForbidden(t);
    return {
      kind: "forbidden",
      recognized: true,
      status: "403",
      title: "Forbidden (403): you are logged in, but not allowed",
      meaning: `The cluster accepted who you are. Authentication worked. RBAC or an EKS access policy did not allow the action.${f.user ? ` The username in the message is the identity Kubernetes sees.` : ""}`,
      inferred: true,
      forbidden: f,
      steps: [
        {
          text: `Do not change the access entry or \`aws-auth\` mapping to fix a missing login: this is permissions. Check what the access entry (or the groups from \`aws-auth\`) allows for ${f.verb ?? "this verb"} on ${f.resource ? `\`${f.resource}\`` : "this resource"}${f.namespace ? (f.namespace === "cluster" ? " at the cluster scope" : ` in the namespace \`${f.namespace}\``) : ""}.`,
          facts: ["M4", "M5", "P7"],
          inferred: true,
        },
        {
          text: "For an access entry, list its policies with `aws eks list-associated-access-policies --cluster-name NAME --principal-arn ARN` and check the scope. A namespace scope does not cover cluster-wide resources, and EKS does not check that the namespaces are spelled right.",
          facts: ["P5", "P6"],
        },
        {
          text: "Policies come only from an access entry of type `STANDARD`. An entry with no policy and no groups logs in but gets only API discovery permissions.",
          facts: ["P1", "P11"],
          inferred: true,
        },
        {
          text: "If the entry uses Kubernetes groups, each group needs a `RoleBinding` or `ClusterRoleBinding` that names it. EKS does not check that one exists.",
          facts: ["E10", "P7"],
        },
        {
          text: "`kubectl auth can-i --list` does not show permissions that come from access policies, so an empty list does not prove you are denied. If you use `kubectl --as`, access policies do not apply at all.",
          facts: ["P8", "P9"],
        },
        { text: "Access policies can't create or change RBAC objects such as `RoleBinding` unless the policy includes `escalate` and `bind`. `AmazonEKSClusterAdminPolicy` does.", facts: ["P10"] },
      ],
      checklist: false,
    };
  }

  // IAM: DescribeCluster refused. Before the token check, which also says AccessDenied.
  if (/DescribeCluster/i.test(t) && /AccessDenied|not authorized/i.test(t)) {
    const principal = /User:\s*(arn:\S+?)\s+is not authorized/i.exec(t)?.[1] ?? findArn(t);
    const resource = /on resource:\s*(arn:aws[a-z-]*:eks:\S+)/i.exec(t)?.[1];
    const p = resource ? parseArn(resource) : undefined;
    const cluster = p?.resource.startsWith("cluster/") ? p.resource.slice("cluster/".length) : undefined;
    return {
      kind: "describe-cluster",
      recognized: true,
      title: "IAM refused eks:DescribeCluster",
      meaning: "This is an AWS permission problem, not a Kubernetes one. The identity can't call DescribeCluster, which `aws eks update-kubeconfig` needs.",
      inferred: false,
      describe: { principal, cluster, region: p?.region || undefined },
      steps: [
        { text: `Add \`eks:DescribeCluster\` to the IAM policy of ${principal ? `\`${principal}\`` : "the identity"}${cluster ? `, for the cluster \`${cluster}\`` : ""}.`, facts: ["M8"] },
        { text: "Run `aws sts get-caller-identity` to confirm the identity in the message is the one you meant to use. A wrong profile is a common reason.", facts: ["T6"] },
        { text: "Only after this works will the cluster's own mapping matter. If you then get `Unauthorized`, come back to the steps for that error.", facts: ["M1", "M2"] },
      ],
      checklist: false,
    };
  }

  if (/invalid apiVersion/i.test(t)) {
    const apiVersion = /invalid apiVersion\s+"([^"]+)"/i.exec(t)?.[1];
    return {
      kind: "kubeconfig-version",
      recognized: true,
      title: "The kubeconfig asks for an API version that is not supported",
      meaning: `This is a kubeconfig problem, not an EKS permission problem. kubectl supports only \`client.authentication.k8s.io/v1\` and \`client.authentication.k8s.io/v1beta1\`${apiVersion ? `, and your file says \`${apiVersion}\`` : ""}.`,
      inferred: true,
      apiVersion,
      steps: [
        { text: "Update the AWS CLI. The documented minimum for `update-kubeconfig` and `get-token` is 2.12.3 (or 1.27.160 on version 1).", facts: ["T12"], inferred: true },
        { text: "Rerun `aws eks update-kubeconfig --name NAME` to write a fresh `exec` block. The generated one uses `client.authentication.k8s.io/v1beta1`.", facts: ["M7", "T7"], inferred: true },
        { text: "Or edit the `apiVersion` in the `exec` block by hand to `client.authentication.k8s.io/v1beta1`. The version the plugin returns must match it.", facts: ["T10"] },
      ],
      checklist: false,
    };
  }

  if (/configmaps?\s+"aws-auth"\s+not found/i.test(t)) {
    return {
      kind: "aws-auth-missing",
      recognized: true,
      title: "The aws-auth ConfigMap does not exist",
      meaning: "The cluster has no `aws-auth` ConfigMap. That is normal on a cluster that uses only access entries.",
      inferred: false,
      steps: [
        { text: "Check the cluster's authentication mode. In `API` mode `aws-auth` is never read, so a missing one is expected.", facts: ["N2", "N8"] },
        { text: "In `CONFIG_MAP` or `API_AND_CONFIG_MAP` mode, create the ConfigMap. The EKS guide has a stock one to apply, and recommends `eksctl create iamidentitymapping` over hand editing.", facts: ["C13", "C12"] },
        { text: "Or skip `aws-auth` and use an access entry: Part B writes the commands.", facts: ["E11", "N2"] },
      ],
      checklist: false,
    };
  }

  // Token or credentials: fails before the cluster is reached. Before the 401 check.
  if (
    /could not get token|getting credentials:\s*exec|exec:\s*executable\s+\S+\s+failed|exit code \d+|ExpiredToken|token (?:included in the request )?(?:is|has) expired|Unable to locate credentials|credentials? (?:have |has )?expired|InvalidClientTokenId|SSO (?:session|token)/i.test(t)
  ) {
    const accessDenied = /AccessDenied/i.test(t);
    return {
      kind: "token",
      recognized: true,
      status: undefined,
      title: "kubectl could not get a token",
      meaning: `The AWS CLI failed to produce a login token, so the request never reached the cluster's mapping.${accessDenied ? " `AccessDenied` here is listed with the Unauthorized errors in the EKS guide." : ""} Fix the AWS credentials or profile first.`,
      inferred: false,
      steps: [
        { text: "Run `aws sts get-caller-identity` with the same profile kubectl uses. If it fails, the credentials are missing, wrong or expired: log in again (for IAM Identity Center, `aws sso login`) or fix the profile.", facts: ["T6", "T5"] },
        { text: "Run `aws eks get-token --cluster-name NAME` yourself. It should print JSON with a `status.token` that starts with `k8s-aws-v1.`.", facts: ["T2", "T5"] },
        { text: "Check that the kubeconfig `exec` block names the profile and Region you logged in with. Part C reads it.", facts: ["T7", "T8"], inferred: true },
        { text: "If the token is created but the cluster still refuses it, you are back at `Unauthorized`: use Part B.", facts: ["M1", "M2"] },
      ],
      checklist: false,
    };
  }

  if (/You must be logged in to the server|asked for the client to provide credentials|\bUnauthorized\b|server doesn't have a resource type/i.test(t)) {
    return {
      kind: "unauthorized",
      recognized: true,
      status: "401",
      title: "Unauthorized (401): the cluster did not accept who you are",
      meaning:
        "This is an identity problem, not a permissions problem. Either kubectl is not set up for EKS, or the IAM principal behind your credentials has no Kubernetes username mapped to it. Giving more RBAC permissions will not fix it.",
      inferred: true,
      steps: UNAUTHORIZED_STEPS.map((s) => ({ ...s })),
      checklist: false,
    };
  }

  if (/dial tcp|i\/o timeout|no such host|connection refused|Unable to connect to the server|TLS handshake timeout|x509:/i.test(t)) {
    return {
      kind: "network",
      recognized: true,
      title: "Not an auth error",
      meaning: "This message is about reaching the cluster, not about who you are. There is no `Unauthorized` or `Forbidden` wording in it.",
      inferred: true,
      steps: [
        { text: "Check you are on a network that can reach the cluster endpoint, and that the cluster's endpoint access settings allow your network.", facts: ["M10"], inferred: true },
        { text: "Check the kubeconfig points at the right cluster and Region.", facts: ["T7"] },
        { text: "Once the connection works, an auth error may follow. Paste that one here.", facts: ["M10"], inferred: true },
      ],
      checklist: false,
    };
  }

  return {
    kind: "unknown",
    recognized: false,
    title: "Not recognized",
    meaning: "This message is not one of the known login errors, so here is the checklist for `Unauthorized`, most likely cause first.",
    inferred: false,
    steps: GENERIC_CHECKLIST.map((s) => ({ ...s })),
    checklist: true,
  };
}
