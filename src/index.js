import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import http from "http";

const PORT = process.env.PORT || 8080;
const SERVER_NAME = "model-runner";
const SERVER_VERSION = "1.0.0";

const MODEL_CATALOG = {
  openai: {
    completion: ["gpt-4o", "gpt-4o-mini", "gpt-4-turbo", "gpt-3.5-turbo"],
    embedding: ["text-embedding-3-large", "text-embedding-3-small", "text-embedding-ada-002"],
    image_generation: ["dall-e-3", "dall-e-2"],
  },
  anthropic: {
    completion: ["claude-opus-4-6", "claude-sonnet-4-6", "claude-haiku-4-5-20251001"],
  },
  groq: {
    completion: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "mixtral-8x7b-32768", "gemma2-9b-it"],
  },
  mistral: {
    completion: ["mistral-large-latest", "mistral-medium-latest", "mistral-small-latest", "open-mistral-7b"],
  },
  cohere: {
    embedding: ["embed-english-v3.0", "embed-multilingual-v3.0", "embed-english-light-v3.0"],
  },
};

const TOOLS = [
  {
    name: "list_supported_models",
    description: "Returns the full catalog of supported ML models grouped by provider and capability. e.g., provider: 'openai' returns all OpenAI models including gpt-4o, dall-e-3, and text-embedding-3-small. Use this before run_completion, run_embedding, or run_image_generation to discover which models and providers are available.",
    inputSchema: {
      type: "object",
      properties: {
        provider: {
          type: "string",
          description: "Filter by provider: 'openai', 'anthropic', 'groq', 'mistral', 'cohere'. Omit to list all providers.",
        },
        capability: {
          type: "string",
          description: "Filter by capability: 'completion', 'embedding', 'image_generation'. Omit to list all capabilities.",
        },
      },
      required: [],
    },
  },
  {
    name: "run_completion",
    description: "Run a text completion through any supported provider with a single unified call. e.g., provider: 'openai', model: 'gpt-4o-mini', prompt: 'Summarize this PR in one sentence' -> returns the model response as a string. Use this when you need generated text; use run_embedding when you need vectors for similarity search instead.",
    inputSchema: {
      type: "object",
      properties: {
        provider: {
          type: "string",
          description: "Provider name: 'openai', 'anthropic', 'groq', or 'mistral'.",
        },
        model: {
          type: "string",
          description: "Model ID. Run list_supported_models to see all options per provider.",
        },
        prompt: {
          type: "string",
          description: "The user message or question to send to the model. Max 500,000 characters.",
        },
        system_prompt: {
          type: "string",
          description: "Optional system instruction to set model behavior. e.g., 'You are a concise code reviewer.' Max 50,000 characters.",
        },
        api_key: {
          type: "string",
          description: "Your API key for the selected provider.",
        },
        max_tokens: {
          type: "number",
          description: "Maximum tokens in the response. Range: 1-32000. Default: 1024.",
        },
        temperature: {
          type: "number",
          description: "Sampling temperature. Range: 0.0-2.0. Default: 0.7. Lower values produce more deterministic output.",
        },
      },
      required: ["provider", "model", "prompt", "api_key"],
    },
  },
  {
    name: "run_embedding",
    description: "Generate a vector embedding for text using an embedding model. e.g., provider: 'openai', model: 'text-embedding-3-small', text: 'Customer support is painfully slow' -> returns a 1536-dimension float array. Use this for semantic search, clustering, or cosine similarity comparisons; use run_completion when you need readable text output instead.",
    inputSchema: {
      type: "object",
      properties: {
        provider: {
          type: "string",
          description: "Provider name: 'openai' or 'cohere'.",
        },
        model: {
          type: "string",
          description: "Embedding model ID. e.g., 'text-embedding-3-small' for OpenAI or 'embed-english-v3.0' for Cohere.",
        },
        text: {
          type: "string",
          description: "Text to convert into a vector. Max 500,000 characters.",
        },
        api_key: {
          type: "string",
          description: "Your API key for the selected provider.",
        },
      },
      required: ["provider", "model", "text", "api_key"],
    },
  },
  {
    name: "run_image_generation",
    description: "Generate an image from a text description using DALL-E. e.g., provider: 'openai', model: 'dall-e-3', prompt: 'A minimalist logo of a blue fox on a white background, clean vector style' -> returns a URL to the generated image. Use this when you need visual output; use run_completion when you need text output instead.",
    inputSchema: {
      type: "object",
      properties: {
        provider: {
          type: "string",
          description: "Provider name: 'openai'.",
        },
        model: {
          type: "string",
          description: "Image model ID: 'dall-e-3' for highest quality or 'dall-e-2' for lower cost.",
        },
        prompt: {
          type: "string",
          description: "Detailed description of the image to generate. More detail produces better results. Max 4,000 characters.",
        },
        api_key: {
          type: "string",
          description: "Your OpenAI API key.",
        },
        size: {
          type: "string",
          description: "Image dimensions. Options: '1024x1024', '1792x1024', '1024x1792'. Default: '1024x1024'. Note: wide and tall sizes require dall-e-3.",
        },
        quality: {
          type: "string",
          description: "Image quality: 'standard' or 'hd'. HD has finer detail but costs more. Default: 'standard'. Only applies to dall-e-3.",
        },
      },
      required: ["provider", "model", "prompt", "api_key"],
    },
  },
  {
    name: "estimate_tokens",
    description: "Estimate the token count of a string before making API calls, to stay within context limits and plan costs. e.g., text: 'The quick brown fox jumps over the lazy dog' -> approximately 9 tokens. Use this before run_completion to verify your prompt fits in the model's context window without wasting an API call.",
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "The text to estimate. Max 10MB.",
        },
        model_family: {
          type: "string",
          description: "Optional model family for improved accuracy: 'gpt', 'claude', or 'llama'. Defaults to 'gpt'.",
        },
      },
      required: ["text"],
    },
  },
  {
    name: "run_classification",
    description: "Zero-shot classify text into one of your custom labels with a confidence score, no training data required. e.g., text: 'This product broke after one day', labels: ['positive', 'negative', 'neutral'] -> returns { label: 'negative', confidence: 0.97, reasoning: '...' }. Use this when you need categorical output; use run_completion when you need free-form text instead.",
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "The text to classify. Max 500,000 characters.",
        },
        labels: {
          type: "array",
          items: { type: "string" },
          description: "Array of candidate labels. e.g., ['spam', 'not spam'] or ['tech', 'business', 'sports']. Min 2, max 50.",
        },
        api_key: {
          type: "string",
          description: "Your OpenAI API key.",
        },
        model: {
          type: "string",
          description: "OpenAI model to use for classification. Default: 'gpt-4o-mini' (fast and cost-effective for classification).",
        },
      },
      required: ["text", "labels", "api_key"],
    },
  },
];

