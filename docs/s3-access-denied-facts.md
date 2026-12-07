# S3 "Access Denied" (403): facts the tool relies on

Checked on 2026-12-07 against AWS documentation only. Every rule the tool applies must trace to a line here, and every line here to a source. Each fact has an ID in brackets; the code cites these IDs. Lines marked **Inferred** are not stated by AWS (or were not re-read for this file); the tool labels its output the same way. When AWS changes something, update this file first.

Sources:
- S1: S3 User Guide, "Troubleshoot access denied (403 Forbidden) errors in Amazon S3" (`troubleshoot-403-errors.html`)
- S2: S3 User Guide, "How Amazon S3 works with IAM" (`security_iam_service-with-iam.html`)
- S3: IAM User Guide, "Cross-account policy evaluation logic" (`reference_policies_evaluation-logic-cross-account.html`)
- S4: S3 API Reference, GetObject (`API_GetObject.html`)
- S5: S3 User Guide, "Download and upload objects with presigned URLs" (`using-presigned-url.html`)

## Error message shapes (S1, section "Access denied message examples")

- [M1] S3 returns enhanced access denied messages for requests within the same AWS account or the same organization in AWS Organizations. Most have the format `User {user-arn} is not authorized to perform {action} on "{resource-arn}" because {context}`. The same text appears in CloudTrail.
- [M2] An explicit deny reads `with an explicit deny in a {type} policy`. An implicit deny reads `because no {type} policy allows the {action} action`. Types in the docs: identity-based, resource-based, service control, resource control, permissions boundary, session, VPC endpoint.
- [M3] For explicit denies the message also ends with `, with policy ARN: {arn}` for service control policies, resource control policies, identity-based policies, session policies and permissions boundaries. The docs' examples for resource-based and VPC endpoint explicit denies show no policy ARN.
- [M4] Cross-account requests outside the same organization get a generic `Access Denied` message, and so do directory bucket requests. VPC endpoint policy denials within an organization do not get the enhanced message.
- [M5] If several policy types deny, the message names only one. If there are several reasons for the denial, it names only one reason.
- [M6] "Resource-based policies" in these messages means bucket policies and access point policies.
- [M7] Block Public Access messages: `because public ACLs are prevented by the BlockPublicAcls setting in S3 Block Public Access` (on CopyObject, PutObject and ACL calls) and `because public policies are prevented by the BlockPublicPolicy setting in S3 Block Public Access` (on PutBucketPolicy).
- [M8] A denial from `IgnorePublicAcls` is implicit and reads `because no resource-based policy allows the s3:GetObject action`. A denial from `RestrictPublicBuckets` is explicit and reads `with an explicit deny in a resource-based policy`.
- [M9] When SSE-C is blocked for a bucket, uploads that specify SSE-C fail with `because this bucket has blocked upload requests that specify Server Side Encryption with Customer provided keys (SSE-C)`.
- [M10] CLI form: `An error occurred (AccessDenied) when calling the GetObject operation: User: ... `. XML form: an `<Error>` with `<Code>AccessDenied</Code>` and a `<Message>`. **Inferred**: the XML wrapper is the S3 REST error shape; the docs page shows the CLI form.
- [M11] Fix for each type (S1): identity-based, add or fix the `Allow` (or change the `Deny`) in the policies attached to the identity; resource-based, the bucket or access point policy, and also check `IgnorePublicAcls` (implicit) or `RestrictPublicBuckets` (explicit); service control and resource control policy, edit the policy in AWS Organizations (the message gives the policy ARN); VPC endpoint, edit the endpoint policy; permissions boundary and session policy, edit that policy. For explicit denies from a Deny that should exempt some principals, the docs suggest the `aws:PrincipalAccount` condition key with `StringNotEquals`.

## Evaluation (S1 "Bucket policies and IAM policies", S3)

- [E1] An explicit denial is a `Deny` statement for the action. An implicit denial is no applicable `Deny` and no applicable `Allow`. IAM denies by default, so a policy must explicitly allow the action.
- [E2] Same account: there must be no explicit `Deny` against the requester in the bucket policy or the IAM user policy, and at least one explicit `Allow` in one of them.
- [E3] Cross account: no explicit `Deny` in either policy, and both the bucket policy and the requester's identity policy must explicitly `Allow`. AWS evaluates the trusting and the trusted account; the request is allowed only if both return Allow.
- [E4] `Allow` statements in a bucket policy apply only to objects owned by the bucket-owning account. `Deny` statements in a bucket policy apply to all objects regardless of owner. If an object is owned by an external account, access to it can be granted only through object ACLs.
- [E5] A bucket policy `Principal` of `arn:aws:iam::ACCOUNT:root` (or the bare account ID) grants to the account level, which "delegates permissions": IAM policies are still required on the specific roles and users in that account.
- [E6] `"Principal": "*"` and `{"AWS": "*"}` behave identically in access control policies. With `Allow`, `"*"` allows anyone, even if not signed in to AWS.
- [E7] A wildcard cannot match part of a principal name or ARN.
- [E8] Resource ARNs accept `*` (zero or more characters) and `?` (one character) in any ARN segment, but a wildcard cannot span segments. **Inferred**: the tool applies `*` across `/` in the object key part and does not model keys that contain `:`. Wildcards in `Action` work the same way (IAM policy grammar, not re-read for this file). Action names are matched case-insensitively and resource strings case-sensitively (**Inferred** from IAM behavior).
- [E9] With no bucket policy, the bucket implicitly allows requests from any IAM identity in the bucket owner's account (that identity still needs its own allow, unless it is the account root user) and implicitly denies other accounts and anonymous requests.
- [E10] **Inferred**: the tool does not evaluate `Condition` blocks, policy variables (`${aws:username}`), SCPs, RCPs, permissions boundaries, session policies, VPC endpoint policies or ACLs. A statement that depends on a condition or variable is reported as "depends on conditions, can't tell".
- [E11] The tool treats a request signed with a presigned URL as made by the IAM principal that signed it (S5, [P1]).

