import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { InferenceMode, InferenceSource } from 'firebase/ai';
import ts from 'typescript';

const sourcePath = fileURLToPath(new URL('../src/hybridCore.ts', import.meta.url));
const source = readFileSync(sourcePath, 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const exports = {};
new Function('exports', compiled)(exports);

assert.equal(exports.selectFirebaseInferenceMode('prefer_on_device'), 'PREFER_ON_DEVICE');
assert.equal(exports.selectFirebaseInferenceMode('only_on_device'), 'ONLY_ON_DEVICE');
assert.equal(exports.selectFirebaseInferenceMode('only_cloud'), 'ONLY_IN_CLOUD');
for (const mode of ['prefer_on_device', 'only_on_device', 'only_cloud']) {
  assert.notEqual(InferenceMode[exports.selectFirebaseInferenceMode(mode)], undefined);
}
assert.equal(InferenceSource.ON_DEVICE, 'on_device');
assert.equal(InferenceSource.IN_CLOUD, 'in_cloud');

const prompt = exports.buildGroundedPrompt('  How many are low?  ', '{"products":[]}');
assert.match(prompt, /Inventory data available/);
assert.match(prompt, /Question: How many are low\?/);
assert.match(
  exports.buildGroundedPrompt('password=do-not-send Bearer abc.def', '{}'),
  /password=\[redacted\] Bearer \[redacted\]/,
);

const context = exports.buildInventoryContext('Is A-10 low in stock?', [
  { name: 'Widget', sku: 'A-10', stock_quantity: 2, reorder_threshold: 5, supplier_id: 99 },
  { name: 'Gizmo', sku: 'B-20', stock_quantity: 40, reorder_threshold: 5 },
], [{ name: 'North', total_capacity: 20, available_capacity: 7, location: 'private' }]);
assert.deepEqual(JSON.parse(context), {
  products: [{ name: 'Widget', sku: 'A-10', stock_quantity: 2, reorder_threshold: 5 }],
  low_stock_product_count: 1,
});
assert.doesNotMatch(context, /supplier_id/);
assert.doesNotMatch(context, /location/);
assert.deepEqual(JSON.parse(exports.buildInventoryContext('warehouse capacity?', [], [
  { name: 'North', total_capacity: 20, available_capacity: 7 },
])).warehouses, [{ name: 'North', total_capacity: 20, available_capacity: 7 }]);

let initialized = false;
let generatedPrompt = '';
const result = await exports.runHybridInference({
  question: 'Is Widget low?',
  context,
  mode: 'prefer_on_device',
}, () => ({
  initializeDeviceModel: () => { initialized = true; },
  generateContent: async (value) => {
    generatedPrompt = value;
    return { text: 'It is low.', inferenceSource: InferenceSource.ON_DEVICE };
  },
}));
assert.equal(initialized, true);
assert.equal(result.source, 'on-device');
assert.match(generatedPrompt, /Question: Is Widget low\?/);

const cloudResult = await exports.runHybridInference({
  question: 'What is the stock?',
  context,
  mode: 'only_cloud',
}, () => ({
  initializeDeviceModel: () => { throw new Error('cloud-only must not initialize device model'); },
  generateContent: async () => ({ text: 'Unknown.', inferenceSource: InferenceSource.IN_CLOUD }),
}));
assert.equal(cloudResult.source, 'cloud');

await assert.rejects(
  () => exports.runHybridInference({
    question: 'What is the stock?',
    context,
    mode: 'prefer_on_device',
  }, () => ({
    initializeDeviceModel: () => {},
    generateContent: async () => ({ text: 'Unknown.', inferenceSource: 'UNEXPECTED_SOURCE' }),
  })),
  /inference source/i,
);

const callOrder = [];
const deviceOnlyResult = await exports.runHybridInference({
  question: 'Is Widget low?',
  context,
  mode: 'only_on_device',
}, () => ({
  initializeDeviceModel: async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    callOrder.push('init');
  },
  generateContent: async () => {
    callOrder.push('generate');
    return { text: 'Yes.', inferenceSource: InferenceSource.ON_DEVICE };
  },
}));
assert.equal(deviceOnlyResult.source, 'on-device');
assert.deepEqual(callOrder, ['init', 'generate']);

console.log('PASS hybrid mode selection');
console.log('PASS grounded prompt and minimal product context');
console.log('PASS mocked Firebase model on-device and cloud inference');
console.log('PASS inference source validation and only_on_device init ordering');
