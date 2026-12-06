# Amazon Bedrock model IDs and inference profiles: facts the tool relies on

Checked on 2026-12-06. Every rule the Bedrock model ID resolver applies must trace to a line here, and every line here to a source. Lines marked **(inferred)** are the tool's own reading of the sources, not something AWS states outright. When AWS changes something, update this file first, then `web/src/tools/bedrock-model-id/catalog.json`.

Line IDs (`ID-1`, `RT-3`, ...) are quoted in code comments so a rule can be traced back here.

The AWS CLI was not used for this check (the profile's SSO session had expired). Everything below comes from AWS documentation, read as the Markdown source that docs.aws.amazon.com serves next to each page (`.md` in place of `.html`).

## Identifier formats

- **ID-1 Foundation model ID.** `provider.model`, all lowercase. The InvokeModel API pattern for a base model ID is `[a-z0-9-]{1,63}[.]{1}[a-z0-9-]{1,63}([.:]?[a-z0-9-]{1,63})`. Older models end in a version and a `:N` revision (`amazon.nova-lite-v1:0`, `anthropic.claude-sonnet-4-5-20250929-v1:0`, `meta.llama3-3-70b-instruct-v1:0`). Many newer models have no version suffix at all (`anthropic.claude-opus-5-5`, `anthropic.claude-sonnet-4-6`, `openai.gpt-5.4`, `deepseek.v3.2`, `qwen.qwen3-coder-next`). So "provider.model-vN:M" is not a rule the tool can enforce. It accepts any `provider.rest` made of lowercase letters, digits, `-`, `.` and an optional `:N`.
- **ID-2 Cross-Region (system-defined) inference profile ID.** `PREFIX.` followed by the foundation model ID, for example `us.anthropic.claude-sonnet-4-5-20250929-v1:0` and `global.anthropic.claude-opus-5-5`. AWS does not state this as a rule. Every profile ID on all 148 model cards follows it, so the tool strips the prefix to get the foundation model ID **(inferred)**. One card (Claude Haiku 4.5) lists its `bedrock-runtime` model ID as N/A but still lists `us.anthropic.claude-haiku-4-5-20251001-v1:0` and others. The tool takes the foundation model ID from those.
- **ID-3 Prefixes seen on the model cards on 2026-12-06:** `us.`, `us-gov.`, `ca.`, `eu.`, `apac.`, `jp.`, `au.`, `in.` (geographic) and `global.`. The geographic cross-Region inference page names `us`, `eu`, `apac` and `in` as examples. The other prefixes appear in the per-model "Geo inference ID" sections.
- **ID-4 ARN formats** (Service Authorization Reference, `bedrock.json` v1.5):
  - `arn:${Partition}:bedrock:${Region}::foundation-model/${ResourceId}`. There is no account ID: the field between the two colons is empty.
  - `arn:${Partition}:bedrock:${Region}:${Account}:inference-profile/${ResourceId}`, for system-defined (cross-Region) profiles. The resource ID is the profile ID, for example `inference-profile/us.anthropic.claude-3-haiku-20240307-v1:0`.
  - `arn:${Partition}:bedrock:${Region}:${Account}:application-inference-profile/${ResourceId}`.
  - `arn:${Partition}:bedrock:${Region}:${Account}:provisioned-model/${ResourceId}`. The InvokeModel pattern makes the resource ID 12 lowercase letters or digits.
  - Also accepted as `modelId`: `custom-model-deployment/` (12 characters), `imported-model/` (12 characters), `prompt/`, `prompt-router/` and `default-prompt-router/`, plus SageMaker endpoint ARNs for Marketplace models.
- **ID-5 Partition.** The API pattern is `arn:aws(-[^:]+)?`. The project ARN pattern spells out `aws`, `aws-us-gov`, `aws-cn`, `aws-iso`, `aws-iso-b`, `aws-iso-f` and `aws-eusc`. The tool uses `aws-us-gov` for `us-gov-*` Regions and `aws` everywhere else **(inferred: standard AWS partition naming, not restated on the Bedrock pages)**.
- **ID-6 What `modelId` accepts** (InvokeModel API reference; Converse takes the same field): the base model ID or its ARN; an inference profile ID or its ARN; a provisioned model ARN; a custom model deployment ARN; an imported model ARN; a prompt version ARN; a Marketplace endpoint ARN. The inference-profile usage page adds: "If you're using a cross-Region (system-defined) inference profile, you can use either the ARN or the ID of the inference profile." For application inference profiles it always says "specify the ARN".
- **ID-7 Telling the two profile types apart.** "System-defined inference profiles begin with `inference-profile` and application inference profiles begin with `application-inference-profile`" (inference profile prerequisites page, describing the ARN resource segment).
- **ID-8 Application inference profile IDs are opaque.** The ARN does not say which model or Regions are behind it. `GetInferenceProfile` returns them in its `models` field. The tool can't resolve an application profile offline, so it asks the user for the model or system profile it was created from **(inferred)**.

## Routing: which ID works from which Region

- **RT-1 Definitions.** "Source Region: the Region from which you make the API request that specifies the inference profile. Destination Region: a Region to which the Amazon Bedrock service can route the request from your source Region." (Supported Regions and models for inference profiles.)
- **RT-2 A profile is only callable from its source Regions.** "You can use an inference profile when running inference from any Region that is included in it." The model cards list the source Regions for each profile ID.
- **RT-3 Destinations depend on the source Region.** Example from AWS: `us.anthropic.claude-3-haiku-20240307-v1:0` called from us-east-2 can route to us-east-1, us-east-2 or us-west-2. Called from us-west-2, it routes only to us-east-1 and us-west-2. AWS also warns: "Don't rely on the geographic prefix in an inference profile ID alone to determine where requests can be routed."
- **RT-4 Geographic destination lists don't change; global ones do.** "If an inference profile is tied to a geography (such as US, EU, or APAC), its destination Region list will never change. AWS might create new inference profiles that incorporate new Regions." The global profile for a model "can change over time as AWS adds more commercial Regions".
- **RT-5 The most common routes per prefix** across the model cards on 2026-12-06. Individual models can differ. The catalog stores each model's own table, and these are only the fallback for RT-13:

  | Prefix | Source Region | Destinations |
  |---|---|---|
  | `us.` | us-east-1, us-east-2, us-west-2 | us-east-1, us-east-2, us-west-2 |
  | `us.` | us-west-1 | us-east-1, us-east-2, us-west-1, us-west-2 |
  | `us.` | ca-central-1 / ca-west-1 | that Region plus us-east-1, us-east-2, us-west-2 |
  | `us.` (some Claude cards) | us-gov-east-1, us-gov-west-1 | us-gov-east-1, us-gov-west-1 |
  | `us-gov.` | us-gov-east-1, us-gov-west-1 | us-gov-east-1, us-gov-west-1 |
  | `ca.` | ca-central-1, ca-west-1 | ca-central-1, ca-west-1 |
  | `eu.` | eu-central-1, eu-north-1, eu-south-1, eu-south-2, eu-west-1, eu-west-3 | eu-central-1, eu-north-1, eu-south-1, eu-south-2, eu-west-1, eu-west-3 |
  | `eu.` | eu-central-2, eu-west-2 | the list above plus the source Region |
  | `eu.` | il-central-1 | eu-central-1, eu-north-1, eu-south-1, eu-west-1, eu-west-3, il-central-1 |
  | `apac.` | ap-northeast-1, ap-northeast-2, ap-south-1, ap-southeast-1, ap-southeast-2 | ap-northeast-1, ap-northeast-2, ap-northeast-3, ap-south-1, ap-southeast-1, ap-southeast-2 |
  | `apac.` | ap-east-2, ap-northeast-3, ap-south-2, ap-southeast-3/4/5/7, me-central-1 | larger lists that add ap-south-2, ap-southeast-3, ap-southeast-4 and the source Region |
  | `jp.` | ap-northeast-1, ap-northeast-3 | ap-northeast-1, ap-northeast-3 |
  | `au.` | ap-southeast-2, ap-southeast-4 | ap-southeast-2, ap-southeast-4 (ap-southeast-6 adds itself) |
  | `in.` | ap-south-1, ap-south-2 | ap-south-1, ap-south-2 |

  Example used in the tests: `apac.amazon.nova-lite-v1:0` from ap-south-1 routes to ap-northeast-1, ap-northeast-2, ap-northeast-3, ap-south-1, ap-southeast-1 and ap-southeast-2 (Nova Lite model card).
- **RT-6 Global profiles.** "The destination Regions for Global cross-Region inference profiles include all commercial Regions." The source Regions are the Regions marked in the "Global" column of the model card's availability table. On 2026-12-06 that covered up to 33 commercial Regions, including ap-south-1. No model card marks a GovCloud Region for Global.
- **RT-7 Opt-in Regions.** "When using a cross-Region inference profile, your inference request can be routed to any of the destination Regions in the profile, even if you did not opt-in to such Regions in your account."
- **RT-8 In-Region (bare model ID, on-demand).** A foundation model ID works on-demand only in the Regions marked "In-Region" on its card. For many models, every Region is unmarked, and the model is served only through profiles. The Claude Opus 5.5 card says: "In-Region inference with the bare model ID is available in `eu-west-2` (London) only. From any other Region, use a geo or global inference profile ID." The Claude Sonnet 4.5 and Haiku 5.5 cards show In-Region as not supported in every Region.
- **RT-9 Checking live.** `aws bedrock list-inference-profiles --region R --type-equals SYSTEM_DEFINED` lists the profiles available from a source Region. `aws bedrock get-inference-profile --region R --inference-profile-identifier ID --query 'models[].modelArn'` returns one ARN per destination Region. AWS recommends running this from every source Region if you have data residency requirements.
- **RT-10 Provisioned Throughput and profiles don't mix.** "Inference profiles currently don't support Provisioned Throughput." A provisioned model is called by its provisioned model ARN as `modelId`.
- **RT-11 Two endpoints.** Model cards list `bedrock-runtime` (InvokeModel, Converse) and, for some models, `bedrock-mantle` (OpenAI-compatible and Anthropic Messages URLs such as `https://bedrock-mantle.{region}.api.aws/v1`). Profiles (geo and global IDs) are listed only for `bedrock-runtime`. On 2026-12-06, five models listed only `bedrock-mantle`: `anthropic.claude-mythos-5`, `google.gemma-4-31b`, `google.gemma-4-26b-a4b`, `google.gemma-4-e2b` and `xai.grok-4.3`. The tool tells users these are not callable with Converse on `bedrock-runtime` **(inferred from the cards listing no `bedrock-runtime` row)**.
- **RT-12 End of life.** After a model's end-of-life date, "requests will fail with `ResourceNotFoundException: This model version has reached the end of its life.`" (wording on the Claude Sonnet 4.5 and Claude 3 Haiku cards). The catalog stores the date from each card's "Model lifecycle" or "Model EOL date" line.
- **RT-13 Documentation gaps the tool handles.**
  - Some cards list a geo profile ID but give no source-to-destination table: `us.` for `openai.gpt-5.4`, `openai.gpt-5.5`, `twelvelabs.pegasus-1-5-v1:0`, `zai.glm-5.3` and `zai.glm-5.4`. For these, the tool uses the RT-5 table, marks the profile "routes inferred", and points the user to RT-9.
  - Some cards tick "Geo" for a Region that none of their route tables lists as a source. Examples: us-gov-east-1 and us-gov-west-1 on several Claude cards, and several APAC Regions on Nova Micro and Claude 3 Haiku. The catalog keeps these as `geoWithoutRoutes`, and the tool says "AWS marks this Region as supported but publishes no profile route for it; check with GetInferenceProfile".
  - The OpenAI GPT-6.1 Sol card gives no per-Region availability table, only "US geographic and global inference". The tool treats its global source Regions as unknown.
- **RT-14 Pricing and logs.** Pricing uses the source Region. Global profiles save "approximately 10%" compared with geographic profiles. CloudTrail logs cross-Region requests in the source Region, with `additionalEventData.inferenceRegion` showing where they ran.

## IAM

- **IAM-1 Actions.** Converse authorizes `bedrock:InvokeModel`, and ConverseStream authorizes `bedrock:InvokeModelWithResponseStream`. Both also list `bedrock:ApplyGuardrail`, `bedrock:CallWithBearerToken` and `bedrock:InvokeTool`, which apply only when those features are used (Service Authorization Reference, operation-to-action map). There is no separate `bedrock:Converse` action. The InvokeModel API page: denying `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream` "also denies access to the resource through the Converse API actions".
- **IAM-2 Geographic profile.** Allow all three of these (geographic cross-Region inference page, "IAM policy requirements"):
  1. the inference profile ARN in the source Region, in your account;
  2. the foundation model ARN in the source Region;
  3. the foundation model ARN in every destination Region for that source Region.

  AWS's example uses two statements. The second, on the foundation model ARNs, carries `"StringEquals": {"bedrock:InferenceProfileArn": "<profile ARN>"}`. The prerequisites page: "When you specify an inference profile in the `Resource` field in the first statement, you must also specify the foundation model in each Region associated with it."
- **IAM-3 Global profile.** AWS gives three statements (global cross-Region inference page):
  1. the profile ARN `arn:aws:bedrock:REGION:ACCOUNT:inference-profile/global.MODEL`, with `aws:RequestedRegion` = REGION;
  2. the source-Region model ARN `arn:aws:bedrock:REGION::foundation-model/MODEL`, with `aws:RequestedRegion` = REGION and `bedrock:InferenceProfileArn` = the profile ARN;
  3. the Region-less model ARN `arn:aws:bedrock:::foundation-model/MODEL`, with `aws:RequestedRegion` = `unspecified` and `bedrock:InferenceProfileArn` = the profile ARN.

  "The global FM ARN has no AWS Region or account specified, which is intentional and required for the cross-Region functionality."
- **IAM-4 `bedrock:InferenceProfileArn`** (type ARN; listed for InvokeModel and InvokeModelWithResponseStream). "The `bedrock:InferenceProfileArn` condition key is populated for the foundation model resource evaluations, but not for the inference profile resource evaluation." Use it on the foundation-model statement to allow a model only through a given profile. `bedrock:ModelArn` also exists. The tool does not use it.
- **IAM-5 Application inference profiles.** The prerequisites policy allows `bedrock:InvokeModel*` on `arn:aws:bedrock:*:*:application-inference-profile/*` together with foundation-model ARNs. The tool allows the application profile ARN plus the foundation model ARNs for the model or system profile behind it, using the same Region rules as IAM-2 and IAM-3 **(inferred: AWS gives no application-profile example with specific ARNs)**. It does not add a `bedrock:InferenceProfileArn` condition for application profiles, because AWS documents no value for it.
- **IAM-6 SCPs.** For geographic profiles, an SCP that blocks Regions must allow every destination Region, or carry an inference-profile exception keyed on `bedrock:InferenceProfileArn`. For global profiles, it must allow `"aws:RequestedRegion": "unspecified"` or carry the same exception. "If any destination Region in a cross-Region inference profile is blocked in your SCPs, the request will fail even if other Regions remain allowed."
- **IAM-7 Projects (new, open question).** The InvokeModel API page now says the operation "requires permission for the `bedrock:InvokeModel` action on both the inference target and the project. If you omit `projectIdentifier` or specify `default`, this includes permission on the default project for your account." The project ARN format is `arn:${Partition}:bedrock:${Region}:${Account}:project/${ResourceId}`. AWS's own cross-Region IAM examples (IAM-2, IAM-3) do not include a project ARN, and the docs give no ARN for the default project. The tool adds a project ARN only when the user enters one, and warns about this otherwise.
- **IAM-8 First use of third-party models.** The first invocation starts an AWS Marketplace subscription. The caller needs `aws-marketplace:Subscribe`, `aws-marketplace:Unsubscribe` and `aws-marketplace:ViewSubscriptions` for that first call, plus a valid payment method. These providers have no Marketplace product key: Amazon, DeepSeek, Google, Meta, MiniMax, Mistral AI, Moonshot AI, NVIDIA, Qwen, xAI, Z.AI, and the OpenAI open-weight models (gpt-oss-120b, gpt-oss-20b, gpt-oss-safeguard-120b, gpt-oss-safeguard-20b). Subscriptions can take up to 15 minutes to finish, and `AccessDeniedException` can continue for about 2 minutes after the permissions are fixed.
- **IAM-9 Anthropic use case form.** For Anthropic models earlier than Claude Opus 4.7, the account (or its organization's management account) must submit the use case form first (console or `PutUseCaseForModelAccess`). Otherwise the call fails with `FTUFormNotFilled` (HTTP 404). After submission, the agreement can stay pending for a while, with `AccessDeniedException` until it completes.

## Error messages and fixes

The exact strings for ERR-1 to ERR-3 do not appear in AWS documentation. They are the wording users report in AWS re:Post question titles and threads, which search results show verbatim. The fixes trace to the documentation lines cited.

| ID | Error (exception: message) | What it means | Fix |
|---|---|---|---|
| ERR-1 | `ValidationException: Invocation of model ID MODEL with on-demand throughput isn't supported. Retry your request with the ID or ARN of an inference profile that contains this model.` (AWS prints a curly apostrophe in "isn't".) | The bare foundation model ID is not offered In-Region in the Region you called (RT-8). | Call a profile ID whose source Regions include your Region (RT-2), for example `us.`, `eu.`, `apac.`, `jp.`, `au.`, `in.` or `global.` plus the model ID. Grant IAM per IAM-2 or IAM-3. |
| ERR-2 | `ValidationException: The provided model identifier is invalid.` | The ID is misspelled, or not offered in this Region, or it is a profile whose source Regions don't include this Region (RT-2). An application profile ID used where the ARN is needed also triggers it **(inferred from ID-6)**. | Check the spelling against the catalog (closest matches), then pick an ID valid from your Region. The troubleshooting guide's ResourceNotFound advice ("Verify the correctness of model ID...", `ListFoundationModels`) applies too. |
| ERR-3 | `AccessDeniedException: You don't have access to the model with the specified model ID.` | Model access, not IAM: a Marketplace subscription that hasn't finished or has failed, a missing Anthropic use case form, or a model that needs additional account-level access (IAM-8, IAM-9). | Complete the first-use requirements, then wait up to 15 minutes. If it still fails, AWS says to contact AWS Sales for additional access. |
| ERR-4 | `User: ARN is not authorized to perform: bedrock:InvokeModel on resource: ARN because no identity-based policy allows the bedrock:InvokeModel action` (format from the Bedrock IAM troubleshooting page) | The IAM policy doesn't allow the named resource. If the resource is a `foundation-model` ARN in a Region other than the one you called, the policy is missing a destination Region (IAM-2). If it is `arn:aws:bedrock:::foundation-model/...`, the global statement is missing (IAM-3). | Add the resource named in the error, or use the tool's generated policy. Add `bedrock:InvokeModelWithResponseStream` for streaming (IAM-1). |
| ERR-5 | Same as ERR-4 but ending `with an explicit deny in a service control policy` | An SCP blocks a destination Region or `unspecified` (IAM-6). | Allow the destination Regions, or add the inference-profile exception. |
| ERR-6 | `ResourceNotFoundException: This model version has reached the end of its life.` | The model passed its EOL date (RT-12). | Move to a newer model from the catalog. |
| ERR-7 | `FTUFormNotFilled` / "Model use case details have not been submitted for this account" | Anthropic first-time use form (IAM-9). | Submit the form in the console or call `PutUseCaseForModelAccess`. |
| ERR-8 | `MPAgreementBeingCreated` / "Your AWS Marketplace subscription for this model is still being processed" | Subscription in progress (IAM-8). | Retry after 15 minutes. |
| ERR-9 | `ThrottlingException` (429), `ServiceUnavailableException` (503), `overloaded_error` (529) | Not an ID problem. These are quota or capacity errors. | Retry with backoff. AWS suggests cross-Region inference to spread load. |

## Sources

All checked on 2026-12-06.

- https://docs.aws.amazon.com/bedrock/latest/userguide/model-cards.html (index of the 148 model cards; each card is `model-card-*.html`, and every catalog entry links its own card)
- https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html
- https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles.html
- https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-prereq.html
- https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-use.html
- https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-create.html
- https://docs.aws.amazon.com/bedrock/latest/userguide/cross-region-inference.html
- https://docs.aws.amazon.com/bedrock/latest/userguide/geographic-cross-region-inference.html
- https://docs.aws.amazon.com/bedrock/latest/userguide/global-cross-region-inference.html
- https://docs.aws.amazon.com/bedrock/latest/userguide/models-region-compatibility.html
- https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html
- https://docs.aws.amazon.com/bedrock/latest/userguide/troubleshooting-api-error-codes.html
- https://docs.aws.amazon.com/bedrock/latest/userguide/security_iam_troubleshoot.html
- https://docs.aws.amazon.com/bedrock/latest/userguide/prov-thru-use.html
- https://docs.aws.amazon.com/bedrock/latest/userguide/projects.html
- https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_InvokeModel.html
- https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonbedrock.html and its machine-readable form https://servicereference.us-east-1.amazonaws.com/v1/bedrock/bedrock.json
- https://aws.amazon.com/blogs/machine-learning/amazon-bedrock-expands-claude-model-availability-to-india-cross-region-inference/ (the `in.` prefix; AWS blog)
- https://aws.amazon.com/blogs/machine-learning/introducing-openai-models-on-amazon-bedrock-for-in-country-inferencing-in-india/ (AWS blog)
- AWS re:Post, for the ERR-1 to ERR-3 wording only: https://repost.aws/questions/QUEU82wbYVQk2oU4eNwyiong, https://repost.aws/questions/QUd109J8FqQ8qiMmCEKldLmw, https://repost.aws/knowledge-center/bedrock-invokemodel-api-error (re:Post blocks automated fetches; wording taken from search result titles and excerpts)
