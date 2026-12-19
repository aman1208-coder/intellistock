import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';
import { askChatbot, fetchJson, type ChatbotResponse, type DemandForecast, type Product, type UserRole, type Warehouse } from './api';
import { askHybridAi, isFirebaseConfigured, type HybridMode, type InferenceSource } from './hybridAi';
import { buildInventoryContext } from './hybridCore';

type ChatRole = 'assistant' | 'user';

type ChatMessage = {
  id: string;
  role: ChatRole;
  text: string;
  kind?: string;
  sources?: string[];
  aiSource?: InferenceSource;
  isError?: boolean;
};

const previewSuggestions = [
  'Which items are low in stock?',
  'Show me zero-stock items',
  'Check warehouse capacity',
  'Why is the app slow right now?',
  'Any suspicious activity?',
];

const validModes: HybridMode[] = ['prefer_on_device', 'only_on_device', 'only_cloud'];

function isHybridMode(value: string): value is HybridMode {
  return (validModes as readonly string[]).includes(value);
}

function readSavedMode(): HybridMode {
  try {
    const savedMode = window.localStorage.getItem('intellistock:hybrid-ai-mode');
    return savedMode && isHybridMode(savedMode) ? savedMode : 'prefer_on_device';
  } catch {
    return 'prefer_on_device';
  }
}

function isLowConfidenceOutOfScope(response: ChatbotResponse): boolean {
  return response.kind === 'out_of_scope'
    && typeof response.classifier_confidence === 'number'
    && typeof response.confidence_threshold === 'number'
    && response.classifier_confidence < response.confidence_threshold;
}

async function buildAiContext(question: string, products: Product[], warehouses: Warehouse[]): Promise<string> {
  const context = [buildInventoryContext(question, products, warehouses)];
  const normalizedQuestion = question.toLocaleLowerCase();
  const forecastQuestion = /\b(forecast|predicted demand|run out)\b/i.test(question);
  const matchedProduct = products.find((product) => {
    const name = product.name.toLocaleLowerCase();
    const sku = product.sku?.toLocaleLowerCase();
    return normalizedQuestion.includes(name) || Boolean(sku && normalizedQuestion.includes(sku));
  });

  if (forecastQuestion && matchedProduct) {
    const forecast = await fetchJson<DemandForecast>(`/api/ai/forecast/${matchedProduct.id}`);
    context.push(JSON.stringify({
      forecast: {
        product_name: forecast.product_name,
        sku: forecast.sku,
        current_stock: forecast.current_stock,
        forecast_total_demand: forecast.forecast_total_demand,
        reorder_point: forecast.reorder_point,
        recommended_order_quantity: forecast.recommended_order_quantity,
        should_reorder: forecast.should_reorder,
      },
    }));
  }
  return context.join('\n');
}

