import { createFirebaseModel, isFirebaseConfigured } from './firebase';
import { runHybridInference, type HybridRequest, type HybridResult } from './hybridCore';

export { isFirebaseConfigured };
export type { HybridMode, InferenceSource } from './hybridCore';

export async function askHybridAi(request: HybridRequest): Promise<HybridResult> {
  return runHybridInference(request, (mode) => {
    const model = createFirebaseModel(mode);
    return {
      initializeDeviceModel: (onProgress) => model.initializeDeviceModel(onProgress),
      generateContent: async (prompt, signal) => {
        const result = await model.generateContent(prompt, { signal });
        return {
          text: result.response.text(),
          inferenceSource: result.response.inferenceSource,
        };
      },
    };
  });
}
