// Stores and changes a checked setting, without connecting to Discord.
import { Database, Settings } from '@destructwar/discord-control';

const settings = new Settings(new Database(':memory:')).define({ id: 'music', title: 'Music', icon: 'music-note', settings: [{ key: 'volume', label: 'Volume', icon: 'volume', type: 'integer', default: 50, min: 0, max: 100, unit: '%' }] });
settings.onChange(({ label, value }) => console.log(`${label} is now ${value}`));
settings.set('123456789012345678', 'volume', '80', '223456789012345678');
try { settings.set('123456789012345678', 'volume', '500', '223456789012345678'); } catch (error) { console.log(error.message); }
