// Converse API snippets. Facts: docs/bedrock-facts.md (ID-6: modelId takes the ID or ARN; IAM-1).
// The CLI and boto3 shapes follow the Converse examples on the AWS projects and global inference pages.

export type Sdk = "js" | "python" | "cli";

export const SDK_LABELS: Record<Sdk, string> = {
  js: "AWS SDK for JavaScript v3",
  python: "Python (boto3)",
  cli: "AWS CLI",
};

export function snippet(sdk: Sdk, modelId: string, region: string): string {
  const id = modelId || "MODEL_ID";
  const r = region || "us-east-1";
  switch (sdk) {
    case "js":
      return `import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";

const client = new BedrockRuntimeClient({ region: ${JSON.stringify(r)} });

const response = await client.send(
  new ConverseCommand({
    modelId: ${JSON.stringify(id)},
    messages: [{ role: "user", content: [{ text: "Hello" }] }],
    inferenceConfig: { maxTokens: 512 },
  }),
);
console.log(response.output?.message?.content?.[0]?.text);
`;
    case "python":
      return `import boto3

client = boto3.client("bedrock-runtime", region_name=${JSON.stringify(r)})

response = client.converse(
    modelId=${JSON.stringify(id)},
    messages=[{"role": "user", "content": [{"text": "Hello"}]}],
    inferenceConfig={"maxTokens": 512},
)
print(response["output"]["message"]["content"][0]["text"])
`;
    case "cli":
      return `aws bedrock-runtime converse \\
  --region ${r} \\
  --model-id '${id}' \\
  --messages '[{"role": "user", "content": [{"text": "Hello"}]}]' \\
  --inference-config '{"maxTokens": 512}'
`;
  }
}
