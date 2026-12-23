# EKS "You must be logged in to the server (Unauthorized)": facts the tool relies on

Checked on 2026-12-23 against AWS documentation only (plus kubernetes.io and the aws-iam-authenticator README). Every rule the tool applies must trace to a line here, and every line here to a source. Each fact has an ID in brackets; the code cites these IDs. Lines marked **Inferred** are not stated by AWS or Kubernetes on a page I read (or were not re-read for this file); the tool labels its output the same way. When AWS changes something, update this file first.

Sources:
- S1: EKS User Guide, "Troubleshoot problems with Amazon EKS clusters and nodes" (`troubleshooting.html`)
- S2: EKS User Guide, "Grant IAM users access to Kubernetes with EKS access entries" (`access-entries.html`)
- S3: EKS User Guide, "Change authentication mode to use access entries" (`setting-up-access-entries.html`)
- S4: EKS User Guide, "Create access entries" (`creating-access-entries.html`)
- S5: EKS User Guide, "Associate access policies with access entries" (`access-policies.html`)
- S6: EKS User Guide, "Review access policy permissions" (`access-policy-permissions.html`)
- S7: EKS User Guide, "Grant IAM users access to Kubernetes with a ConfigMap" (`auth-configmap.html`)
- S8: EKS User Guide, "Migrating existing aws-auth ConfigMap entries to access entries" (`migrating-access-entries.html`)
- S9: EKS User Guide, "Grant IAM users and roles access to Kubernetes APIs" (`grant-k8s-access.html`)
- S10: EKS User Guide, "Connect kubectl to an EKS cluster by creating a kubeconfig file" (`create-kubeconfig.html`)
- S11: EKS User Guide, "Troubleshooting IAM" (`security-iam-troubleshoot.html`)
- S12: EKS API Reference, CreateAccessEntry (`API_CreateAccessEntry.html`)
- S13: EKS API Reference, CreateAccessConfigRequest (`API_CreateAccessConfigRequest.html`)
- S14: EKS API Reference, AccessConfigResponse (`API_AccessConfigResponse.html`)
- S15: AWS CLI reference, `aws eks create-cluster` (`reference/eks/create-cluster.html`)
- S16: AWS CLI reference, `aws eks get-token` (`reference/eks/get-token.html`)
- S17: AWS CLI reference, `aws eks update-kubeconfig` (`reference/eks/update-kubeconfig.html`)
- S18: AWS CLI reference, `aws sts get-caller-identity` (`reference/sts/get-caller-identity.html`)
- S19: IAM User Guide, "IAM identifiers" (`reference_identifiers.html`)
- S20: IAM Identity Center User Guide, "Using service-linked roles for IAM Identity Center" (`using-service-linked-roles.html`)
- S21: aws-iam-authenticator README, GitHub (`kubernetes-sigs/aws-iam-authenticator`)
- S22: Kubernetes docs, "Authenticating" (`reference/access-authn-authz/authentication/`)
- S23: Kubernetes docs, "Controlling Access to the Kubernetes API" (`reference/access-authn-authz/controlling-access/`)
- S24: Kubernetes docs, "Authorization" (`reference/access-authn-authz/authorization/`)
- S25: EKS User Guide, "IAM roles for service accounts" (`iam-roles-for-service-accounts.html`)
- S26: EKS User Guide, "Learn how EKS Pod Identity grants pods access to AWS services" (`pod-identities.html`)

URLs are in the Sources section at the end.

## Error message shapes (S1, S11, S22, S23, S24)

