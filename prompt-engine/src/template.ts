export class PromptError extends Error { override readonly name = 'PromptError'; }
type Node = { kind: 'text'; text: string } | { kind: 'value'; path: string; data: boolean } | { kind: 'partial'; name: string } | { kind: 'if' | 'unless' | 'each'; path: string; body: Node[] };
export type Values = Readonly<Record<string, unknown>>;
const NAME = '[A-Za-z_][\\w]*(?:\\.[A-Za-z_][\\w]*)*'; const TAG = /\{\{([\s\S]*?)\}\}/g; const own = (value: unknown, key: string) => (value !== null && typeof value === 'object' && Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined);
function parse(source: string): Node[] {
  const root: Node[] = []; const stack: { kind: string; body: Node[]; line: number }[] = [{ kind: '', body: root, line: 1 }]; let last = 0; const add = (node: Node) => stack.at(-1)!.body.push(node);
  for (const match of source.matchAll(TAG)) {
    const line = source.slice(0, match.index).split('\n').length; if (match.index > last) add({ kind: 'text', text: source.slice(last, match.index) }); last = match.index + match[0].length; const tag = match[1]!.trim(); let part: RegExpExecArray | null;
    if ((part = new RegExp(`^(${NAME})(\\s*\\|\\s*data)?$`).exec(tag))) add({ kind: 'value', path: part[1]!, data: Boolean(part[2]) }); else if ((part = /^>\s*([\w-]+)$/.exec(tag))) add({ kind: 'partial', name: part[1]! });
    else if ((part = new RegExp(`^#(if|unless|each)\\s+(${NAME})$`).exec(tag))) { const node = { kind: part[1] as 'if', path: part[2]!, body: [] as Node[] }; add(node); stack.push({ kind: node.kind, body: node.body, line }); }
    else if ((part = /^\/(if|unless|each)$/.exec(tag))) { if (stack.length === 1 || stack.at(-1)!.kind !== part[1]) throw new PromptError(`Line ${line}: {{/${part[1]}}} closes nothing.`); stack.pop(); } else throw new PromptError(`Line ${line}: {{${tag.slice(0, 40)}}} is not known.`);
  } if (last < source.length) add({ kind: 'text', text: source.slice(last) }); if (stack.length > 1) throw new PromptError(`Line ${stack.at(-1)!.line}: {{#${stack.at(-1)!.kind}}} is not closed.`); if (/\{\{|\}\}/.test(source.replace(TAG, ''))) throw new PromptError('A {{ or }} has no partner.'); return root;
}
/** A checked template. `{{name}}` inserts a value, `{{name | data}}` marks it as data from outside, `{{#if}}`, `{{#unless}}` and `{{#each}}` control parts, and `{{> name}}` inserts another template. Nothing in it is executed. */
export class Template {
  /** The variables it uses. */ readonly variables: readonly string[]; private readonly nodes: Node[];
  constructor(readonly source: string, private readonly partials: Readonly<Record<string, Template>> = {}) {
    this.nodes = parse(source); const names = new Set<string>(); const walk = (nodes: readonly Node[], inside: boolean) => { for (const node of nodes) { if (node.kind === 'partial') { if (!Object.hasOwn(partials, node.name)) throw new PromptError(`The part "${node.name}" does not exist.`); for (const name of partials[node.name]!.variables) names.add(name); } else if (node.kind !== 'text') { const first = node.path.split('.')[0]!; if (!inside || !['item', 'index'].includes(first)) names.add(first); if ('body' in node) walk(node.body, inside || node.kind === 'each'); } } }; walk(this.nodes, false); this.variables = [...names].sort();
  }
  /** Missing and unknown variables are errors, because a prompt with a hole fails silently. */
  render(values: Values = {}): string {
    const unknown = Object.keys(values).filter((name) => !this.variables.includes(name)); if (unknown.length) throw new PromptError(`Unknown variables: ${unknown.join(', ')}.`); const missing = this.variables.filter((name) => own(values, name) === undefined); if (missing.length) throw new PromptError(`Missing variables: ${missing.join(', ')}. Use null for an empty one.`); return this.write(this.nodes, values);
  }
  private write(nodes: readonly Node[], values: Values): string {
    return nodes.map((node): string => {
      if (node.kind === 'text') return node.text; if (node.kind === 'partial') { const part = this.partials[node.name]!; return part.write(part.nodes, values); } const value = node.path.split('.').reduce<unknown>((current, key) => own(current, key), values);
      if (node.kind === 'value') { if (value === undefined) throw new PromptError(`${node.path} does not exist.`); const text = value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value); return node.data ? asData(node.path, text) : text; }
      if (node.kind === 'each') { if (!Array.isArray(value)) throw new PromptError(`${node.path} must be a list.`); return value.map((item: unknown, at) => this.write(node.body, { ...values, item, index: at + 1 })).join(''); } const full = Array.isArray(value) ? value.length > 0 : Boolean(value); return full === (node.kind === 'if') ? this.write(node.body, values) : '';
    }).join('');
  }
}
/** Puts text from outside between marks that the text itself cannot close. This makes injected instructions less likely to work. It does not make them impossible. */
export function asData(name: string, text: string): string { const tag = `data_${name.replace(/\W/g, '_')}`; return `<${tag}>\n${text.replace(new RegExp(`<(?=\\s*/?\\s*${tag})`, 'gi'), '&lt;')}\n</${tag}>`; }
