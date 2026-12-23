// Fix command writer. Every command here is the form shown in docs/eks-auth-facts.md.
// Facts: E11 (create-access-entry), P2 and P5 (policy and scope), N5 (mode change),
// C3 (aws-auth fields), C9 (system:masters), C12 (eksctl), C5 (aws iam get-role).

export type Access = "view" | "edit" | "admin" | "cluster-admin";

export const ACCESS_LABEL: Record<Access, string> = {
  view: "View (read most resources)",
  edit: "Edit (change most resources)",
  admin: "Admin (admin in a namespace, including roles and bindings)",
  "cluster-admin": "Cluster admin (everything)",
};

/** Policy names from P2. */
export const POLICY_NAME: Record<Access, string> = {
  view: "AmazonEKSViewPolicy",
  edit: "AmazonEKSEditPolicy",
  admin: "AmazonEKSAdminPolicy",
  "cluster-admin": "AmazonEKSClusterAdminPolicy",
};

export const policyArn = (access: Access): string => `arn:aws:eks::aws:cluster-access-policy/${POLICY_NAME[access]}`;

export const DEFAULT_CLUSTER = "my-cluster";

/** Splits "dev, test-*" into namespaces. Wildcards are allowed (P6). */
export function parseNamespaces(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean))];
}

/** `type=cluster`, or `type=namespace,namespaces=a,b` (P5). Cluster admin is always cluster scope. */
export function accessScope(access: Access, namespaces: string[]): string {
  if (access === "cluster-admin" || namespaces.length === 0) return "type=cluster";
  return `type=namespace,namespaces=${namespaces.join(",")}`;
}

const regionFlag = (region: string) => (region ? ` --region ${region}` : "");

export function createAccessEntryCmd(cluster: string, principalArn: string, region = ""): string {
  return `aws eks create-access-entry --cluster-name ${cluster} --principal-arn ${principalArn} --type STANDARD${regionFlag(region)}`;
}

export function associatePolicyCmd(cluster: string, principalArn: string, access: Access, namespaces: string[], region = ""): string {
  return `aws eks associate-access-policy --cluster-name ${cluster} --principal-arn ${principalArn} --policy-arn ${policyArn(access)} --access-scope ${accessScope(access, namespaces)}${regionFlag(region)}`;
}

export function updateModeCmd(cluster: string, region = ""): string {
  return `aws eks update-cluster-config --name ${cluster} --access-config authenticationMode=API_AND_CONFIG_MAP${regionFlag(region)}`;
}

export function listAssociatedCmd(cluster: string, principalArn: string, region = ""): string {
  return `aws eks list-associated-access-policies --cluster-name ${cluster} --principal-arn ${principalArn}${regionFlag(region)}`;
}

export function getRoleCmd(roleName: string): string {
  return `aws iam get-role --role-name ${roleName}`;
}

/** Group written into the aws-auth snippet. Policies can't attach to aws-auth entries (E13), so groups carry the access. */
export function authGroup(access: Access): string {
  return access === "cluster-admin" ? "system:masters" : access === "admin" ? "k8s-admins" : access === "edit" ? "k8s-editors" : "k8s-viewers";
}

export function awsAuthSnippet(kind: "role" | "user", arn: string, username: string, group: string): string {
  const [section, key] = kind === "user" ? ["mapUsers", "userarn"] : ["mapRoles", "rolearn"];
  return `${section}: |\n  - ${key}: ${arn}\n    username: ${username}\n    groups:\n      - ${group}`;
}

export function eksctlCmd(cluster: string, region: string, arn: string, username: string, group: string): string {
  return `eksctl create iamidentitymapping --cluster ${cluster} --region ${region || "REGION"} --arn ${arn} --username ${username} --group ${group} --no-duplicate-arns`;
}
