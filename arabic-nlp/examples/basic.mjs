import { estimateDialect, findText, normalizeForSearch, similarity } from '@destructwar/arabic-nlp';

const text = 'ذهبتُ إلى المَدرسةِ صباحًا'; console.log(normalizeForSearch(text));
for (const { start, end } of findText(text, 'مدرسة')) console.log(`Found: ${text.slice(start, end)}`);
console.log(`Similarity: ${similarity('محمد', 'محمود')}`); const { dialect, confidence, evidence } = estimateDialect('وش تسوي الحين؟'); console.log(`${dialect}, confidence ${confidence}, because of ${evidence.map(({ word }) => word).join(' ')}`);