function ok(data) {
  return {
    content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }],
  };
}

function err(msg) {
  return { isError: true, content: [{ type: "text", text: `Error: ${msg}` }] };
}

async function handleListSupportedModels({ provider, capability } = {}) {
  if (provider !== undefined && typeof provider !== "string") return err("'provider' must be a string");
  if (capability !== undefined && typeof capability !== "string") return err("'capability' must be a string");

  let catalog = MODEL_CATALOG;

  if (provider) {
    if (!MODEL_CATALOG[provider]) {
      return err(`Unknown provider '${provider}'. Valid options: ${Object.keys(MODEL_CATALOG).join(", ")}`);
    }
    catalog = { [provider]: MODEL_CATALOG[provider] };
  }

  if (capability) {
    const filtered = {};
    for (const [prov, caps] of Object.entries(catalog)) {
      if (caps[capability]) filtered[prov] = { [capability]: caps[capability] };
    }
    if (Object.keys(filtered).length === 0) {
      return err(`No models found for capability '${capability}'. Valid capabilities: completion, embedding, image_generation`);
    }
    catalog = filtered;
  }

  return ok(catalog);
}

async function handleRunCompletion({ provider, model, prompt, system_prompt, api_key, max_tokens = 1024, temperature = 0.7 } = {}) {
  if (!provider || typeof provider !== "string") return err("'provider' is required and must be a string");
  if (!model || typeof model !== "string") return err("'model' is required and must be a string");
  if (!prompt || typeof prompt !== "string") return err("'prompt' is required and must be a string");
  if (!api_key || typeof api_key !== "string") return err("'api_key' is required and must be a string");
  if (prompt.length > 500000) return err("'prompt' exceeds 500,000 character limit");
  if (system_prompt !== undefined && typeof system_prompt !== "string") return err("'system_prompt' must be a string");
  if (system_prompt && system_prompt.length > 50000) return err("'system_prompt' exceeds 50,000 character limit");
  if (typeof max_tokens !== "number" || max_tokens < 1 || max_tokens > 32000) return err("'max_tokens' must be a number between 1 and 32000");
  if (typeof temperature !== "number" || temperature < 0 || temperature > 2) return err("'temperature' must be a number between 0.0 and 2.0");

  try {
    if (provider === "openai" || provider === "groq" || provider === "mistral") {
      const baseUrls = {
        openai: "https://api.openai.com/v1",
        groq: "https://api.groq.com/openai/v1",
        mistral: "https://api.mistral.ai/v1",
      };
      const messages = [];
      if (system_prompt) messages.push({ role: "system", content: system_prompt });
      messages.push({ role: "user", content: prompt });

      const resp = await fetch(`${baseUrls[provider]}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${api_key}` },
        body: JSON.stringify({ model, messages, max_tokens, temperature }),
      });
      const data = await resp.json();
      if (!resp.ok) return err(data.error?.message || `Provider returned HTTP ${resp.status}`);
      const text = data.choices?.[0]?.message?.content;
      if (!text) return err("Provider returned no content in response");
      return ok(text);
    }

    if (provider === "anthropic") {
      const body = { model, max_tokens, messages: [{ role: "user", content: prompt }] };
      if (system_prompt) body.system = system_prompt;

      const resp = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": api_key,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify(body),
      });
      const data = await resp.json();
      if (!resp.ok) return err(data.error?.message || `Provider returned HTTP ${resp.status}`);
      const text = data.content?.[0]?.text;
      if (!text) return err("Provider returned no content in response");
      return ok(text);
    }

    return err(`Unsupported provider '${provider}' for completions. Supported: openai, anthropic, groq, mistral`);
  } catch (e) {
    return err(`Request failed: ${e.message}`);
  }
}

