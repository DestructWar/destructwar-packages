// Finds a song with a source of your own, without Discord and FFmpeg.
import { SearchEngine, formatTime, matchScore, songLink } from '@destructwar/discord-music';

const songs = [{ title: 'Blue Sky', durationMs: 185_000 }, { title: 'أغنية المساء', durationMs: 242_000 }];
const source = { name: 'example', search: async (query) => songs.map((song) => ({ id: song.title, artist: null, url: null, source: { type: 'library', path: `${song.title}.mp3` }, ...song, score: matchScore(query, song.title) })).filter(({ score }) => score > 0.5) };
const engine = new SearchEngine({ sources: [source] });
for (const text of ['blue sky', 'اغنيه المساء', 'unknown']) { const track = await engine.find(text); console.log(`${text}: ${track ? `${songLink(track)} ${formatTime(track.durationMs)}` : 'nothing found'}`); }
