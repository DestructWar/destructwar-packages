// The "models" here are plain functions, so the example needs no account. Their results say nothing about real models.
import { compareEvaluations, defineDataset, evaluate } from '@destructwar/ai-eval';

const dataset = defineDataset({ name: 'sums', version: '1', cases: Array.from({ length: 30 }, (_, i) => ({ id: `sum-${i}`, input: `${i} + ${i}`, expected: i * 2, reference: 'computed' })) });
const scoring = { type: 'number' }; const add = async (input) => { const [a, b] = input.split(' + ').map(Number); return `The sum is ${a + b}`; };
const good = await evaluate(dataset, add, { name: 'adds', scoring }); const poor = await evaluate(dataset, async () => '10', { name: 'always 10', scoring });
for (const { model, accuracy } of [good, poor]) console.log(`${model}: ${accuracy.correct} of ${accuracy.total}, true rate between ${accuracy.low} and ${accuracy.high}`); console.log(compareEvaluations(poor, good).verdict);