- [M1] S1 lists these `kubectl` errors under "Unauthorized or access denied (`kubectl`)": `could not get token: AccessDenied: Access denied`, `error: You must be logged in to the server (Unauthorized)`, and `error: the server doesn't have a resource type "svc"`. S1 says they mean either `kubectl` is not configured properly for EKS, or the IAM principal's credentials don't map to a Kubernetes username with enough permissions.
- [M2] S1 gives three causes: (a) the cluster was created with one IAM principal and `kubectl` uses a different one; (b) on a cluster that supports access entries, no access entry exists for the principal, or it has no Kubernetes group names, or no proper access policy; (c) on a cluster that does not support access entries, no `aws-auth` entry for the principal, or it is not mapped to groups bound to a `Role` or `ClusterRole` with the needed permissions.
- [M3] Kubernetes: a request that cannot be authenticated is rejected with HTTP status code 401 (S23). Authentication comes before authorization (S24). So `Unauthorized` (401) is an identity problem: the API server did not accept who you are. **Inferred**: the kubectl text `You must be logged in to the server (Unauthorized)` is kubectl's rendering of that 401; the exact wording is quoted on the EKS page in [M1] but the mapping to 401 is not stated on a page I read.
- [M4] Kubernetes: when every authorizer has no opinion or denies, the API server answers HTTP 403 (Forbidden). Access is denied by default (S24). So a 403 means authentication worked and RBAC (or an EKS access policy) did not allow the action.
- [M5] **Inferred**: the `Error from server (Forbidden): ... User "..." cannot list resource "..." in API group "..." at the cluster scope` shape is the kubectl rendering of that 403. The docs I read do not quote this exact sentence. The tool should say "you are logged in, but not allowed" and show the username in the message as the identity Kubernetes sees.
- [M6] **Inferred**: `the server has asked for the client to provide credentials` and `couldn't get current server API group list: ... Unauthorized` are kubectl wordings of the same 401 case. Neither string appears on any docs page I read. The tool should treat them as the same class as [M1] and label that mapping as inferred.
- [M7] **Inferred**: `exec plugin: invalid apiVersion "client.authentication.k8s.io/v1alpha1"` is a kubeconfig problem, not an EKS permission problem. Facts I did read: the Kubernetes docs list only `client.authentication.k8s.io/v1` and `client.authentication.k8s.io/v1beta1` as supported (S22), and the CLI reference shows the generated kubeconfig uses `client.authentication.k8s.io/v1beta1` (S17). Neither page mentions `v1alpha1` or when it was removed. The fix the tool suggests (regenerate with `aws eks update-kubeconfig`, update the AWS CLI) is **Inferred** from those two facts.
- [M8] The `AccessDeniedException` on DescribeCluster looks like this on S11: `An error occurred (AccessDeniedException) when calling the DescribeCluster operation: User: arn:aws:iam::111122223333:user/user_name is not authorized to perform: eks:DescribeCluster on resource: arn:aws:eks:region:111122223333:cluster/my-cluster`. S11 says the credentials lack permission to make that API call. S10 lists `eks:DescribeCluster` as the permission needed to run `aws eks update-kubeconfig`. This is an IAM problem, separate from Kubernetes authentication.
- [M9] The EKS console error `Your current user or role does not have access to Kubernetes objects on this EKS cluster` (S11) is about the console principal, not `kubectl`. Out of scope, but the same fix family (access entry or `aws-auth`).
- [M10] **Inferred**: `Unable to connect to the server: dial tcp ... i/o timeout` and similar network errors are not authentication errors. The docs I read tie endpoint reachability to cluster endpoint settings, not to these error strings. The tool should say "not an auth error" only if the pasted text has no 401 or 403 wording.

## Authentication modes (S3, S9, S13, S14, S15, S8, S2)

- [N1] A cluster has one authentication mode with three values: `CONFIG_MAP`, `API_AND_CONFIG_MAP`, `API` (S9, S13, S14).
- [N2] `CONFIG_MAP` uses only the `aws-auth` ConfigMap. `API_AND_CONFIG_MAP` uses both access entries and the ConfigMap, each storing separate entries: adding an access entry from the CLI does not update `aws-auth`. `API` uses only access entries (S9).
- [N3] Default for new clusters: if the cluster is created with the EKS API, AWS SDKs or CloudFormation, the default is `CONFIG_MAP`. If created in the AWS Management Console, the default is `API_AND_CONFIG_MAP` (S13, S15). **Not verified**: whether other tools (Terraform, eksctl) set a different default; the tool should read the mode from the user, not assume it.
- [N4] Direction of change (S9, S3): once the access entry method is enabled, it cannot be disabled. If the ConfigMap method is not enabled at creation, it cannot be enabled later. S3 says you can't change the mode back to a mode that removes the EKS API and access entries. So the allowed path is `CONFIG_MAP` to `API_AND_CONFIG_MAP` to `API`. **Inferred**: `API_AND_CONFIG_MAP` back to `CONFIG_MAP` is not allowed, from the "cannot be disabled" wording; no page lists the transition table.
- [N5] Command to change the mode: `aws eks update-cluster-config --name my-cluster --access-config authenticationMode=API_AND_CONFIG_MAP` (use `API` to disable the ConfigMap method permanently). The cluster goes to `UPDATING` and then back to `Active` (S3).
- [N6] Access entries need a minimum platform version: Kubernetes `1.28` needs `eks.6`, `1.29` needs `eks.1`, `1.30` needs `eks.2`; versions not listed support it on all platform versions (S3).
- [N7] If the same IAM role is in both an access entry and `aws-auth` in `API_AND_CONFIG_MAP` mode, the role uses the access entry's mapping. Access entries take precedence over ConfigMap entries for the same principal (S8). Note: S8 spells the mode `API_AND_CONFIGMAP` once; every other page and the API reference spell it `API_AND_CONFIG_MAP`. Treat the underscore spelling as correct.
- [N8] In `API` mode, `aws-auth` is never consulted for identity resolution (S6, note under AmazonEKSLoadBalancingClusterPolicy). So an `aws-auth` entry has no effect there.
- [N9] The IAM authentication method cannot be disabled; OIDC is optional and extra (S9). A user from an external OIDC provider is a different path from this tool's scope.
- [N10] Access entry creates and updates are eventually consistent and may take several seconds to take effect (S4).
- [N11] The current mode can be read from the cluster: `authenticationMode` in the `accessConfig` of the cluster description (S14). **Inferred**: the CLI path is `aws eks describe-cluster --name NAME --query cluster.accessConfig`; the response shape is in S14 but the exact command line was not on the pages I read. Do not ask the user to run it unless labeled.