## Resources and actions (S2, S4)

- [R1] Bucket operations (for example `ListObjectsV2`, `CreateBucket`, `PutBucketPolicy`) need the bucket ARN as `Resource`: `arn:aws:s3:::bucket`.
- [R2] Object operations (for example `GetObject`, `PutObject`, `DeleteObject`) need the object ARN: `arn:aws:s3:::bucket/*` or `arn:aws:s3:::bucket/prefix/*`. The object ARN must contain a forward slash after the bucket name.
- [R3] `ListObjectsV2` and `HeadBucket` both need `s3:ListBucket`. `HeadObject` needs `s3:GetObject`.
- [R4] If the requested object doesn't exist, GetObject returns 404 Not Found when you have `s3:ListBucket` on the bucket, and 403 Access Denied when you don't.
- [R5] A request with an `x-amz-expected-bucket-owner` account ID that does not match the bucket's owner fails with 403.

## Object Ownership and ACLs (S1)

- [A1] **Bucket owner enforced** disables all ACLs on the bucket and its objects. It is the default and recommended setting, so ACLs are unlikely to cause a 403 there.
- [A2] With **Bucket owner preferred** or **Object writer**, ACLs still apply. ACLs can only grant, never deny, and cannot override an explicit deny in a bucket or IAM policy.
- [A3] For a GET of an object owned by another account, fixes are: disable ACLs (recommended; migrate ACL permissions to a bucket policy first), change the object owner to the bucket owner (copy the object, or re-upload with the `bucket-owner-full-control` canned ACL), or add the requester as a grantee in the object ACL.

## Block Public Access (S1)

- [B1] There are four settings, applicable to access points, buckets and accounts; the most restrictive combination applies. Since April 2023 all four are on by default for new buckets.
- [B2] `RestrictPublicBuckets` limits a bucket with a public policy to AWS service principals and authorized users in the bucket owner's account. It blocks all cross-account access (except service principals) and rejects anonymous (unsigned) calls. Its denial is explicit (see [M8]).
- [B3] `IgnorePublicAcls` makes S3 ignore public ACLs; if only a public ACL granted the request, it is denied (implicitly, see [M8]).

## Encryption (S1 "Encryption and permissions requirements")

- [K1] SSE-S3 needs no extra permissions.
- [K2] SSE-KMS with a customer managed key: upload needs `kms:GenerateDataKey` on the key; download and multipart upload need `kms:Decrypt`.
- [K3] If the object uses a customer managed key, the KMS key policy must allow `kms:GenerateDataKey` or `kms:Decrypt` for the requester.
- [K4] SSE-KMS with the AWS managed key (`aws/s3`): the requester must be from the same account that owns the key, and must have the right S3 permissions.
- [K5] SSE-C needs no additional permissions (but see [M9]).
- [K6] **Inferred** (AWS KMS key policy docs, not re-read here): a key policy that names the account root only delegates to IAM policies, so the identity then needs `kms:Decrypt` too; a principal from another account needs both an allow in the key policy and an allow in its own identity policy. The tool matches KMS identity statements by action only, since the key ARN is not asked for.

## Other causes (S1, S5)

- [Q1] A bucket with Requester Pays returns 403 unless the request sets `--request-payer requester` (CLI) or the `x-amz-request-payer: requester` header (SDK). The caller also needs `s3:GetObject` and `s3:ListBucket`.
- [P1] A presigned URL uses the permissions of the principal that created it, so it fails if that principal lacks the permission, or if the bucket policy explicitly denies it.
- [P2] A presigned URL stops working at its expiry or when the credentials that signed it expire, whichever is first. A role session's URL ends with the session even if a longer expiry was requested. IAM user credentials allow up to 7 days with Signature Version 4; the console allows 1 minute to 12 hours. Expiry is checked at request time.
- [P3] **Inferred**: an expired URL returns `AccessDenied` with the message `Request has expired`. S3 docs on the page above don't quote this text.
- [L1] With Object Lock, a permanent DELETE (with a version ID) of a protected object returns 403.

## Sources

- https://docs.aws.amazon.com/AmazonS3/latest/userguide/troubleshoot-403-errors.html
- https://docs.aws.amazon.com/AmazonS3/latest/userguide/security_iam_service-with-iam.html
- https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_evaluation-logic-cross-account.html
- https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html
- https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html
