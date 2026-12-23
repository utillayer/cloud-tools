import { describe, expect, it } from "vitest";
import { classifyError, parseForbidden } from "./classify.ts";
import { eksAnchor, renderDecode } from "./render.ts";

const facts = (text: string) => classifyError(text).steps.flatMap((s) => s.facts);

describe("classifyError: 401 class (M1, M6, Q7)", () => {
  it.each([
    "error: You must be logged in to the server (Unauthorized)",
    "the server has asked for the client to provide credentials",
    "couldn't get current server API group list: the server has asked for the client to provide credentials",
    "E1223 memcache.go:265] couldn't get current server API group list: Unauthorized",
    'error: the server doesn\'t have a resource type "svc"',
  ])("%s", (text) => {
    const c = classifyError(text);
    expect(c.kind).toBe("unauthorized");
    expect(c.status).toBe("401");
    expect(c.inferred).toBe(true);
    expect(facts(text)).toEqual(expect.arrayContaining(["T6", "M2", "B1", "B4"]));
  });

  it("starts with who you are, then the mappings", () => {
    const steps = classifyError("You must be logged in to the server (Unauthorized)").steps;
    expect(steps[0]!.text).toContain("aws sts get-caller-identity");
    expect(steps[1]!.facts).toContain("M2");
  });
});

describe("classifyError: 403 class (M4, M5)", () => {
  it("parses user, verb, resource, group and namespace", () => {
    const c = classifyError(
      'Error from server (Forbidden): pods is forbidden: User "arn:aws:sts::111122223333:assumed-role/dev/jane" cannot list resource "pods" in API group "" in the namespace "payments"',
    );
    expect(c.kind).toBe("forbidden");
    expect(c.status).toBe("403");
    expect(c.forbidden).toEqual({
      user: "arn:aws:sts::111122223333:assumed-role/dev/jane",
      verb: "list",
      resource: "pods",
      group: "",
      namespace: "payments",
    });
    expect(c.steps.flatMap((s) => s.facts)).toEqual(expect.arrayContaining(["P5", "P8", "P11"]));
  });

  it("parses a cluster-scoped request with an API group", () => {
    const f = parseForbidden('User "bob" cannot get resource "deployments" in API group "apps" at the cluster scope');
    expect(f).toEqual({ user: "bob", verb: "get", resource: "deployments", group: "apps", namespace: "cluster" });
  });

  it("parses a subresource and no group", () => {
    const f = parseForbidden('User "bob" cannot create resource "pods/exec" in the namespace "x"');
    expect(f.resource).toBe("pods/exec");
    expect(f.group).toBeUndefined();
  });

  it("a Forbidden is never treated as Unauthorized even if both words appear", () => {
    expect(classifyError('Error from server (Forbidden): User "x" cannot list resource "pods" Unauthorized').kind).toBe("forbidden");
  });
});

describe("classifyError: token, kubeconfig, IAM, others", () => {
  it.each([
    "could not get token: AccessDenied: Access denied",
    "Unable to connect to the server: getting credentials: exec: executable aws failed with exit code 255",
    "The security token included in the request is expired",
    "Unable to locate credentials. You can configure credentials by running aws configure.",
  ])("token: %s", (text) => {
    const c = classifyError(text);
    expect(c.kind).toBe("token");
    expect(c.steps[0]!.text).toContain("aws sts get-caller-identity");
    expect(c.steps.flatMap((s) => s.facts)).toEqual(expect.arrayContaining(["T5"]));
  });

  it("v1alpha1 kubeconfig", () => {
    const c = classifyError('error: exec plugin: invalid apiVersion "client.authentication.k8s.io/v1alpha1"');
    expect(c.kind).toBe("kubeconfig-version");
    expect(c.apiVersion).toBe("client.authentication.k8s.io/v1alpha1");
    expect(c.inferred).toBe(true);
    expect(c.steps.map((s) => s.text).join(" ")).toContain("aws eks update-kubeconfig");
    expect(c.steps.flatMap((s) => s.facts)).toEqual(expect.arrayContaining(["M7", "T12"]));
  });

  it("DescribeCluster AccessDeniedException extracts ARN, cluster and Region", () => {
    const c = classifyError(
      "An error occurred (AccessDeniedException) when calling the DescribeCluster operation: User: arn:aws:iam::111122223333:user/user_name is not authorized to perform: eks:DescribeCluster on resource: arn:aws:eks:us-west-2:111122223333:cluster/my-cluster",
    );
    expect(c.kind).toBe("describe-cluster");
    expect(c.describe).toEqual({ principal: "arn:aws:iam::111122223333:user/user_name", cluster: "my-cluster", region: "us-west-2" });
    expect(c.steps[0]!.text).toContain("eks:DescribeCluster");
    expect(c.steps[0]!.facts).toEqual(["M8"]);
  });

  it("aws-auth not found", () => {
    const c = classifyError('Error from server (NotFound): configmaps "aws-auth" not found');
    expect(c.kind).toBe("aws-auth-missing");
    expect(c.steps.flatMap((s) => s.facts)).toContain("C13");
  });

  it("network errors are not auth errors, and labelled Inferred", () => {
    const c = classifyError("Unable to connect to the server: dial tcp 10.0.0.1:443: i/o timeout");
    expect(c.kind).toBe("network");
    expect(c.title).toBe("Not an auth error");
    expect(c.inferred).toBe(true);
  });

  it("anything else gets the checklist", () => {
    const c = classifyError("something odd happened");
    expect(c.kind).toBe("unknown");
    expect(c.checklist).toBe(true);
    expect(c.steps.length).toBeGreaterThan(3);
  });

  it("empty input", () => {
    expect(classifyError("   ").kind).toBe("empty");
  });
});

describe("rendering", () => {
  it("every fact ID cited by any step has an explainer anchor", () => {
    const samples = [
      "You must be logged in to the server (Unauthorized)",
      'Error from server (Forbidden): User "x" cannot list resource "pods" in API group "" at the cluster scope',
      "could not get token: AccessDenied",
      'invalid apiVersion "client.authentication.k8s.io/v1alpha1"',
      "AccessDeniedException DescribeCluster eks:DescribeCluster",
      'configmaps "aws-auth" not found',
      "dial tcp i/o timeout",
      "???",
    ];
    for (const s of samples) for (const id of facts(s)) expect(eksAnchor(id), `${id} in ${s}`).toBeDefined();
  });

  it("labels inferred meanings and shows the Forbidden parts", () => {
    const html = renderDecode('Error from server (Forbidden): User "bob" cannot list resource "pods" in API group "" in the namespace "dev"');
    expect(html).toContain("Inferred");
    expect(html).toContain("Username Kubernetes sees");
    expect(html).toContain("Namespace dev");
    expect(html).toContain("(core group, empty)");
  });

  it("escapes pasted text", () => {
    const html = renderDecode('Error from server (Forbidden): User "<img src=x>" cannot list resource "pods"');
    expect(html).not.toContain("<img");
  });
});