## Access entries (S2, S4, S5, S12, S8)

- [E1] An access entry holds one IAM principal ARN. One principal can't be in more than one access entry. The ARN can't be changed after creation (S4, S12).
- [E2] The principal is an IAM role or IAM user ARN (S4: "IAM role or user"). The API says you can't use the STS session principal with access entries because it is a temporary principal for each session (S12). So an assumed-role ARN such as `arn:aws:sts::111122223333:assumed-role/my-role/session` is not valid; use `arn:aws:iam::111122223333:role/my-role`.
- [E3] STS assumed-role ARN shape: `arn:aws:sts::ACCOUNT:assumed-role/ROLE-NAME/ROLE-SESSION-NAME` (S19). The example in S19 has the role name only, no path. To get the role ARN to use, take the account and the role name from the assumed-role ARN and build `arn:aws:iam::ACCOUNT:role/ROLE-NAME`. **Inferred**: if the real role has a path, the assumed-role ARN does not show it, so the user must look up the true role ARN (for example in the IAM console) before building an access entry. S19 shows paths on role ARNs but I did not read a sentence saying the assumed-role ARN drops them; S4's generated-username note supports it (see [E9]).
- [E4] A role ARN in an access entry can include a path (S4). Example from S4: `arn:aws:iam::<111122223333>:role/<development/apps/my-role>` or `.../role/<my-role>`. ARNs in `aws-auth` entries can't include a path (S4, S7, S11). This is a difference between the two systems.
- [E5] Access entries do not support service-linked roles. The ARN format `arn:aws:iam::*:role/aws-service-role/*` is not allowed (S4).
- [E6] For types other than `STANDARD`, the ARN must be in the cluster's own account. For `STANDARD`, it can be in the same or another account (S4). Valid `type` values: `STANDARD`, `FARGATE_LINUX`, `EC2_LINUX`, `EC2_WINDOWS`, `EC2`, `HYBRID_LINUX`, `HYPERPOD_LINUX`. If no type is given, it is `STANDARD`. The type can't change after creation (S4, S12). Node types accept only IAM roles (S12).
- [E7] If a principal is deleted and recreated with the same ARN, the access entry stops working, because EKS stores the `roleID` or `userID` (visible with `aws sts get-caller-identity`), and the recreated principal has a different one. Delete and recreate the access entry (S4).
- [E8] `username` (S4): only for `STANDARD`. If left empty, EKS sets it. Own value can't start with `system:`, `eks:`, `aws:`, `amazon:` or `iam:`. If a username includes `{{SessionName}}` or `{{SessionNameRaw}}`, it must have a colon before the variable (`:john{{SessionName}}` is valid, `john{{SessionName}}` is not). `@` becomes `-` in `{{SessionName}}`; `{{SessionNameRaw}}` keeps special characters. The username can be changed after creation.
- [E9] Auto-generated username (S4): for a user, the user ARN. For a role of type `STANDARD`, `arn:aws:sts::ACCOUNT:assumed-role/ROLE/{{SessionName}}`, and if the role ARN had a path, EKS removes it in the generated username. For `EC2_LINUX` and `EC2_WINDOWS`: `system:node:{{EC2PrivateDNSName}}`. For `EC2`, `FARGATE_LINUX` and `HYBRID_LINUX`: `system:node:{{SessionName}}`.
- [E10] `kubernetesGroups` (S4, S12): each value is the `name` of a `kind: Group` subject in a `RoleBinding` or `ClusterRoleBinding`. EKS does not check that any binding exists, so a group with no binding gives the principal no permissions and no error. Not allowed with `EC2_LINUX` or `EC2_WINDOWS` (S4, S12). Group names starting with `system:`, `amazon:`, `aws:`, `eks:` or `iam:` are not accepted (S8). S4 states the prefix rule only for usernames; S8 states it for both usernames and group names. Treat the group rule as supported by S8 only.
- [E11] CLI to create an access entry for a normal user or role: `aws eks create-access-entry --cluster-name my-cluster --principal-arn arn:aws:iam::111122223333:role/my-role --type STANDARD` (S4 shows the form with `--username` and `--kubernetes-groups`). The caller needs `iam:PassRole` only when creating `EC2_LINUX` or `EC2_WINDOWS` entries (S4).
- [E12] Entries for IAM roles used by managed node groups or Fargate profiles are created by EKS (in `aws-auth` when access entries are unavailable). Don't create them by hand and don't remove the `aws-auth` ones before equivalent access entries exist (S4, S8).
- [E13] Migration (S8): access policies can't be attached to `aws-auth` entries; only to access entries. For an `aws-auth` entry with group `system:masters`, create a `STANDARD` access entry with no Kubernetes groups and associate `AmazonEKSClusterAdminPolicy` at cluster scope. For `system:node:` usernames, use type `EC2_LINUX` or `EC2_WINDOWS`.
- [E14] Entries added to `aws-auth` before access entries were enabled are not copied automatically. Only the original cluster creator's access entry is created when access entries are enabled on an older cluster (S2).

