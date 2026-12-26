import { normalizeForSearch } from './normalize.js';

export const DIALECTS = ['standard', 'gulf', 'egyptian', 'levantine', 'maghrebi', 'iraqi'] as const; export type Dialect = (typeof DIALECTS)[number];
// Words that are typical for one group. A word that several groups share counts for each of them.
const MARKERS: Record<Dialect, string> = {
  standard: 'الذي التي الذين اللذان سوف ليس ليست لقد إن أن كي لكن هذا هذه ذلك تلك ماذا لماذا أين كيف نحن أنتم حيث إذ عندما بينما أيضا يجب لن لم قد منذ جدا هؤلاء سنذهب أريد نريد',
  gulf: 'وش ايش ابغى ابي تبي نبي يبي يبغى تبغى نبغى ليش وين الحين مرة زين وايد شلونك كيفك هالحين ترى يالله خلاص عشان اللي مو مب ماني انتو عيال شفيك وشفيك علامك دحين اشبك ودي ودك هرجة يمدي يمديك قاعد جالس ابد كذا هنيه بعدين ياخي طيب',
  egyptian: 'ازيك ازاي عايز عايزة عاوز ايه ليه فين دلوقتي كده اوي قوي مش اللي ده دي دول بتاع بتاعي بتاعك امبارح النهارده بكره عشان علشان احنا انتو برضه خالص حاجة ماشي يعني بص هنروح',
  levantine: 'شو كيفك ليش وين هلق هلأ بدي بدك بدنا بدو كتير منيح منيحة هيك هون هونيك مو مش شي اللي لسا لسه عم رح مبارح بكرا انتو نحنا تبع تبعي قديش ليك عنجد معلش',
  maghrebi: 'واش بزاف كيفاش علاش فين دابا غادي ديال ديالي ديالك بغيت باش هاد هادي حنا نتوما مزيان شنو كاين كاينة ماشي برشا توة توا شنوة نحب ياسر راني راك خويا لاباس بصح درك',
  iraqi: 'شلونك شلون شكو ماكو اكو هواية هسه هسة وين ليش شنو اريد اني هاي هيچ چان خوش گاع عدنا عدكم يمعود زين هذوله باچر',
};
const TABLE = new Map<string, Dialect[]>(); for (const dialect of DIALECTS) for (const word of new Set(MARKERS[dialect].split(' ').map(normalizeForSearch))) TABLE.set(word, [...(TABLE.get(word) ?? []), dialect]);
const SHAPES: readonly (readonly [RegExp, Dialect, string])[] = [[/^ه(?:ن|ي|ت|ا)[ا-ي]{3,}$/u, 'egyptian', 'ه + verb'], [/^م[ا-ي]{3,}ش$/u, 'egyptian', 'م…ش'], [/^م[ا-ي]{3,}ش$/u, 'maghrebi', 'م…ش'], [/^كن?[تي][ا-ي]{3,}$/u, 'maghrebi', 'ك + verb']];
export interface DialectEstimate {
  /** `unknown` when the text does not say enough. */ dialect: Dialect | 'unknown'; /** How clear the signs are. It is not a probability. */ confidence: 'none' | 'low' | 'medium'; /** Share of the signs for each group, from 0 to 1. */ scores: Record<Dialect, number>; evidence: { word: string; dialects: readonly Dialect[] }[];
}
/** An estimate from typical words. Short texts, mixed texts and names say little, and neighbors share many words. Never use it to decide about a person. */
export function estimateDialect(text: string): DialectEstimate {
  const points = Object.fromEntries(DIALECTS.map((dialect) => [dialect, 0])) as Record<Dialect, number>; const evidence: DialectEstimate['evidence'] = [];
  for (const word of normalizeForSearch(text).split(' ')) { const found = TABLE.get(word) ?? (word.startsWith('و') ? TABLE.get(word.slice(1)) : undefined); if (found) { evidence.push({ word, dialects: found }); for (const dialect of found) points[dialect] += 1 / found.length; } else for (const [shape, dialect] of SHAPES) if (shape.test(word)) points[dialect] += 0.25; }
  // Everybody uses standard words, so they count little next to a dialect word.
  if (DIALECTS.some((dialect) => dialect !== 'standard' && points[dialect] >= 0.5)) points.standard *= 0.3; const total = Object.values(points).reduce((sum, value) => sum + value, 0); const order = [...DIALECTS].sort((a, b) => points[b] - points[a]); const [first, second] = [order[0]!, order[1]!]; const lead = points[first] - points[second];
  const scores = Object.fromEntries(DIALECTS.map((dialect) => [dialect, total ? Math.round((points[dialect] / total) * 1000) / 1000 : 0])) as Record<Dialect, number>; const clear = points[first] >= 0.5 && lead >= 0.25; return { dialect: clear ? first : 'unknown', confidence: !clear ? 'none' : points[first] >= 2 && lead >= 1.5 ? 'medium' : 'low', scores, evidence };
}
