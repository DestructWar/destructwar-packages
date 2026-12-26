// A provider of your own that repeats the question, so the example needs no account and no network.
import { AI } from '@destructwar/ai-core';

const echo = { name: 'echo', model: 'echo-1', async *stream({ messages, model }) { for (const word of messages.at(-1).content.split(' ')) yield { type: 'text', text: `${word} ` }; yield { type: 'end', stop: 'end', usage: { inputTokens: 3, outputTokens: 3, cachedTokens: 0 }, model }; } };
const ai = new AI({ provider: echo }); const stream = ai.stream({ messages: [{ role: 'user', content: 'Hello from here' }] }); for await (const text of stream) console.log(text.trim()); const { model, stop } = await stream.result(); console.log(model, stop, ai.usage);