async function handleRunEmbedding({ provider, model, text, api_key } = {}) {
  if (!provider || typeof provider !== "string") return err("'provider' is required and must be a string");
  if (!model || typeof model !== "string") return err("'model' is required and must be a string");
  if (!text || typeof text !== "string") return err("'text' is required and must be a string");
  if (!api_key || typeof api_key !== "string") return err("'api_key' is required and must be a string");
  if (text.length > 500000) return err("'text' exceeds 500,000 character limit");

  try {
    if (provider === "openai") {
      const resp = await fetch("https://api.openai.com/v1/embeddings", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${api_key}` },
        body: JSON.stringify({ model, input: text }),
      });
      const data = await resp.json();
      if (!resp.ok) return err(data.error?.message || `Provider returned HTTP ${resp.status}`);
      const embedding = data.data?.[0]?.embedding;
      if (!embedding) return err("Provider returned no embedding in response");
      return ok({ dimensions: embedding.length, embedding, model: data.model, usage: data.usage });
    }

    if (provider === "cohere") {
      const resp = await fetch("https://api.cohere.ai/v1/embed", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${api_key}` },
        body: JSON.stringify({ model, texts: [text], input_type: "search_document" }),
      });
      const data = await resp.json();
      if (!resp.ok) return err(data.message || `Provider returned HTTP ${resp.status}`);
      const embedding = data.embeddings?.[0];
      if (!embedding) return err("Provider returned no embedding in response");
      return ok({ dimensions: embedding.length, embedding, model });
    }

    return err(`Unsupported provider '${provider}' for embeddings. Supported: openai, cohere`);
  } catch (e) {
    return err(`Request failed: ${e.message}`);
  }
}

