import { describe, expect, it } from "vitest";
import { accessScope, associatePolicyCmd, awsAuthSnippet, createAccessEntryCmd, eksctlCmd, parseNamespaces, updateModeCmd } from "./commands.ts";
import { checkMapping, parseAccessEntries, type MappingInput } from "./mapping.ts";
import { eksAnchor } from "./render.ts";

const SESSION = "arn:aws:sts::111122223333:assumed-role/dev-role/jane";
const ROLE = "arn:aws:iam::111122223333:role/dev-role";

const base: MappingInput = {
  caller: SESSION,
  mode: "API_AND_CONFIG_MAP",
  cluster: "my-cluster",
  region: "",
  access: "view",
  namespaces: "",
  accessEntries: "",
  awsAuth: "",
};
const run = (o: Partial<MappingInput>) => checkMapping({ ...base, ...o });
const authFor = (arn: string, extra = "") => `- rolearn: ${arn}\n  username: dev\n  groups:\n    - devs\n${extra}`;
const titles = (r: ReturnType<typeof run>) => r.findings.map((f) => f.title);

describe("mode logic (N2, N7, N8, N3)", () => {
  it("CONFIG_MAP reads aws-auth only", () => {
    const r = run({ mode: "CONFIG_MAP", accessEntries: ROLE, awsAuth: authFor("arn:aws:iam::111122223333:role/other") });
    expect(r.sources.map((s) => [s.name, s.reads])).toEqual([
      ["Access entries", false],
      ["aws-auth", true],
    ]);
    expect(r.verdict.kind).toBe("missing");
    expect(titles(r)).toContain("Access entries are not read in CONFIG_MAP mode");
  });

  it("CONFIG_MAP maps through aws-auth", () => {
    expect(run({ mode: "CONFIG_MAP", awsAuth: authFor(ROLE) }).verdict.kind).toBe("mapped");
  });

  it("API reads access entries only, and aws-auth is ignored (N8)", () => {
    const r = run({ mode: "API", accessEntries: "arn:aws:iam::111122223333:role/other", awsAuth: authFor(ROLE) });
    expect(r.sources.map((s) => s.reads)).toEqual([true, false]);
    expect(r.verdict.kind).toBe("missing");
    const f = r.findings.find((x) => x.title === "aws-auth has no effect in API mode")!;
    expect(f.severity).toBe("error");
    expect(f.facts).toContain("N8");
  });

  it("API maps through an access entry", () => {
    expect(run({ mode: "API", accessEntries: ROLE }).verdict.kind).toBe("mapped");
  });

  it("API_AND_CONFIG_MAP: either source is enough, the access entry wins when both match (N7)", () => {
    expect(run({ accessEntries: ROLE }).verdict.kind).toBe("mapped");
    expect(run({ awsAuth: authFor(ROLE), accessEntries: "arn:aws:iam::111122223333:role/x" }).verdict.kind).toBe("mapped");
    const both = run({ accessEntries: ROLE, awsAuth: authFor(ROLE) });
    expect(both.findings.find((f) => f.title === "In both sources")?.facts).toEqual(["N7"]);
  });

  it("API_AND_CONFIG_MAP is 'can't tell' until every source it reads is pasted", () => {
    const r = run({ accessEntries: "arn:aws:iam::111122223333:role/x" });
    expect(r.verdict.kind).toBe("unknown");
    expect(r.verdict.text).toContain("`aws-auth` was not provided");
  });

  it("unknown mode checks both and says so (N3)", () => {
    const r = run({ mode: "unknown", accessEntries: ROLE });
    expect(r.sources.every((s) => s.reads)).toBe(true);
    expect(r.mode.text).toContain("not known");
    expect(r.mode.facts).toContain("N3");
    expect(r.verdict.kind).toBe("mapped");
  });

  it("a missing caller or no data never claims a result", () => {
    expect(run({ caller: "" }).verdict.kind).toBe("error");
    expect(run({}).verdict.kind).toBe("unknown");
  });
});

