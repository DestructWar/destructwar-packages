import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client, GatewayIntentBits as I } from 'discord.js';
import fakes from '../../tools/fake-discord.cjs';
import { FatalError, connectClient } from '../dist/esm/index.js';

const context = (token = 'x') => { const reports = new Map(); const state = { invalid: 0, endings: [] }; return { state, reports, name: 'music', token, onStop: (task) => state.endings.push(task), report: (name, value) => reports.set(name, value), countInvalidRequest: () => { state.invalid += 1; } }; };
test('a real client reports servers and refused requests, and the application is checked', async () => {
  const fake = new fakes.FakeDiscord(); const guild = fake.guild(); const client = new Client({ intents: [I.Guilds] }); client.login = async () => { fake.connect(client); setTimeout(() => client.emit('clientReady', client), 5); }; const worker = context(); await connectClient(worker, client, { applicationId: fake.applicationId }); assert.equal(worker.reports.get('servers')(), 1);
  fake.fail('GET', /members/, { status: 403, code: 50001 }); await assert.rejects(client.guilds.cache.get(guild.id).members.fetch({ user: '1'.repeat(18), force: true })); assert.equal(worker.state.invalid, 1); await worker.state.endings[0]();
  const other = new Client({ intents: [] }); const second = new fakes.FakeDiscord(); other.login = async () => { second.connect(other); setTimeout(() => other.emit('clientReady', other), 5); }; await assert.rejects(connectClient(context(), other, { applicationId: '1' }), FatalError); await other.destroy();
});
test('a wrong or missing token is fatal, and the error does not show it', async () => { const client = new Client({ intents: [] }); await assert.rejects(connectClient(context('secret-value'), client), (error) => error instanceof FatalError && !error.message.includes('secret-value')); await assert.rejects(connectClient({ ...context(), token: undefined }, client), FatalError); });