## Access policies (S5, S6)

- [P1] Access policies can be associated only to access entries of type `STANDARD`. They contain Kubernetes permissions, not IAM permissions. AWS maintains them; you can't edit or create your own (S5, S6). If none fits, use `kubernetesGroups` plus your own RBAC.
- [P2] Policy ARNs have the form `arn:aws:eks::aws:cluster-access-policy/NAME` (S6). Customer-usable policies listed in S6: `AmazonEKSClusterAdminPolicy` (all verbs on all resources and non-resource URLs), `AmazonEKSAdminPolicy` (most resources, typically namespace-scoped, includes `rolebindings` and `roles`), `AmazonEKSEditPolicy` (edit most resources), `AmazonEKSViewPolicy` (view most resources), `AmazonEKSAdminViewPolicy` (get, list, watch on all resources, includes Secrets), `AmazonEKSSecretAdminPolicy`, `AmazonEKSSecretReaderPolicy`. S6 says their permissions are similar to the Kubernetes user-facing ClusterRoles (`cluster-admin`, `admin`, `edit`, `view`); it does not say they are identical.
- [P3] Some policies are marked "designated for AWS service-linked roles only and cannot be used with customer-managed roles": `AmazonEKSPodIdentityPolicy`, `AmazonEKSBlockStoragePolicy`, `AmazonEKSComputePolicy`, `AmazonEKSBlockStorageClusterPolicy`, `AmazonEKSComputeClusterPolicy`, `AmazonEKSHybridPolicy`, `AmazonEKSClusterInsightsPolicy` (S6). Others in S6 are for Auto Mode, backup and capabilities; the tool should recommend only those in [P2].
- [P4] `aws eks list-access-policies` lists the available policies (S5, S6).
- [P5] Associate a policy: `aws eks associate-access-policy --cluster-name my-cluster --principal-arn arn:aws:iam::111122223333:role/my-role --policy-arn arn:aws:eks::aws:cluster-access-policy/AmazonEKSViewPolicy --access-scope type=cluster` (S5). Namespace scope: `--access-scope type=namespace,namespaces=my-namespace1,my-namespace2`. Run the command again to change the scope. Disassociate with `aws eks disassociate-access-policy` (same flags without scope). List with `aws eks list-associated-access-policies --cluster-name ... --principal-arn ...`.
- [P6] Scope: `cluster` covers all namespaces; `namespace` lists namespaces and allows `*` wildcards such as `dev-*`. EKS does not check that the namespaces exist or are spelled right (S5). One policy can be associated to an entry only once; several policies add up (S5).
- [P7] Permissions from several sources add up: access policies plus any Role or ClusterRole bound to the entry's group names (S5).
- [P8] `kubectl auth can-i --list` does not show permissions that come from access policies (S5). A user who sees an empty list is not necessarily denied.
- [P9] If you impersonate a user or group (`kubectl --as ...`), you force Kubernetes RBAC and the access policies do not apply (S5).
- [P10] A principal whose permissions come only from access policies can't create or update `Role`, `ClusterRole`, `RoleBinding` or `ClusterRoleBinding` objects that grant those permissions, unless the policy includes `escalate` and `bind` (`AmazonEKSClusterAdminPolicy` and `AWSBackupFullAccessPolicyForRestore` do) (S5).
- [P11] An access entry with no policy and no groups still authenticates. **Inferred** from [E10] and the Kubernetes default `system:authenticated` group behavior: the user gets only API discovery permissions. S4 says an IAM user with no groups and no policy has only "the permissions in the Kubernetes API discovery roles". So the result is `Unauthorized` fixed but `Forbidden` on real work.

