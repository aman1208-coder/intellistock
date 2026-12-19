export type HybridMode = 'prefer_on_device' | 'only_on_device' | 'only_cloud';
export type InferenceSource = 'on-device' | 'cloud';

export type FirebaseInferenceMode =
  | 'PREFER_ON_DEVICE'
  | 'ONLY_ON_DEVICE'
  | 'ONLY_IN_CLOUD';

export type HybridResult = {
  text: string;
  source: InferenceSource;
};

export type HybridModelAdapter = {
  initializeDeviceModel: (onProgress: (progress: number) => void) => void | Promise<void>;
  generateContent: (
    prompt: string,
    signal: AbortSignal,
  ) => Promise<{ text: string; inferenceSource: string | undefined }>;
};

export type HybridRequest = {
  question: string;
  context: string;
  mode: HybridMode;
  signal?: AbortSignal;
  onStatus?: (message: string) => void;
};

export type InventoryProduct = {
  name: string;
  sku?: string;
  stock_quantity: number;
  reorder_threshold: number;
};

export type InventoryWarehouse = {
  name: string;
  total_capacity: number;
  available_capacity: number;
};

export const SYSTEM_INSTRUCTION =
  'Answer only from the inventory data provided in the user prompt. If the data does not contain the answer, say exactly: "I don\'t have that data." Do not infer or invent facts.';

export function redactSensitiveQuestion(question: string): string {
  return question
    .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [redacted]')
    .replace(/\b(password|passcode|secret|token|api[_-]?key)\s*[:=]\s*["']?[^"',;\s]+/gi, '$1=[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted token]');
}

export function buildInventoryContext(
  question: string,
  products: InventoryProduct[],
  warehouses: InventoryWarehouse[] = [],
): string {
  const normalizedQuestion = question.toLocaleLowerCase();
  const lowStock = products.filter((product) => product.stock_quantity <= product.reorder_threshold);
  const matchingProducts = products.filter((product) => {
    const name = product.name.toLocaleLowerCase();
    const sku = product.sku?.toLocaleLowerCase();
    return normalizedQuestion.includes(name) || Boolean(sku && normalizedQuestion.includes(sku));
  });
  const stockQuestion = /\b(stock|inventory|reorder|low|available|quantity)\b/i.test(question);
  const warehouseQuestion = /\b(warehouse|capacity|space|dock)\b/i.test(question);
  const selected = matchingProducts.length > 0
    ? matchingProducts
    : stockQuestion
      ? lowStock.slice(0, 12)
      : [];

  return JSON.stringify({
    products: selected.map(({ name, sku, stock_quantity, reorder_threshold }) => ({
      name,
      sku,
      stock_quantity,
      reorder_threshold,
    })),
    ...(stockQuestion ? { low_stock_product_count: lowStock.length } : {}),
    ...(warehouseQuestion ? {
      warehouses: warehouses.slice(0, 10).map(({ name, total_capacity, available_capacity }) => ({
        name,
        total_capacity,
        available_capacity,
      })),
    } : {}),
  });
}

export function selectFirebaseInferenceMode(mode: HybridMode): FirebaseInferenceMode {
  switch (mode) {
    case 'only_on_device':
      return 'ONLY_ON_DEVICE';
    case 'only_cloud':
      return 'ONLY_IN_CLOUD';
    default:
      return 'PREFER_ON_DEVICE';
  }
}

export function buildGroundedPrompt(question: string, context: string): string {
  return `Inventory data available to answer this question:\n${context}\n\nQuestion: ${redactSensitiveQuestion(question).trim()}`;
}

export async function runHybridInference(
  request: HybridRequest,
  createModel: (mode: HybridMode) => HybridModelAdapter,
  timeoutMs = 120_000,
): Promise<HybridResult> {
  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      controller.abort();
      reject(new Error('AI request timed out. Please try again.'));
    }, timeoutMs);
  });
  let cancelReject: ((reason: Error) => void) | undefined;
  const cancellation = new Promise<never>((_, reject) => {
    cancelReject = reject;
  });
  const cancel = () => {
    controller.abort();
    cancelReject?.(new Error('AI request was cancelled.'));
  };
  request.signal?.addEventListener('abort', cancel, { once: true });

  const task = (async () => {
    if (request.signal?.aborted) {
      throw new Error('AI request was cancelled.');
    }

    const model = createModel(request.mode);
    if (request.mode !== 'only_cloud') {
      request.onStatus?.('Checking the on-device model; its first download may take several minutes.');
      const initialization = Promise.resolve(
        model.initializeDeviceModel((progress) => {
          const percentage = Math.max(0, Math.min(100, Math.round(progress * 100)));
          request.onStatus?.(`Preparing the on-device model (${percentage}%).`);
        }),
      );

      if (request.mode === 'only_on_device') {
        await initialization;
      } else {
        void initialization.catch(() => {
          request.onStatus?.('On-device inference is unavailable; Firebase will try the cloud model.');
        });
      }
    }
    if (controller.signal.aborted) {
      throw new Error('AI request was cancelled.');
    }

    const result = await model.generateContent(
      buildGroundedPrompt(request.question, request.context),
      controller.signal,
    );
    if (result.inferenceSource === 'on_device') {
      return { text: result.text, source: 'on-device' as const };
    }
    if (result.inferenceSource === 'in_cloud') {
      return { text: result.text, source: 'cloud' as const };
    }
    throw new Error('Firebase did not report the inference source; the answer was not displayed.');
  })();

  try {
    return await Promise.race([task, timeout, cancellation]);
  } catch (error) {
    if (request.signal?.aborted) {
      throw new Error('AI request was cancelled.');
    }
    throw error;
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
    request.signal?.removeEventListener('abort', cancel);
  }
}
