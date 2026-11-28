import type { PostMeta } from '../posts';
import type { Line, Segment } from './terminal';
import { HOME, listChildren, resolvePath, type Node } from './vfs';

const INTRO =
  'Thomas — data practitioner with 6+ years building production-grade data systems and ' +
  'ML-powered tooling. I write about data engineering, ML, and the tools I use along the way.';

const COMMANDS: Array<{ name: string; summary: string }> = [
  { name: 'ls', summary: 'list directory contents (-l for dates)' },
  { name: 'cd', summary: 'change directory' },
  { name: 'pwd', summary: 'print the working directory' },
  { name: 'cat', summary: 'print a post' },
  { name: 'open', summary: 'navigate to a page or URL' },
  { name: 'whoami', summary: 'print a short introduction' },
  { name: 'history', summary: 'print previous commands' },
  { name: 'clear', summary: 'clear the scrollback' },
  { name: 'help', summary: 'list commands' },
];

export type InterpreterOptions = {
  getRoot: () => Node;
  getCwd: () => string;
  setCwd: (path: string) => void;
  getPosts: () => PostMeta[];
  navigate?: (href: string) => void;
  openExternal?: (href: string) => void;
};

const shortDate = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: '2-digit',
  timeZone: 'UTC',
});

function isExternal(value: string): boolean {
  return /^(https?:\/\/|mailto:)/i.test(value);
}

function entrySegment(entry: Node): Segment {
  return {
    text: `${entry.name}${entry.kind === 'dir' ? '/' : ''}`,
    ...(entry.kind === 'dir' ? { tone: 'dir' as const } : {}),
    ...(entry.href ? { href: entry.href } : {}),
  };
}

function renderMarkdown(text: string): Line[] {
  let inFence = false;

  return text
    .replace(/\n$/, '')
    .split('\n')
    .map((raw) => {
      if (raw.startsWith('```')) {
        inFence = !inFence;
        return [{ text: raw, tone: 'muted' }];
      }
      if (inFence) return [{ text: raw, tone: 'muted' }];

      const heading = /^#{1,6}\s+(.+)$/.exec(raw);
      if (heading) return [{ text: heading[1] ?? raw, tone: 'bold' }];

      return [{ text: raw }];
    });
}

export function completeCommand(prefix: string): string[] {
  return COMMANDS.map((command) => command.name)
    .filter((name) => name.startsWith(prefix))
    .sort();
}

export function createInterpreter(options: InterpreterOptions) {
  const navigate = options.navigate ?? ((href: string) => window.location.assign(href));
  const openExternal =
    options.openExternal ??
    ((href: string) => {
      window.open(href, '_blank', 'noopener,noreferrer');
    });

  return async function run(input: string): Promise<Line[]> {
    const [name = '', ...args] = input.trim().split(/\s+/);
    const command = name.toLowerCase();
    const root = options.getRoot();
    const cwd = options.getCwd();

    switch (command) {
      case 'ls': {
        const long = args.includes('-l');
        const target = args.find((arg) => arg !== '-l') ?? '.';
        const resolved = resolvePath(root, cwd, target);

        if ('error' in resolved) return [[{ text: `ls: ${resolved.error}`, tone: 'error' }]];

        const node = resolved.node;
        if (node.kind === 'file') return [[entrySegment(node)]];

        const entries = listChildren(node);
        if (entries.length === 0) return [[{ text: '(empty)', tone: 'muted' }]];

        if (!long) {
          const line: Line = [];
          entries.forEach((entry, index) => {
            if (index > 0) line.push({ text: '  ' });
            line.push(entrySegment(entry));
          });
          return [line];
        }

        return entries.map((entry) => {
          const date = entry.post ? shortDate.format(new Date(entry.post.data.date)) : '';
          return [{ text: date.padEnd(6), tone: 'muted' }, { text: '  ' }, entrySegment(entry)];
        });
      }

      case 'cd': {
        const target = args[0] ?? HOME;
        const resolved = resolvePath(root, cwd, target);

        if ('error' in resolved) return [[{ text: `cd: ${resolved.error}`, tone: 'error' }]];
        if (resolved.node.kind !== 'dir') {
          return [[{ text: `cd: ${target}: not a directory`, tone: 'error' }]];
        }

        options.setCwd(resolved.path);
        return [];
      }

      case 'pwd':
        return [[{ text: cwd }]];

      case 'cat': {
        const target = args[0];
        if (!target) return [[{ text: 'cat: missing file operand', tone: 'error' }]];

        const resolved = resolvePath(root, cwd, target);
        if ('error' in resolved) return [[{ text: `cat: ${resolved.error}`, tone: 'error' }]];
        if (resolved.node.kind === 'dir') {
          return [[{ text: `cat: ${target}: is a directory`, tone: 'error' }]];
        }
        if (!resolved.node.post) {
          return [[{ text: `cat: ${target}: not a post (try open ${target})`, tone: 'error' }]];
        }

        try {
          const response = await fetch(`/posts/${resolved.node.post.slug}.json`);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const payload = (await response.json()) as { text?: unknown };
          if (typeof payload.text !== 'string') throw new Error('invalid response');
          return renderMarkdown(payload.text);
        } catch {
          return [[{ text: `cat: unable to load ${target}`, tone: 'error' }]];
        }
      }

      case 'open': {
        const target = args[0];
        if (!target) return [[{ text: 'open: usage: open <path|url>', tone: 'error' }]];

        if (isExternal(target)) {
          openExternal(target);
          return [[{ text: `opened ${target}`, tone: 'muted' }]];
        }

        const resolved = resolvePath(root, cwd, target);
        if ('error' in resolved) {
          if (!target.startsWith('/')) {
            return [[{ text: `open: ${resolved.error}`, tone: 'error' }]];
          }
          navigate(target);
          return [[{ text: `opened ${target}`, tone: 'muted' }]];
        }

        if (!resolved.node.href) {
          return [[{ text: `open: no route for ${target}`, tone: 'error' }]];
        }

        navigate(resolved.node.href);
        return [[{ text: `opened ${resolved.node.href}`, tone: 'muted' }]];
      }

      case 'whoami':
        return [[{ text: INTRO }]];

      case 'help':
        return [
          ...COMMANDS.map((entry) => [
            { text: entry.name.padEnd(8), tone: 'accent' as const },
            { text: entry.summary },
          ]),
          [],
          [{ text: 'tab completes · ↑/↓ history · ctrl+l clears', tone: 'muted' }],
        ];

      default:
        return [
          [{ text: `command not found: ${name}`, tone: 'error' }],
          [{ text: "type 'help' for a list of commands", tone: 'muted' }],
        ];
    }
  };
}