export default function Chatbot({
  products,
  warehouses,
  role,
}: {
  products?: Product[];
  warehouses?: Warehouse[];
  role: UserRole;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [aiStatus, setAiStatus] = useState('');
  const [mode, setMode] = useState<HybridMode>(readSavedMode);
  const [modeStorageError, setModeStorageError] = useState(false);
  const aiAbortController = useRef<AbortController | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'Ask about a product SKU, low stock, warehouse capacity, or pending reorders.',
    },
  ]);

  useEffect(() => {
    try {
      window.localStorage.setItem('intellistock:hybrid-ai-mode', mode);
      setModeStorageError(false);
    } catch {
      setModeStorageError(true);
    }
  }, [mode]);

  const submitQuestion = async (questionOverride?: string, forceAi = false) => {
    const question = (questionOverride ?? input).trim();
    if (!question || isLoading) {
      return;
    }

    setMessages((current) => [...current, { id: crypto.randomUUID(), role: 'user', text: question }]);
    setInput('');
    setIsLoading(true);
    setAiStatus('');

    const askAi = async () => {
      const controller = new AbortController();
      aiAbortController.current = controller;
      setIsAiLoading(true);
      setAiStatus('Preparing Firebase AI Logic…');
      try {
        const result = await askHybridAi({
          question,
          context: await buildAiContext(question, products ?? [], warehouses ?? []),
          mode,
          signal: controller.signal,
          onStatus: setAiStatus,
        });
        setMessages((current) => [
          ...current,
          { id: crypto.randomUUID(), role: 'assistant', text: result.text, aiSource: result.source },
        ]);
      } finally {
        aiAbortController.current = null;
        setIsAiLoading(false);
        setAiStatus('');
      }
    };

    try {
      if (forceAi) {
        await askAi();
        return;
      }

      const response = await askChatbot(question);
      if (isLowConfidenceOutOfScope(response) && isFirebaseConfigured()) {
        await askAi();
        return;
      }
      const answer = response.answer || 'I could not find a relevant answer in the live inventory state.';
      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          text: answer,
          kind: response.kind,
          sources: response.sources ?? [],
        },
      ]);
    } catch (error) {
      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          text: error instanceof Error ? error.message : 'The assistant is unavailable right now.',
          isError: true,
        },
      ]);
    } finally {
      setIsLoading(false);
      setIsAiLoading(false);
      aiAbortController.current = null;
      setAiStatus('');
    }
  };

  return (
    <>
      <motion.button
        type="button"
        className="chat-toggle"
        whileHover={{ scale: 1.02 }}
        whileTap={{ scale: 0.98 }}
        onClick={() => setIsOpen((current) => !current)}
      >
        {isOpen ? 'Hide assistant' : 'Open assistant'}
      </motion.button>

      <AnimatePresence>
        {isOpen && (
          <motion.aside
            className="chat-drawer glass-panel"
            initial={{ opacity: 0, y: 32, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.96 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          >
            <div className="chat-header">
              <div>
                <span className="eyebrow">AI assistant</span>
                <h3>Inventory copilot</h3>
              </div>
            </div>

            <label className="chat-mode-control">
              <span>Firebase inference mode</span>
              <select value={mode} onChange={(event) => setMode(event.target.value as HybridMode)}>
                <option value="prefer_on_device">Prefer on-device</option>
                <option value="only_on_device">Only on-device</option>
                <option value="only_cloud">Only cloud</option>
              </select>
            </label>
            <p className="chat-ai-note">
              AI context comes only from inventory rows loaded for this {role.toLowerCase()} session. Cloud fallback sends
              that minimal context to Firebase.
            </p>
            {modeStorageError && <p className="chat-ai-note" role="status">Mode preference could not be saved in this browser.</p>}

            <div className="chat-suggestions">
              {previewSuggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="chip"
                  disabled={isLoading}
                  onClick={() => void submitQuestion(suggestion)}
                >
                  {suggestion}
                </button>
              ))}
            </div>

            <div className="chat-messages" aria-live="polite">
              {messages.map((message) => (
                <div key={message.id} className={`chat-bubble ${message.role}${message.isError ? ' error' : ''}`}>
                  {message.text}
                  {message.aiSource && (
                    <small className="chat-answer-meta">{message.aiSource === 'on-device' ? 'On-device' : 'Cloud'}</small>
                  )}
                  {message.role === 'assistant' && message.kind && (
                    <small className="chat-answer-meta">
                      {message.kind}{message.sources?.length ? ` · ${message.sources.join(', ')}` : ''}
                    </small>
                  )}
                </div>
              ))}
              {isLoading && (
                <div className="chat-bubble assistant" role="status">
                  {isAiLoading ? aiStatus || 'Waiting for Firebase AI Logic…' : 'Checking live inventory and system state…'}
                </div>
              )}
            </div>

            <div className="chat-input-row">
              <input
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    void submitQuestion();
                  }
                }}
                placeholder={products?.[0]?.sku ? `Ask about ${products[0].sku} or low stock...` : 'Ask about stock levels...'}
                disabled={isLoading}
              />
              <button type="button" className="primary" onClick={() => void submitQuestion()} disabled={isLoading}>
                Send
              </button>
              <button type="button" onClick={() => void submitQuestion(undefined, true)} disabled={isLoading}>
                Ask AI
              </button>
              {isAiLoading && (
                <button type="button" onClick={() => aiAbortController.current?.abort()}>
                  Cancel
                </button>
              )}
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  );
}