## aws-auth ConfigMap (S7, S11, S1, S20, S21)

- [C1] The authenticator that reads `aws-auth` is the AWS IAM Authenticator for Kubernetes, running on the EKS control plane (S7, S9). `aws-auth` is deprecated in favor of access entries (S7).
- [C2] The ConfigMap is `aws-auth` in namespace `kube-system`. Roles go under `data.mapRoles`, users under `data.mapUsers`. IAM groups can't be added; an IAM group is not a principal (S7).
- [C3] Fields for a `mapRoles` entry: `rolearn`, `username`, `groups`. For `mapUsers`: `userarn`, `username`, `groups` (S7). `groups` is a list of Kubernetes group names (a default group or one named in a binding).
- [C4] `rolearn` can't include a path. Use `arn:aws:iam::111122223333:role/role-name`, not `.../role/my-team/developers/role-name` (S7, S11, S1). Both the Troubleshooting IAM page and the ConfigMap page say this. In S1 (nodes) the wording is "can't include a path other than `/`".
- [C5] IAM Identity Center roles have names starting with `AWSReservedSSO_` and live on the path `/aws-reserved/sso.amazonaws.com/` (S20, the service-linked role page: "roles on the path `/aws-reserved/sso.amazonaws.com/` and with the name prefix `AWSReservedSSO_`"). No EKS page I read names SSO roles. **Inferred**: combining [C4] and [C5], an `aws-auth` entry for an SSO role must drop the path: `arn:aws:iam::111122223333:role/AWSReservedSSO_PermissionSet_abcdef1234567890`, not `.../role/aws-reserved/sso.amazonaws.com/AWSReservedSSO_...`. In an access entry, [E4] says the path is allowed, but **Inferred**: whether the access entry wants the path for an SSO role was not tested; the safest advice is to copy the ARN from the IAM console or `aws iam get-role`.
- [C6] How an assumed-role ARN maps to the `aws-auth` role ARN: S19 shows `arn:aws:sts::ACCOUNT:assumed-role/ROLE-NAME/SESSION` and the IAM ARN form `arn:aws:iam::ACCOUNT:role/ROLE-NAME-WITH-PATH`. The `aws-auth` entry takes the IAM role form without path ([C4]). **Inferred**: so the tool converts `sts` assumed-role to `iam` role by account and role name. The authenticator README does not describe this mapping (it only notes that federated sessions carry a `role id` and a caller-chosen name).
- [C7] `username` and `groups` support template variables replaced at authentication time: `{{AccountID}}`, `{{SessionName}}` (`@` becomes `-`), `{{SessionNameRaw}}`, `{{AccessKeyID}}`, `{{EC2PrivateDNSName}}` (needs a valid EC2 instance ID as session name and makes an `ec2:DescribeInstances` call) (S7; S21 lists the first three).
- [C8] Security note on [C7]: `{{SessionName}}` and `{{SessionNameRaw}}` are caller-controlled when a role is assumed. In `username` they let a caller pick any username not matching a reserved prefix (`system:`, `eks:`, `aws:`, `amazon:`, `iam:`). In `groups` they let a caller pick groups. Only use them if you trust every principal that can assume the role (S7).
- [C9] `system:masters` is a default Kubernetes group with cluster admin rights. The S7 example maps an IAM user to `system:masters`. Access entries don't accept `system:` group names ([E10]), so migrate with `AmazonEKSClusterAdminPolicy` ([E13]).
- [C10] A badly formatted `aws-auth` can cause you to lose access to the cluster (S7: "An improperly formatted `aws-auth` `ConfigMap` can cause you to lose access to your cluster"). The tool should say what S7 says and no more. **Inferred**: whether a bad entry blocks only that entry or all entries is not stated on a page I read. The tool must not claim either.
- [C11] The default `aws-auth` on a cluster with only a node role has just the node role in `mapRoles` with groups `system:bootstrappers` and `system:nodes` and username `system:node:{{EC2PrivateDNSName}}` (S7 example). Read it with `kubectl describe -n kube-system configmap/aws-auth` (S7); that command needs working access, so a locked-out user can't run it.
- [C12] `eksctl get iamidentitymapping --cluster NAME` lists mappings; `eksctl create iamidentitymapping --cluster NAME --region REGION --arn ARN --username NAME --group GROUP --no-duplicate-arns` adds one (S7, S1). S7 recommends `eksctl` or another tool over hand editing.
- [C13] If the ConfigMap is missing, the error is `Error from server (NotFound): configmaps "aws-auth" not found` and S7 gives a stock ConfigMap to apply (S7).

