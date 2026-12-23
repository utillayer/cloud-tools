import { describe, expect, it } from "vitest";
import { parseAwsAuth } from "./awsauth.ts";

const YAML = `apiVersion: v1
data:
  mapRoles: |
    - groups:
      - system:bootstrappers
      - system:nodes
      rolearn: arn:aws:iam::111122223333:role/node-group
      username: system:node:{{EC2PrivateDNSName}}
    - rolearn: arn:aws:iam::111122223333:role/dev
      username: dev-{{SessionName}}
      groups: ["viewers", editors]
  mapUsers: |
    - userarn: arn:aws:iam::111122223333:user/ops
      username: ops
      groups:
      - system:masters
kind: ConfigMap
metadata:
  name: aws-auth
  namespace: kube-system
`;

describe("parseAwsAuth: kubectl -o yaml", () => {
  const r = parseAwsAuth(YAML);
  it("reads roles and users", () => {
    expect(r.format).toBe("yaml");
    expect(r.found).toBe(true);
    expect(r.problems).toEqual([]);
    expect(r.entries.map((e) => [e.section, e.arn])).toEqual([
      ["mapRoles", "arn:aws:iam::111122223333:role/node-group"],
      ["mapRoles", "arn:aws:iam::111122223333:role/dev"],
      ["mapUsers", "arn:aws:iam::111122223333:user/ops"],
    ]);
  });
  it("reads username and groups in block and flow form", () => {
    expect(r.entries[0]).toMatchObject({ username: "system:node:{{EC2PrivateDNSName}}", groups: ["system:bootstrappers", "system:nodes"] });
    expect(r.entries[1]).toMatchObject({ username: "dev-{{SessionName}}", groups: ["viewers", "editors"] });
    expect(r.entries[2]!.groups).toEqual(["system:masters"]);
  });
});

describe("parseAwsAuth: kubectl -o json", () => {
  const doc = {
    apiVersion: "v1",
    kind: "ConfigMap",
    metadata: { name: "aws-auth", namespace: "kube-system" },
    data: {
      mapRoles: "- groups:\n  - system:masters\n  rolearn: arn:aws:iam::111122223333:role/admin\n  username: admin\n",
      mapUsers: JSON.stringify([{ userarn: "arn:aws:iam::111122223333:user/ops", username: "ops", groups: ["a"] }]),
    },
  };
  it("reads YAML and JSON strings inside the JSON document", () => {
    const r = parseAwsAuth(JSON.stringify(doc, null, 2));
    expect(r.format).toBe("json");
    expect(r.problems).toEqual([]);
    expect(r.entries.map((e) => e.arn)).toEqual(["arn:aws:iam::111122223333:role/admin", "arn:aws:iam::111122223333:user/ops"]);
    expect(r.entries[1]!.groups).toEqual(["a"]);
  });
  it("reports JSON with no mapRoles", () => {
    const r = parseAwsAuth('{"data":{}}');
    expect(r.found).toBe(false);
    expect(r.problems[0]!.reason).toContain("No `data.mapRoles`");
  });
  it("reports broken JSON", () => {
    const r = parseAwsAuth('{"data": {"mapRoles": ');
    expect(r.entries).toEqual([]);
    expect(r.problems[0]!.reason).toContain("not valid JSON");
  });
});

describe("parseAwsAuth: bare block", () => {
  it("reads a bare mapRoles list", () => {
    const r = parseAwsAuth(`- rolearn: arn:aws:iam::111122223333:role/a
  username: a
  groups:
    - g1
- rolearn: "arn:aws:iam::111122223333:role/b"
  username: 'b'
`);
    expect(r.format).toBe("block");
    expect(r.entries.map((e) => [e.arn, e.username, e.groups])).toEqual([
      ["arn:aws:iam::111122223333:role/a", "a", ["g1"]],
      ["arn:aws:iam::111122223333:role/b", "b", []],
    ]);
  });

  it("keeps a path in rolearn as written so a checker can flag it", () => {
    const r = parseAwsAuth("- rolearn: arn:aws:iam::111122223333:role/aws-reserved/sso.amazonaws.com/AWSReservedSSO_X_1\n  username: x\n  groups: [g]");
    expect(r.entries[0]!.arn).toBe("arn:aws:iam::111122223333:role/aws-reserved/sso.amazonaws.com/AWSReservedSSO_X_1");
  });
});

describe("parseAwsAuth: malformed input is reported, never guessed", () => {
  it("lists lines it cannot read", () => {
    const r = parseAwsAuth(`- rolearn: arn:aws:iam::111122223333:role/a
  username a
  extra: nope
- username: orphan
`);
    expect(r.entries.map((e) => e.arn)).toEqual(["arn:aws:iam::111122223333:role/a"]);
    const reasons = r.problems.map((p) => p.reason).join("\n");
    expect(reasons).toContain("Not a `key: value` line");
    expect(reasons).toContain("`extra` is not read");
    expect(reasons).toContain("has no rolearn");
    expect(r.problems.find((p) => p.text === "username a")!.line).toBe(2);
  });

  it("reports a block that is not an aws-auth", () => {
    const r = parseAwsAuth("hello: world");
    expect(r.found).toBe(false);
    expect(r.entries).toEqual([]);
    expect(r.problems[0]!.reason).toContain("No `mapRoles`");
  });

  it("reports an inline mapRoles value it can't read", () => {
    const r = parseAwsAuth("data:\n  mapRoles: oops\n");
    expect(r.entries).toEqual([]);
    expect(r.problems[0]!.reason).toContain("not a `|` block");
  });

  it("empty input", () => {
    expect(parseAwsAuth("  ").format).toBe("empty");
  });
});
