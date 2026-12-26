import { allIcons, categories } from './data/all.js';
import type { Icon } from './icon.js';

export { allIcons, categories };
export type IconCategory = (typeof categories)[number];

/** Extra search words, in English and Arabic, for common Discord tasks. */
const KEYWORDS: Record<string, string> = {
  add: 'new create plus اضافة إضافة انشاء', remove: 'delete minus ازالة إزالة حذف', check: 'success done confirm تاكيد نجاح', cancel: 'fail deny reject الغاء رفض', settings: 'config options اعدادات',
  search: 'find lookup بحث', edit: 'rename change تعديل', lock: 'private secure قفل خاص', clock: 'time temporary وقت مؤقت', star: 'favorite rating مفضلة تقييم', alert: 'warning error تنبيه', up: 'promote upload ترقية', down: 'demote download تنزيل', move: 'transfer نقل',
  ban: 'block forbid حظر باند', boot: 'kick طرد', prison: 'jail سجن', gavel: 'moderation punish ادارة عقوبة', handcuffs: 'arrest detain اعتقال', user: 'member profile عضو', users: 'members group اعضاء', crown: 'owner مالك', role: 'rank رتبة رول', ticket: 'support تذكرة',
  'raised-hand': 'claim استلام', headset: 'support دعم', transcript: 'log history سجل', channel: 'text قناة روم', 'voice-channel': 'صوتي', bot: 'robot بوت', shield: 'protection security حماية', message: 'chat رسالة', envelope: 'mail dm رسالة بريد', pigeon: 'zajel زاجل', bell: 'notification اشعار',
  inbox: 'received الوارد', 'paper-plane': 'send ارسال', 'music-note': 'song موسيقى اغنية', play: 'resume تشغيل', pause: 'ايقاف مؤقت', skip: 'next تخطي', stop: 'ايقاف', repeat: 'loop تكرار', shuffle: 'random عشوائي', 'volume-up': 'louder رفع الصوت', 'volume-down': 'quieter خفض الصوت',
  equalizer: 'filter فلتر', loudspeaker: 'bass bassboost', lightning: 'nightcore fast', 'retro-sun': 'vaporwave', 'slow-motion': 'slowmode slowed', 'studio-microphone': 'karaoke كاريوكي', 'treble-clef': 'treble', 'sound-orbit': '8d', 'sine-wave': 'soft', microphone: 'mute voice مايك', heart: 'favorite مفضلة',
  database: 'storage قاعدة بيانات', backup: 'restore نسخة احتياطية', restart: 'reload اعادة تشغيل', trash: 'delete حذف', broom: 'clear purge مسح', home: 'main الرئيسية', gift: 'giveaway هدية', dice: 'random نرد', palette: 'color لون', language: 'translate لغة', refresh: 'reload تحديث', server: 'host سيرفر',
  blend: 'grayscale filter', 'avatar-frame': 'avatar صورة افتار', 'banner-image': 'banner بنر', 'warning-triangle': 'warn تحذير', eye: 'view عرض', 'eye-off': 'hide anonymous اخفاء مجهول', megaphone: 'announce broadcast اعلان', invite: 'link دعوة', timer: 'timeout ميوت مؤقت',
};

const byName = new Map(allIcons.map((icon) => [icon.name, icon]));
const normalize = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u0640\u064b-\u065f\u0670]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
const index = allIcons.map((icon) => {
  const parts = icon.name.split('-');
  const keys = [icon.name, ...parts, parts.slice(0, -1).join('-')].flatMap((key) => (Object.hasOwn(KEYWORDS, key) ? [KEYWORDS[key]!] : []));
  return { icon, name: icon.name.replaceAll('-', ' '), words: normalize(`${icon.name.replaceAll('-', ' ')} ${icon.category} ${keys.join(' ')}`).split(/\s+/) };
});

export function getIcon(name: string): Icon | undefined {
  return byName.get(name);
}

/** Finds icons in which every search word matches. Exact names come first, then shorter names. */
export function searchIcons(query: string, { category, limit = 50 }: { category?: IconCategory; limit?: number } = {}): Icon[] {
  const text = normalize(query.slice(0, 100)).replaceAll('-', ' ').trim();
  const terms = text.split(/\s+/).filter(Boolean);
  const rank = ({ name }: { name: string }) => (name === text ? 0 : name.startsWith(text) ? 1 : 2);
  return index
    .filter(({ icon, words }) => (!category || icon.category === category) && terms.every((term) => words.some((word) => word.startsWith(term))))
    .sort((a, b) => rank(a) - rank(b) || a.name.length - b.name.length || a.name.localeCompare(b.name))
    .slice(0, limit).map(({ icon }) => icon);
}