## The cluster creator (S7, S2, S13, S14, S9, S17)

- [B1] On clusters using the ConfigMap method, the IAM principal that creates the cluster is automatically granted `system:masters` in the cluster's RBAC configuration on the control plane. It does not appear in `aws-auth` or any visible configuration; keep track of who created the cluster (S7). Other users can't manage or remove that entry (S9).
- [B2] `bootstrapClusterCreatorAdminPermissions` is a cluster creation setting: whether the creator IAM principal is set as a cluster admin access entry at creation. Default `true` (S13, S15). `AccessConfigResponse` returns it too (S14). **Inferred**: with `false`, nobody has automatic admin; the docs say only that the creator isn't set as an admin access entry.
- [B3] On clusters created before access entries existed, enabling access entries makes EKS create an access entry for the original creator that reflects the pre-existing admin permissions (S2).
- [B4] If the creator assumed an IAM role to create the cluster, you must assume that same role to connect the first time: `aws eks update-kubeconfig --name NAME --role-arn ROLE_ARN` (S17, `--role-arn`). The principal "in your default AWS CLI or SDK credential chain" is used otherwise (S10, S17).
- [B5] **Inferred**: when the creator was an assumed role, the principal that got admin is the underlying IAM role, so the fix is to use that role (not the session). The pages say "assume that role" ([B4]) but don't say the entry is keyed by the role.
- [B6] Recovery from lockout (S2): access entries let you restore access through the EKS API without Kubernetes API access ("Misconfiguration Recovery"). This works only if the mode includes the EKS API ([N4]). On a `CONFIG_MAP`-only cluster, the first step is `update-cluster-config` to `API_AND_CONFIG_MAP`, which needs the caller to hold the `eks:UpdateClusterConfig` permission. **Inferred**: that permission name follows the API action; I did not read it on a page.

## The token and the identity (S10, S16, S17, S18, S21, S22)

