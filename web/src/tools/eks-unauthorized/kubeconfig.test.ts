import { describe, expect, it } from "vitest";
import { findSecretKeys, readKubeconfig, redactSecrets } from "./kubeconfig.ts";
import { EXAMPLE_KUBECONFIG, EXAMPLE_MAPPING, renderKube, renderKubeconfig } from "./render.ts";

const GOOD = `users:
- name: arn:aws:eks:us-east-1:111122223333:cluster/my-cluster
  user:
    exec:
      apiVersion: client.authentication.k8s.io/v1beta1
      args:
      - --region
      - us-east-1
      - eks
      - get-token
      - --cluster-name
      - my-cluster
      - --output
      - json
      - --role
      - arn:aws:iam::111122223333:role/creator
      command: aws
      env:
      - name: AWS_PROFILE
        value: dev
`;

describe("readKubeconfig: the exec shape", () => {
  it("reads apiVersion, command, region, cluster, role and env", () => {
    const r = readKubeconfig(GOOD);
    expect(r.problems).toEqual([]);
    expect(r.users).toHaveLength(1);
    expect(r.users[0]).toMatchObject({
      name: "arn:aws:eks:us-east-1:111122223333:cluster/my-cluster",
      hasExec: true,
      apiVersion: "client.authentication.k8s.io/v1beta1",
      command: "aws",
      getToken: true,
      clusterName: "my-cluster",
      region: "us-east-1",
      role: "arn:aws:iam::111122223333:role/creator",
      otherArgs: 2,
    });
    expect(r.users[0]!.env).toEqual([{ name: "AWS_PROFILE", value: "dev" }]);
  });

  it("reads the whole file and the --role-arn, --flag=value and flow forms", () => {
    const r = readKubeconfig(`apiVersion: v1
kind: Config
clusters:
- cluster:
    server: https://example.eks.amazonaws.com
  name: c
users:
- name: u
  user:
    exec:
      apiVersion: client.authentication.k8s.io/v1
      command: aws
      args: ["eks", "get-token", "--cluster-name=my-cluster", "--region=eu-west-1", "--role-arn", "arn:aws:iam::111122223333:role/r"]
`);
    expect(r.users[0]).toMatchObject({ clusterName: "my-cluster", region: "eu-west-1", role: "arn:aws:iam::111122223333:role/r", getToken: true });
  });

  it("flags v1alpha1 (T10, M7) as Inferred", () => {
    const f = readKubeconfig(GOOD.replace("v1beta1", "v1alpha1")).findings.find((x) => x.title.includes("v1alpha1"))!;
    expect(f.severity).toBe("error");
    expect(f.facts).toEqual(expect.arrayContaining(["T10", "M7"]));
    expect(f.inferred).toBe(true);
  });

  it("accepts v1 and v1beta1", () => {
    expect(readKubeconfig(GOOD).findings.filter((f) => f.severity === "error")).toEqual([]);
    expect(readKubeconfig(GOOD.replace("v1beta1", "v1")).findings.filter((f) => f.severity === "error")).toEqual([]);
  });

  it("flags a missing --cluster-name", () => {
    const f = readKubeconfig(GOOD.replace("      - --cluster-name\n      - my-cluster\n", "")).findings.find((x) => x.title.includes("--cluster-name"))!;
    expect(f.severity).toBe("error");
  });

  it("flags a different cluster and Region than the one typed in Part B", () => {
    const r = readKubeconfig(GOOD, { cluster: "other-cluster", region: "eu-west-1" });
    expect(r.findings.map((f) => f.title.replace(/^User `[^`]*`: /, ""))).toEqual(expect.arrayContaining(["a different cluster", "a different Region"]));
    const same = readKubeconfig(GOOD, { cluster: "my-cluster", region: "us-east-1" });
    expect(same.findings.some((f) => f.title.includes("different"))).toBe(false);
  });

  it("notes the profile and the role that signs in (T8, B4)", () => {
    const r = readKubeconfig(GOOD);
    expect(r.findings.some((f) => f.title.includes("uses the profile dev") && f.inferred)).toBe(true);
    expect(r.findings.some((f) => f.title.includes("signs in as a role"))).toBe(true);
  });

  it("only the AWS_PROFILE-style variables are shown; other env values never are", () => {
    const r = readKubeconfig(GOOD.replace("      - name: AWS_PROFILE\n        value: dev\n", "      - name: AWS_SECRET_ACCESS_KEY\n        value: topsecretvalue\n"));
    expect(r.users[0]!.env).toEqual([{ name: "AWS_SECRET_ACCESS_KEY" }]);
    expect(renderKube(r)).not.toContain("topsecretvalue");
  });

  it("reports malformed input by line number, without echoing the line", () => {
    const r = readKubeconfig("users:\n- name: u\n  user:\n    exec:\n      command: aws\n   weird: [oops\n token abc123");
    expect(r.problems.length).toBeGreaterThan(0);
    expect(JSON.stringify(r.problems)).not.toContain("abc123");
    expect(r.problems.every((p) => p.line !== undefined)).toBe(true);
  });

  it("a paste with no users", () => {
    const r = readKubeconfig("apiVersion: v1\nkind: Config\n");
    expect(r.users).toEqual([]);
    expect(r.problems[0]!.reason).toContain("No `users` list");
  });

  it("empty input", () => {
    expect(readKubeconfig(" ").empty).toBe(true);
  });
});

const SECRETS = `users:
- name: legacy
  user:
    token: TOKENVALUE-xyz-1
    client-certificate-data: CERTVALUE-xyz-2
    client-key-data: KEYVALUE-xyz-3
    password: PASSVALUE-xyz-4
- name: multi
  user:
    client-key-data: |
      MULTILINE-xyz-5
      MULTILINE-xyz-6
`;
const SECRET_VALUES = ["TOKENVALUE-xyz-1", "CERTVALUE-xyz-2", "KEYVALUE-xyz-3", "PASSVALUE-xyz-4", "MULTILINE-xyz-5", "MULTILINE-xyz-6"];

describe("secrets in a pasted kubeconfig (T8)", () => {
  it("detects every secret key and warns", () => {
    const r = readKubeconfig(SECRETS);
    expect(r.secrets).toEqual(["token", "client-key-data", "client-certificate-data", "password"]);
    expect(r.findings.some((f) => f.title === "Your paste contains secrets" && f.severity === "warning")).toBe(true);
  });

  it("never shows the values in the rendered output, in any form", () => {
    for (const input of [SECRETS, GOOD + SECRETS.replace("users:\n", ""), `{"users":[{"name":"j","user":{"token":"TOKENVALUE-xyz-1","client-key-data":"KEYVALUE-xyz-3"}}]}`]) {
      const html = renderKube(readKubeconfig(input));
      for (const v of SECRET_VALUES) expect(html, v).not.toContain(v);
      expect(html).toContain("Your paste contains secrets");
    }
    const bad = renderKube(readKubeconfig("users:\n- name: x\n  user:\n    token: TOKENVALUE-xyz-1 [oops\n  weird"));
    expect(bad).not.toContain("TOKENVALUE-xyz-1");
  });

  it("the built-in example shows the warning and none of its values", () => {
    const html = renderKubeconfig(EXAMPLE_KUBECONFIG, EXAMPLE_MAPPING);
    expect(html).toContain("client-key-data");
    expect(html).not.toContain("ZXhhbXBsZQ==");
  });

  it("redactSecrets removes values, including block scalars, for share links", () => {
    const out = redactSecrets(SECRETS);
    for (const v of SECRET_VALUES) expect(out).not.toContain(v);
    expect(out).toContain("token: REMOVED");
    expect(findSecretKeys(out)).toHaveLength(4);
    expect(redactSecrets(GOOD)).toBe(GOOD);
  });
});

describe("example output", () => {
  it("shows the v1alpha1, cluster and Region problems against Part B", () => {
    const html = renderKubeconfig(EXAMPLE_KUBECONFIG, EXAMPLE_MAPPING);
    expect(html).toContain("v1alpha1");
    expect(html).toContain("a different cluster");
    expect(html).toContain("a different Region");
  });
});
