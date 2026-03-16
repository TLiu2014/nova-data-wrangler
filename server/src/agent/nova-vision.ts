import {
  BedrockRuntimeClient,
  InvokeModelCommand,
} from "@aws-sdk/client-bedrock-runtime";

// Amazon Nova 2 Lite — fast multimodal reasoning model (text + images)
// Use cross-region inference profile ID (direct model ID requires provisioned throughput)
const NOVA_LITE_MODEL = "us.amazon.nova-lite-v1:0";

const VISION_PROMPT = `Describe this data pipeline screenshot concisely: list pipeline nodes (type, label, status), connections, visible tables/columns, and any errors. Under 200 words, plain text.`;

export class NovaVision {
  private client: BedrockRuntimeClient;

  constructor(opts: {
    accessKeyId: string;
    secretAccessKey: string;
    region: string;
  }) {
    this.client = new BedrockRuntimeClient({
      region: opts.region,
      credentials: {
        accessKeyId: opts.accessKeyId,
        secretAccessKey: opts.secretAccessKey,
      },
    });
  }

  /**
   * Analyze a screenshot using Amazon Nova 2 Lite's multimodal understanding.
   * @param base64Image Base64-encoded JPEG/PNG screenshot
   * @param mediaType MIME type of the image (default: image/jpeg)
   * @returns Text description of what's in the screenshot
   */
  async describeScreenshot(
    base64Image: string,
    mediaType: string = "image/jpeg",
  ): Promise<string> {
    const body = {
      messages: [
        {
          role: "user",
          content: [
            {
              image: {
                format: mediaType === "image/png" ? "png" : "jpeg",
                source: { bytes: base64Image },
              },
            },
            { text: VISION_PROMPT },
          ],
        },
      ],
      inferenceConfig: {
        maxTokens: 512,
        temperature: 0.3,
        topP: 0.9,
      },
    };

    const command = new InvokeModelCommand({
      modelId: NOVA_LITE_MODEL,
      contentType: "application/json",
      accept: "application/json",
      body: JSON.stringify(body),
    });

    try {
      const response = await this.client.send(command);
      const responseBody = JSON.parse(new TextDecoder().decode(response.body));
      const text =
        responseBody?.output?.message?.content?.[0]?.text ??
        responseBody?.content?.[0]?.text ??
        "";
      return text;
    } catch (err) {
      console.error("Nova Vision error:", err);
      return `[Screenshot analysis failed: ${String(err)}]`;
    }
  }
}