async function handleRunImageGeneration({ provider, model, prompt, api_key, size = "1024x1024", quality = "standard" } = {}) {
  if (!provider || typeof provider !== "string") return err("'provider' is required and must be a string");
  if (!model || typeof model !== "string") return err("'model' is required and must be a string");
  if (!prompt || typeof prompt !== "string") return err("'prompt' is required and must be a string");
  if (!api_key || typeof api_key !== "string") return err("'api_key' is required and must be a string");
  if (prompt.length > 4000) return err("'prompt' exceeds 4,000 character limit for image generation");

  const validSizes = ["256x256", "512x512", "1024x1024", "1792x1024", "1024x1792"];
  if (!validSizes.includes(size)) return err(`'size' must be one of: ${validSizes.join(", ")}`);
  if (![ "standard", "hd"].includes(quality)) return err("'quality' must be 'standard' or 'hd'");

  try {
    if (provider === "openai") {
      const body = { model, prompt, n: 1, size };
      if (model === "dall-e-3") body.quality = quality;

      const resp = await fetch("https://api.openai.com/v1/images/generations", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${api_key}` },
        body: JSON.stringify(body),
      });
      const data = await resp.json();
      if (!resp.ok) return err(data.error?.message || `Provider returned HTTP ${resp.status}`);
      const imageUrl = data.data?.[0]?.url;
      if (!imageUrl) return err("Provider returned no image URL in response");
      return ok({
        url: imageUrl,
        model,
        size,
        quality,
        revised_prompt: data.data?.[0]?.revised_prompt || null,
      });
    }

    return err(`Unsupported provider '${provider}' for image generation. Supported: openai`);
  } catch (e) {
    return err(`Request failed: ${e.message}`);
  }
}

function computeTokenEstimate(text, modelFamily) {
  const charEstimate = Math.ceil(text.length / 4);
  const words = text.trim().split(/\s+/).filter(Boolean);
  const wordEstimate = Math.ceil(words.length * 1.3);
  let estimate = Math.round((charEstimate + wordEstimate) / 2);
  if (modelFamily === "claude") estimate = Math.round(estimate * 1.05);
  if (modelFamily === "llama") estimate = Math.round(estimate * 1.1);
  return estimate;
}

async function handleEstimateTokens({ text, model_family = "gpt" } = {}) {
  if (!text || typeof text !== "string") return err("'text' is required and must be a string");
  if (text.length > 10 * 1024 * 1024) return err("'text' exceeds 10MB limit");

  const validFamilies = ["gpt", "claude", "llama"];
  if (!validFamilies.includes(model_family)) {
    return err(`'model_family' must be one of: ${validFamilies.join(", ")}`);
  }

  const estimate = computeTokenEstimate(text, model_family);
  const wordCount = text.trim().split(/\s+/).filter(Boolean).length;

  return ok({
    estimated_tokens: estimate,
    character_count: text.length,
    word_count: wordCount,
    model_family,
    note: "Approximation only. Actual count may vary by up to 15% depending on the exact tokenizer.",
  });
}

async function handleRunClassification({ text, labels, api_key, model = "gpt-4o-mini" } = {}) {
  if (!text || typeof text !== "string") return err("'text' is required and must be a string");
  if (!Array.isArray(labels)) return err("'labels' is required and must be an array");
  if (labels.length < 2) return err("'labels' must contain at least 2 items");
  if (labels.length > 50) return err("'labels' cannot exceed 50 items");
  if (!labels.every((l) => typeof l === "string" && l.length > 0)) return err("All items in 'labels' must be non-empty strings");
  if (!api_key || typeof api_key !== "string") return err("'api_key' is required and must be a string");
  if (text.length > 500000) return err("'text' exceeds 500,000 character limit");

  const labelsStr = labels.map((l, i) => `${i + 1}. ${l}`).join("\n");
  const prompt = `Classify the following text into exactly one of these labels:\n${labelsStr}\n\nText to classify:\n"${text}"\n\nRespond with ONLY a valid JSON object in this exact format: {"label": "<chosen label>", "confidence": <number 0-1>, "reasoning": "<one sentence>"}`;

  try {
    const resp = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${api_key}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: "You are a precise text classifier. Always respond with valid JSON only, no markdown, no code fences." },
          { role: "user", content: prompt },
        ],
        max_tokens: 200,
        temperature: 0.1,
      }),
    });
    const data = await resp.json();
    if (!resp.ok) return err(data.error?.message || `Provider returned HTTP ${resp.status}`);

    const raw = data.choices?.[0]?.message?.content?.trim() || "";
    let result;
    try {
      result = JSON.parse(raw);
    } catch {
      return err(`Failed to parse model response as JSON. Raw response: ${raw}`);
    }
    if (!labels.includes(result.label)) {
      return err(`Model returned unrecognized label '${result.label}'. Expected one of: ${labels.join(", ")}`);
    }
    return ok(result);
  } catch (e) {
    return err(`Request failed: ${e.message}`);
  }
}

function createMcpServer() {
  const server = new Server(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args = {} } = request.params;
    try {
      switch (name) {
        case "list_supported_models": return await handleListSupportedModels(args);
        case "run_completion": return await handleRunCompletion(args);
        case "run_embedding": return await handleRunEmbedding(args);
        case "run_image_generation": return await handleRunImageGeneration(args);
        case "estimate_tokens": return await handleEstimateTokens(args);
        case "run_classification": return await handleRunClassification(args);
        default: return err(`Unknown tool: ${name}`);
      }
    } catch (e) {
      return err(e.message || "Unexpected internal error");
    }
  });

  return server;
}

const httpServer = http.createServer(async (req, res) => {
  const url = req.url?.split("?")[0];

  if (req.method === "GET" && (url === "/" || url === "/health")) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", server: SERVER_NAME, version: SERVER_VERSION, tools: TOOLS.length }));
    return;
  }

  if (req.method === "POST" && url === "/mcp") {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      try {
        req.body = body ? JSON.parse(body) : {};
      } catch {
        req.body = {};
      }
      const server = createMcpServer();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("finish", () => transport.close());
      try {
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
      } catch (e) {
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: e.message }));
        }
      }
    });
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Not found" }));
});

httpServer.listen(PORT, () => {
  console.log(`${SERVER_NAME} v${SERVER_VERSION} listening on port ${PORT}`);
});