describe("matching", () => {
  it("a path on an access entry for a session caller is probably the same role (E3, E4)", () => {
    const r = run({ mode: "API", accessEntries: "arn:aws:iam::111122223333:role/team/dev-role" });
    expect(r.sources[0]!.match).toBe("path-hidden");
    expect(r.sources[0]!.inferred).toBe(true);
    expect(r.verdict.kind).toBe("mapped");
  });

  it("a real role with a different path is a different role", () => {
    const r = run({ caller: "arn:aws:iam::111122223333:role/a/dev-role", mode: "API", accessEntries: "arn:aws:iam::111122223333:role/b/dev-role" });
    expect(r.sources[0]!.match).toBe("path-differs");
    expect(r.verdict.kind).toBe("missing");
  });

  it("another account never matches", () => {
    expect(run({ mode: "API", accessEntries: "arn:aws:iam::999999999999:role/dev-role" }).verdict.kind).toBe("missing");
  });

  it("an IAM user matches its user ARN", () => {
    const r = run({ caller: "arn:aws:iam::111122223333:user/ops", mode: "API", accessEntries: "arn:aws:iam::111122223333:user/ops" });
    expect(r.verdict.kind).toBe("mapped");
  });
});

describe("trap detectors", () => {
  it("aws-auth rolearn with a path (C4, Q1)", () => {
    const r = run({ mode: "CONFIG_MAP", awsAuth: authFor("arn:aws:iam::111122223333:role/team/dev-role") });
    const f = r.findings.find((x) => x.title === "Path in an aws-auth rolearn")!;
    expect(f.severity).toBe("error");
    expect(f.facts).toEqual(expect.arrayContaining(["C4", "Q1"]));
    expect(f.message).toContain("arn:aws:iam::111122223333:role/dev-role");
    expect(r.verdict.kind).toBe("missing");
    expect(r.sources[1]!.match).toBe("path-differs");
  });

  it("SSO path in aws-auth is flagged and labelled Inferred (C5)", () => {
    const r = run({ mode: "CONFIG_MAP", awsAuth: authFor("arn:aws:iam::111122223333:role/aws-reserved/sso.amazonaws.com/AWSReservedSSO_Dev_abc") });
    const f = r.findings.find((x) => x.title === "Path in an aws-auth rolearn")!;
    expect(f.facts).toContain("C5");
    expect(f.inferred).toBe(true);
  });

  it("same role with a path in both systems (Q1)", () => {
    const r = run({ accessEntries: "arn:aws:iam::111122223333:role/team/dev-role", awsAuth: authFor("arn:aws:iam::111122223333:role/team/dev-role") });
    expect(titles(r)).toContain("Same role in both systems");
  });

  it("assumed-role ARN as an access entry principal (E2)", () => {
    const r = run({ mode: "API", accessEntries: SESSION });
    const f = r.findings.find((x) => x.title === "Session ARN used as an access entry")!;
    expect(f.facts).toContain("E2");
    expect(f.message).toContain(ROLE);
  });

  it("assumed-role ARN in aws-auth is flagged as Inferred (C6)", () => {
    const r = run({ mode: "CONFIG_MAP", awsAuth: authFor(SESSION) });
    expect(r.findings.find((x) => x.title === "Session ARN in aws-auth")?.inferred).toBe(true);
  });

  it("service-linked role as caller or entry (E5)", () => {
    const slr = "arn:aws:iam::111122223333:role/aws-service-role/eks.amazonaws.com/AWSServiceRoleForAmazonEKS";
    expect(titles(run({ caller: slr }))).toContain("Service-linked role");
    expect(run({ caller: slr }).fix).toBeUndefined();
    expect(titles(run({ mode: "API", accessEntries: slr }))).toContain("Service-linked role in an access entry");
  });

  it("{{SessionName}} in username or groups (C8)", () => {
    const r = run({ mode: "CONFIG_MAP", awsAuth: `- rolearn: ${ROLE}\n  username: "u:{{SessionName}}"\n  groups: [g]` });
    const f = r.findings.find((x) => x.title.startsWith("Caller-controlled"))!;
    expect(f.facts).toContain("C8");
    expect(f.severity).toBe("warning");
    expect(run({ mode: "CONFIG_MAP", awsAuth: `- rolearn: ${ROLE}\n  username: u\n  groups: ["{{SessionNameRaw}}"]` }).findings.some((x) => x.title.startsWith("Caller-controlled"))).toBe(true);
  });

  it("groups that are not system:masters need a binding EKS does not check (E10)", () => {
    const f = run({ mode: "CONFIG_MAP", awsAuth: authFor(ROLE) }).findings.find((x) => x.title === "Groups need a binding")!;
    expect(f.facts).toContain("E10");
    expect(f.message).toContain("`devs`");
  });

  it("system:masters needs no binding, and can't be copied to an access entry (E10, C9, E13)", () => {
    const r = run({ awsAuth: `- rolearn: ${ROLE}\n  username: dev\n  groups: [system:masters]` });
    expect(titles(r)).not.toContain("Groups need a binding");
    const f = r.findings.find((x) => x.title.startsWith("Can't be copied"))!;
    expect(f.facts).toEqual(expect.arrayContaining(["E10", "C9", "E13"]));
    expect(f.message).toContain("AmazonEKSClusterAdminPolicy");
  });

  it("an entry that logs in but grants nothing (P11)", () => {
    const r = run({ mode: "CONFIG_MAP", awsAuth: `- rolearn: ${ROLE}\n  username: dev` });
    const f = r.findings.find((x) => x.title === "Maps in, but grants nothing")!;
    expect(f.facts).toContain("P11");
    expect(f.inferred).toBe(true);
    const e = run({ mode: "API", accessEntries: ROLE });
    expect(e.findings.find((x) => x.title.startsWith("The entry exists"))?.facts).toContain("P11");
  });

  it("flags unreadable input instead of guessing", () => {
    const r = run({ mode: "CONFIG_MAP", awsAuth: "- rolearn: x\n  junk" });
    expect(r.problems.awsAuth.length).toBeGreaterThan(0);
    expect(titles(r)).toContain("Some of what you pasted could not be read");
  });
});

