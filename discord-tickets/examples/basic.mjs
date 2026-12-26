// The ticket store on its own, without connecting to Discord.
import { Database } from '@destructwar/discord-control';
import { TicketStore } from '@destructwar/discord-tickets';

const database = new Database(':memory:'); const store = new TicketStore(database); const guild = '123456789012345678';
const type = store.type(guild, store.addType(guild, 'Support'));
const ticket = store.reserve(type, '223456789012345678', 1);
store.opened(ticket.id, '323456789012345678', '423456789012345678');
console.log('Second ticket:', store.reserve(type, '223456789012345678', 1) ?? 'refused, the limit is 1');
store.claim(ticket.id, '523456789012345678'); store.close(ticket.id, '523456789012345678'); store.rate(ticket.id, 5);
const { opened, closed, averageRating } = store.statistics(guild);
console.log(`Opened ${opened}, closed ${closed}, rating ${averageRating}`);
database.close();
