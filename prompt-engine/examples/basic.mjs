import { Prompt, fitBudget, parseOutput } from '@destructwar/prompt-engine';

const prompt = new Prompt({ name: 'mood', version: '1.0.0', system: 'Name the mood of a message.', messages: [{ role: 'user', content: '{{message | data}}' }], output: { type: 'object', required: ['mood'], properties: { mood: { enum: ['good', 'bad'] } } } });
const { source, messages, output } = prompt.render({ message: 'Great day!' }); console.log(source); console.log(messages[0].content);
console.log(parseOutput('{"mood":"fine"}', output)); console.log(fitBudget([{ name: 'rules', text: 'Be kind.' }, { name: 'history', text: 'old '.repeat(100), priority: 1, shorten: 'start' }], { limit: 40 }).shortened);
