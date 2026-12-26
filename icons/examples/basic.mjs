import { musicNoteIcon, toSvg } from '@destructwar/icons';
import { EmojiMap } from '@destructwar/icons/discord';
import { searchIcons } from '@destructwar/icons/registry';

console.log(toSvg(musicNoteIcon, { size: 24, color: '#B8B8B8' }));
console.log(searchIcons('تذكرة', { limit: 3 }).map((icon) => icon.name));
console.log(JSON.stringify(new EmojiMap({}).text('play')), 'means text only, because nothing is uploaded yet');
