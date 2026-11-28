import { performance } from 'node:perf_hooks';
import type {
  GraphRagSynthesisConfig,
  GraphRagSynthesisResult,
  RetrievalHit,
} from '../types/index.js';
import { EmbeddingProviderError } from './embeddings.js';

const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_GEMINI_MODEL = 'gemini-2.0-flash';
const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

export interface SynthesizeGraphRagParams {
  query: string;
  hits: RetrievalHit[];
  config: GraphRagSynthesisConfig;
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatLocation(hit: RetrievalHit): string {
  if (hit.range) {
    return `${hit.filePath}:${hit.range.start.line}-${hit.range.end.line}`;
  }
  return hit.filePath;
}

function buildContextPrompt(query: string, hits: RetrievalHit[]): {
  systemPrompt: string;
  userPrompt: string;
} {
  const systemPrompt = [
    'You are CodeAtlas GraphRAG assistant. Answer the user query strictly based on the provided source code context.',
    'Always cite exact file locations using the format filePath:startLine-endLine (or filePath when lines are unavailable).',
    'Do not invent symbols, file paths, or behaviors not present in the context.',
  ].join(' ');

  const contextBlocks = hits.map((hit, idx) => {
    const loc = formatLocation(hit);
    const expansionNote = hit.expansion?.isExpanded
      ? ` | Graph Discovery hop=${hit.expansion.hop} via=${hit.expansion.viaEdgeKind ?? 'EDGE'} path=${hit.expansion.path.join(' -> ')}`
      : '';
    return [
      `[${idx + 1}] ${hit.kind} ${hit.qualifiedName} (${loc})${expansionNote}`,
      hit.snippet || '(empty snippet)',
    ].join('\n');
  });

  const userPrompt = [
    `Query: ${query}`,
    '',
    'Retrieved Code Context:',
    contextBlocks.join('\n\n---\n\n'),
  ].join('\n');

  return { systemPrompt, userPrompt };
}

function extractCitations(
  answer: string,
  hits: RetrievalHit[],
): GraphRagSynthesisResult['citations'] {
  const matched = hits.filter((hit, idx) => {
    const marker = `[${idx + 1}]`;
    return (
      answer.includes(hit.filePath) ||
      answer.includes(hit.qualifiedName) ||
      answer.includes(marker)
    );
  });

  const selected = matched.length > 0 ? matched : hits.slice(0, Math.min(3, hits.length));
  return selected.map((hit) => ({
    nodeId: hit.nodeId,
    filePath: hit.filePath,
    ...(hit.range !== undefined
      ? { startLine: hit.range.start.line, endLine: hit.range.end.line }
      : {}),
  }));
}

/**
 * Tổng hợp câu trả lời GraphRAG có trích dẫn chính xác `filePath:startLine-endLine`
 * qua Gemini hoặc OpenAI bằng `fetch` thuần (BYOK — không bao giờ lưu hay log `apiKey`).
 */
export async function synthesizeGraphRagAnswer(
  params: SynthesizeGraphRagParams,
): Promise<GraphRagSynthesisResult> {
  const apiKey = params.config.apiKey?.trim();
  if (!apiKey) {
    throw new EmbeddingProviderError(
      'MISSING_API_KEY',
      `API key is required for GraphRAG synthesis with provider "${params.config.provider}".`,
    );
  }

  const startTime = performance.now();
  const { systemPrompt, userPrompt } = buildContextPrompt(params.query, params.hits);

  if (params.config.provider === 'openai') {
    const model = params.config.model?.trim() || DEFAULT_OPENAI_MODEL;
    const baseUrl = (params.config.apiBaseUrl?.trim() || DEFAULT_OPENAI_BASE_URL).replace(
      /\/+$/,
      '',
    );
    const endpoint = `${baseUrl}/chat/completions`;

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new EmbeddingProviderError(
        'SYNTHESIS_NETWORK_ERROR',
        `Failed to connect to OpenAI synthesis API (${endpoint}): ${message}`,
      );
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new EmbeddingProviderError(
        'SYNTHESIS_API_ERROR',
        `OpenAI synthesis API returned HTTP ${response.status}: ${detail || response.statusText}`,
        { status: response.status },
      );
    }

    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const answer = payload.choices?.[0]?.message?.content?.trim() ?? '';

    return {
      provider: 'openai',
      model,
      answer,
      citations: extractCitations(answer, params.hits),
      latencyMs: roundMs(performance.now() - startTime),
    };
  }

  if (params.config.provider === 'gemini') {
    const model = (params.config.model?.trim() || DEFAULT_GEMINI_MODEL).replace(
      /^models\//,
      '',
    );
    const baseUrl = (params.config.apiBaseUrl?.trim() || DEFAULT_GEMINI_BASE_URL).replace(
      /\/+$/,
      '',
    );
    const endpoint = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;

    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemPrompt }],
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: userPrompt }],
            },
          ],
          generationConfig: {
            temperature: 0.2,
          },
        }),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new EmbeddingProviderError(
        'SYNTHESIS_NETWORK_ERROR',
        `Failed to connect to Gemini synthesis API (${endpoint}): ${message}`,
      );
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new EmbeddingProviderError(
        'SYNTHESIS_API_ERROR',
        `Gemini synthesis API returned HTTP ${response.status}: ${detail || response.statusText}`,
        { status: response.status },
      );
    }

    const payload = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };
    const answer =
      payload.candidates?.[0]?.content?.parts
        ?.map((part) => part.text ?? '')
        .join('')
        .trim() ?? '';

    return {
      provider: 'gemini',
      model,
      answer,
      citations: extractCitations(answer, params.hits),
      latencyMs: roundMs(performance.now() - startTime),
    };
  }

  throw new EmbeddingProviderError(
    'UNSUPPORTED_SYNTHESIS_PROVIDER',
    `Unsupported synthesis provider: ${String(params.config.provider)}`,
  );
}