describe("access entry list", () => {
  it("reads list-access-entries JSON and plain lines", () => {
    expect(parseAccessEntries(`{"accessEntries":["${ROLE}"]}`).arns).toEqual([ROLE]);
    const l = parseAccessEntries(`"${ROLE}",\n- arn:aws:iam::111122223333:user/u\nnot an arn`);
    expect(l.arns).toHaveLength(2);
    expect(l.problems).toHaveLength(1);
    expect(parseAccessEntries("").provided).toBe(false);
    expect(parseAccessEntries('{"x":1}').problems).toHaveLength(1);
  });
});

describe("fix writer: commands match docs/eks-auth-facts.md exactly", () => {
  const code = (r: ReturnType<typeof run>) => r.fix!.items.filter((i) => i.code).map((i) => i.code!.code);

  it("E11 create-access-entry and P5 associate-access-policy, cluster scope", () => {
    const r = run({ mode: "API", cluster: "my-cluster" });
    expect(code(r)).toContain("aws eks create-access-entry --cluster-name my-cluster --principal-arn arn:aws:iam::111122223333:role/dev-role --type STANDARD");
    expect(code(r)).toContain(
      "aws eks associate-access-policy --cluster-name my-cluster --principal-arn arn:aws:iam::111122223333:role/dev-role --policy-arn arn:aws:eks::aws:cluster-access-policy/AmazonEKSViewPolicy --access-scope type=cluster",
    );
  });

  it("P5 namespace scope with two namespaces and the chosen policy (P2)", () => {
    const r = run({ mode: "API", access: "edit", namespaces: "my-namespace1, my-namespace2" });
    expect(code(r)).toContain(
      "aws eks associate-access-policy --cluster-name my-cluster --principal-arn arn:aws:iam::111122223333:role/dev-role --policy-arn arn:aws:eks::aws:cluster-access-policy/AmazonEKSEditPolicy --access-scope type=namespace,namespaces=my-namespace1,my-namespace2",
    );
  });

  it("each access choice maps to its policy; cluster admin is always cluster scope", () => {
    const cmd = (access: Parameters<typeof associatePolicyCmd>[2], ns: string[]) => associatePolicyCmd("c", "arn:aws:iam::111122223333:role/r", access, ns);
    expect(cmd("view", [])).toContain("cluster-access-policy/AmazonEKSViewPolicy --access-scope type=cluster");
    expect(cmd("admin", ["dev-*"])).toContain("cluster-access-policy/AmazonEKSAdminPolicy --access-scope type=namespace,namespaces=dev-*");
    expect(cmd("cluster-admin", ["dev"])).toContain("cluster-access-policy/AmazonEKSClusterAdminPolicy --access-scope type=cluster");
  });

  it("adds --region only when given", () => {
    expect(createAccessEntryCmd("c", "arn:aws:iam::111122223333:role/r", "us-east-1")).toBe(
      "aws eks create-access-entry --cluster-name c --principal-arn arn:aws:iam::111122223333:role/r --type STANDARD --region us-east-1",
    );
  });

  it("N5 mode change", () => {
    expect(updateModeCmd("my-cluster")).toBe("aws eks update-cluster-config --name my-cluster --access-config authenticationMode=API_AND_CONFIG_MAP");
  });

  it("CONFIG_MAP: switch the mode first, warn it can't be undone (N4, N5, B6), then the entry", () => {
    const r = run({ mode: "CONFIG_MAP" });
    const items = r.fix!.items;
    expect(items[0]!.code!.code).toBe("aws eks update-cluster-config --name my-cluster --access-config authenticationMode=API_AND_CONFIG_MAP");
    expect(items[0]!.text).toContain("can't be undone");
    expect(items[0]!.facts).toEqual(expect.arrayContaining(["N4", "N5", "B6"]));
    expect(items.some((i) => i.code?.code.includes("create-access-entry"))).toBe(true);
  });

  it("API mode never suggests aws-auth", () => {
    expect(code(run({ mode: "API" })).join("\n")).not.toContain("eksctl");
    expect(code(run({ mode: "API" })).join("\n")).not.toContain("mapRoles");
  });

  it("C3 and C12: aws-auth snippet and eksctl command, with no path", () => {
    const r = run({ mode: "API_AND_CONFIG_MAP", region: "us-east-1", access: "cluster-admin" });
    expect(code(r)).toContain("mapRoles: |\n  - rolearn: arn:aws:iam::111122223333:role/dev-role\n    username: dev-role\n    groups:\n      - system:masters");
    expect(code(r)).toContain(
      "eksctl create iamidentitymapping --cluster my-cluster --region us-east-1 --arn arn:aws:iam::111122223333:role/dev-role --username dev-role --group system:masters --no-duplicate-arns",
    );
  });

  it("aws-auth fix for an SSO role drops the path and the access entry fix looks the role up (C4, C5)", () => {
    const sso = "arn:aws:sts::111122223333:assumed-role/AWSReservedSSO_Dev_abc/jane";
    const r = run({ caller: sso });
    const c = code(r);
    expect(c[0]).toBe("aws iam get-role --role-name AWSReservedSSO_Dev_abc");
    expect(c.join("\n")).not.toContain("aws-reserved");
    expect(r.fix!.items[0]!.inferred).toBe(true);
  });

  it("a user is written to mapUsers with userarn", () => {
    expect(awsAuthSnippet("user", "arn:aws:iam::111122223333:user/ops", "ops", "g")).toBe("mapUsers: |\n  - userarn: arn:aws:iam::111122223333:user/ops\n    username: ops\n    groups:\n      - g");
    expect(eksctlCmd("c", "", "arn", "u", "g")).toContain("--region REGION");
  });

  it("no fix when the principal is already mapped; reminders when there is one (B1, B4, N10)", () => {
    expect(run({ mode: "API", accessEntries: ROLE }).fix).toBeUndefined();
    const r = run({ mode: "API" });
    expect(r.reminders.flatMap((x) => x.facts)).toEqual(expect.arrayContaining(["B1", "B4", "N10"]));
  });

  it("namespaces helper", () => {
    expect(parseNamespaces("a, b  a\nc")).toEqual(["a", "b", "c"]);
    expect(accessScope("view", ["a", "b"])).toBe("type=namespace,namespaces=a,b");
  });

  it("every fact ID the mapper cites has an explainer anchor", () => {
    const rs = [
      run({ mode: "CONFIG_MAP", awsAuth: authFor("arn:aws:iam::111122223333:role/x/dev-role", "") }),
      run({ mode: "API", accessEntries: SESSION, awsAuth: authFor(ROLE) }),
      run({ mode: "unknown", accessEntries: ROLE, awsAuth: `- rolearn: ${ROLE}\n  username: "{{SessionName}}"\n  groups: [system:masters]` }),
      run({ mode: "CONFIG_MAP" }),
      run({ caller: "arn:aws:sts::111122223333:assumed-role/AWSReservedSSO_A_b/j", mode: "unknown" }),
    ];
    for (const r of rs) {
      const ids = [
        ...r.findings.flatMap((f) => f.facts),
        ...r.sources.flatMap((s) => s.facts),
        ...r.mode.facts,
        ...(r.fix?.items.flatMap((i) => i.facts) ?? []),
        ...r.reminders.flatMap((x) => x.facts),
      ];
      for (const id of ids) expect(eksAnchor(id), id).toBeDefined();
    }
  });
});