- [T1] EKS uses `aws eks get-token` with `kubectl` for authentication. By default the AWS CLI uses the same credentials that `aws sts get-caller-identity` returns (S10).
- [T2] `aws eks get-token --cluster-name NAME` returns a JSON `ExecCredential` with `apiVersion` `client.authentication.k8s.io/v1beta1` in the CLI examples, `status.expirationTimestamp` and `status.token` starting with `k8s-aws-v1.` (S16). `--role-arn` assumes a role to sign the token (new role session credentials). `--cluster-id` is for local clusters on AWS Outposts only (S16).
- [T3] Token format (S21): a base64 URL-safe encoded string of a pre-signed HTTP request to the STS `GetCallerIdentity` query API, prefixed with `k8s-aws-v1.`, with base64 padding (`=`) omitted. The request carries the header `x-k8s-aws-id` set to the cluster ID (the cluster name for EKS clusters; S21's Python example uses `cluster_id`). **Inferred**: for normal EKS the value is the cluster name, since `get-token` takes `--cluster-name`; S16 does not name the header.
- [T4] Token lifetime: the authenticator README says "The token is valid for 15 minutes (the shortest value AWS permits) and can be reused multiple times" (S21). The `get-token` examples (S16) show an `expirationTimestamp` but no call time, so the gap can't be read from them. **Inferred**: the 15 minute figure is the authenticator's validity window and `expirationTimestamp` is the client's own hint. The tool should show 15 minutes with its source and not claim how often the client re-signs.
- [T5] What makes a token fail, from the docs: (a) the signing credentials are not valid or have expired, so the `GetCallerIdentity` pre-signed call fails (the S1 error `could not get token: AccessDenied: Access denied` is listed under the same heading); (b) the signing identity has no access entry or `aws-auth` mapping ([M2]). **Inferred**: a token signed with the wrong cluster name in `x-k8s-aws-id`, or signed for a different Region's STS endpoint, is rejected by the authenticator. No page I read says this; it follows from [T3].
- [T6] Who you are: run `aws sts get-caller-identity`. Output has `UserId`, `Account`, `Arn`. No permissions are required and it works even with an explicit deny (S18). The `Arn` for a role session is the `sts` assumed-role form ([E3]).
- [T7] The kubeconfig `exec` section that `update-kubeconfig` writes (S17 example): `apiVersion: client.authentication.k8s.io/v1beta1`, `command: aws`, `args` of `--region REGION`, `eks`, `get-token`, `--cluster-name NAME`, `--output json`, and `--role ROLE_ARN` only when `--role-arn` was used. The context's cluster name defaults to the cluster ARN; `--alias` and `--user-alias` change the context and user names (S17).
- [T8] **Inferred**: a wrong profile or Region in the kubeconfig `exec` section means the token is signed as a different identity or for a different STS Region. The `exec` args shown in S17 include `--region` but no `--profile`; whether `update-kubeconfig --profile` adds an `env` entry is not shown on the pages I read. The tool should tell the user to read their own kubeconfig `users[].user.exec` block and compare the `--region`, `--cluster-name`, `--role` args and any `env` entries (such as `AWS_PROFILE`) with the intended identity. The tool never reads the kubeconfig itself; the user pastes it. Tokens in a pasted kubeconfig must be warned about: if the file has a `token:` or `client-key-data:` field, the tool must tell the user to remove it.
- [T9] `kubectl auth whoami` (the SelfSubjectReview API) shows how the cluster maps your authentication to a username and groups. It is stable since Kubernetes v1.28. All authenticated users can create SelfSubjectReviews (built-in `system:basic-user` ClusterRole). Sample output columns: `ATTRIBUTE`, `VALUE`, rows `Username` and `Groups` (S22). It only works once authentication succeeds, so it can't help a user who gets `Unauthorized`. **Inferred**: whether the EKS control plane version and the user's `kubectl` version both support it depends on the cluster version; the tool should offer it only as a step after login works.
- [T10] The client-go credential plugin feature is stable since Kubernetes v1.22. Supported versions: `client.authentication.k8s.io/v1` and `client.authentication.k8s.io/v1beta1`. The API version the plugin returns must match the one in the kubeconfig `exec.apiVersion` (S22).
- [T11] `kubectl` can be up to one minor version earlier or later than the cluster's Kubernetes version (S10).
- [T12] CLI version needed for `update-kubeconfig` and `get-token` as documented: AWS CLI `2.12.3` or later, or `1.27.160` or later (S10, S5). **Inferred**: an old CLI is a cause for the `v1alpha1` error in [M7]; the pages don't connect them.
- [T13] CloudShell: choosing **Connect** on the cluster page in the EKS console opens CloudShell with `kubectl` already configured (S10). Useful as a "test from another identity" step.

## What the tool does not cover (S25, S26)

- [X1] IRSA (IAM roles for service accounts): lets a pod's containers sign AWS API requests using a role tied to a Kubernetes service account, through an IAM OIDC provider and `AssumeRoleWithWebIdentity` (S25). It is about pods calling AWS, not about a person logging in to the Kubernetes API. Errors look like `InvalidClientTokenId` or `SignatureDoesNotMatch` on `GetCallerIdentity` inside a pod (S1, S11).
- [X2] EKS Pod Identity: same goal as [X1] but without OIDC providers; the role trust policy names the `pods.eks.amazonaws.com` service principal and the Pod Identity Agent runs on each node (S26). Also about pods calling AWS, not about `kubectl`.
- [X3] Not covered either: nodes failing to join with `Unauthorized` in kubelet logs (S1 describes the node role mapping; different steps), users authenticating through an external OIDC provider (S9), and Kubernetes service account token errors (HTTP 401 for stale tokens, S1).

## Where the docs disagree or are unclear

- [Q1] Paths in role ARNs: access entries allow a path, `aws-auth` doesn't (S4, S7, S11). Not a contradiction but a trap; the tool must warn when it sees both.
- [Q2] Reserved prefixes: S4 states the `system:`, `eks:`, `aws:`, `amazon:`, `iam:` restriction for usernames only. S8 says it also applies to Kubernetes group names. See [E10].
- [Q3] Default authentication mode depends on how the cluster was created ([N3]). The pages say nothing about other tools.
- [Q4] S8 writes `API_AND_CONFIGMAP`; all others write `API_AND_CONFIG_MAP` ([N7]).
- [Q5] S4's list of types leaves out `HYPERPOD_LINUX`, though S4 and S12 mention it elsewhere; the tool should use the S12 list ([E6]).
- [Q6] Token validity: S21 says 15 minutes; S16 shows only an `expirationTimestamp` with no call time, so the two can't be compared ([T4]).
- [Q7] S1's third error example, `error: the server doesn't have a resource type "svc"`, is listed with `Unauthorized`. This is the text kubectl prints when discovery fails; S1 attributes it to the same causes but doesn't explain why.

## Target searches

Exact strings people search for:

- `error: You must be logged in to the server (Unauthorized)`
- `You must be logged in to the server (Unauthorized) eks`
- `the server has asked for the client to provide credentials`
- `couldn't get current server API group list: the server has asked for the client to provide credentials`
- `Unable to connect to the server: getting credentials: exec: executable aws failed with exit code 255`
- `error: exec plugin: invalid apiVersion "client.authentication.k8s.io/v1alpha1"`
- `could not get token: AccessDenied: Access denied`
- `error: the server doesn't have a resource type "svc"`
- `Error from server (Forbidden): pods is forbidden: User "..." cannot list resource "pods" in API group "" at the cluster scope`
- `An error occurred (AccessDeniedException) when calling the DescribeCluster operation`
- `aws-auth configmap not working eks`
- `eks access entry vs aws-auth`
- `eks sso role aws-auth unauthorized aws-reserved`

(The `Unable to connect to the server: getting credentials: exec: executable aws failed...` search string is from the project’s list of common searches, not from the docs; it is a search target only, not a fact.)

## Sources

- https://docs.aws.amazon.com/eks/latest/userguide/troubleshooting.html
- https://docs.aws.amazon.com/eks/latest/userguide/access-entries.html
- https://docs.aws.amazon.com/eks/latest/userguide/setting-up-access-entries.html
- https://docs.aws.amazon.com/eks/latest/userguide/creating-access-entries.html
- https://docs.aws.amazon.com/eks/latest/userguide/access-policies.html
- https://docs.aws.amazon.com/eks/latest/userguide/access-policy-permissions.html
- https://docs.aws.amazon.com/eks/latest/userguide/auth-configmap.html
- https://docs.aws.amazon.com/eks/latest/userguide/migrating-access-entries.html
- https://docs.aws.amazon.com/eks/latest/userguide/grant-k8s-access.html
- https://docs.aws.amazon.com/eks/latest/userguide/create-kubeconfig.html
- https://docs.aws.amazon.com/eks/latest/userguide/security-iam-troubleshoot.html
- https://docs.aws.amazon.com/eks/latest/APIReference/API_CreateAccessEntry.html
- https://docs.aws.amazon.com/eks/latest/APIReference/API_CreateAccessConfigRequest.html
- https://docs.aws.amazon.com/eks/latest/APIReference/API_AccessConfigResponse.html
- https://docs.aws.amazon.com/cli/latest/reference/eks/create-cluster.html
- https://docs.aws.amazon.com/cli/latest/reference/eks/get-token.html
- https://docs.aws.amazon.com/cli/latest/reference/eks/update-kubeconfig.html
- https://docs.aws.amazon.com/cli/latest/reference/sts/get-caller-identity.html
- https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_identifiers.html
- https://docs.aws.amazon.com/singlesignon/latest/userguide/using-service-linked-roles.html
- https://github.com/kubernetes-sigs/aws-iam-authenticator
- https://kubernetes.io/docs/reference/access-authn-authz/authentication/
- https://kubernetes.io/docs/reference/access-authn-authz/controlling-access/
- https://kubernetes.io/docs/reference/access-authn-authz/authorization/
- https://docs.aws.amazon.com/eks/latest/userguide/iam-roles-for-service-accounts.html
- https://docs.aws.amazon.com/eks/latest/userguide/pod-identities.html
