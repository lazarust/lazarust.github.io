import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PostMeta } from '../posts';
import { createInterpreter } from './interpreter';
import type { Line } from './terminal';
import { buildTree } from './vfs';

const posts: PostMeta[] = [
  {
    slug: 'b-post',
    data: { title: 'B', description: '', date: '2024-01-02T00:00:00.000Z', categories: [] },
  },
  {
    slug: 'a-post',
    data: { title: 'A', description: '', date: '2024-01-01T00:00:00.000Z', categories: [] },
  },
];

function text(lines: Line[]): string {
  return lines.map((line) => line.map((segment) => segment.text).join('')).join('\n');
}

function setup(start = '~') {
  const state = { cwd: start };
  const navigate = vi.fn();
  const openExternal = vi.fn();
  const root = buildTree(posts);
  const run = createInterpreter({
    getRoot: () => root,
    getCwd: () => state.cwd,
    setCwd: (path) => {
      state.cwd = path;
    },
    getPosts: () => posts,
    navigate,
    openExternal,
  });

  return { run, state, navigate, openExternal };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ls', () => {
  it('lists directories first with a trailing slash', async () => {
    const { run } = setup();
    expect(text(await run('ls'))).toBe('blog/  rss.xml  whoami.md');
  });

  it('links entries that have a route', async () => {
    const { run } = setup();
    const line = (await run('ls'))[0] ?? [];
    expect(line.find((segment) => segment.text === 'blog/')?.href).toBe('/blog/');
    expect(line.find((segment) => segment.text === 'whoami.md')?.href).toBe('/about/');
  });

  it('prints one dated line per post in long mode', async () => {
    const { run } = setup();
    const output = text(await run('ls -l blog'));
    expect(output).toContain('Jan 01  a-post.md');
    expect(output).toContain('Jan 02  b-post.md');
  });

  it('reports missing paths', async () => {
    const { run } = setup();
    expect(text(await run('ls nope'))).toContain('no such path');
  });
});

describe('cd and pwd', () => {
  it('changes directory and prints it', async () => {
    const { run, state } = setup();
    expect(await run('cd blog')).toEqual([]);
    expect(state.cwd).toBe('~/blog');
    expect(text(await run('pwd'))).toBe('~/blog');
  });

  it('returns home with no argument', async () => {
    const { run, state } = setup('~/blog');
    await run('cd');
    expect(state.cwd).toBe('~');
  });

  it('rejects files and paths above home', async () => {
    const { run } = setup();
    expect(text(await run('cd whoami.md'))).toContain('not a directory');
    expect(text(await run('cd ..'))).toContain('traverses above');
  });
});

describe('cat', () => {
  it('fetches a post and strips markdown headings', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ text: '# Hello\n\nbody' }) })),
    );
    const { run } = setup();

    const lines = await run('cat blog/a-post.md');
    expect(text(lines)).toBe('Hello\n\nbody');
    expect(lines[0]).toEqual([{ text: 'Hello', tone: 'bold' }]);
    expect(fetch).toHaveBeenCalledWith('/posts/a-post.json');
  });

  it('renders markdown links and bare URLs as clickable segments', async () => {
    const md = [
      '## Using [Zed](https://zed.dev)',
      'Try [Obsidian](https://obsidian.md/) and https://bsky.app/profile/lazarust.bsky.social!',
      'See <https://example.com> or [about](/about/) or [bad](javascript:alert(1)).',
      'Inline code `[not a link](https://example.com)` stays literal.',
      '```yml',
      'site_url: https://example.com',
      '```',
    ].join('\n');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ text: md }) })),
    );
    const { run } = setup();

    const lines = await run('cat blog/a-post.md');

    expect(lines[0]).toEqual([
      { text: 'Using ', tone: 'bold' },
      { text: 'Zed', href: 'https://zed.dev', tone: 'bold' },
    ]);
    expect(lines[1]).toEqual([
      { text: 'Try ' },
      { text: 'Obsidian', href: 'https://obsidian.md/' },
      { text: ' and ' },
      {
        text: 'https://bsky.app/profile/lazarust.bsky.social',
        href: 'https://bsky.app/profile/lazarust.bsky.social',
      },
      { text: '!' },
    ]);
    expect(lines[2]).toEqual([
      { text: 'See ' },
      { text: 'https://example.com', href: 'https://example.com' },
      { text: ' or ' },
      { text: 'about', href: '/about/' },
      { text: ' or [bad](javascript:alert(1)).' },
    ]);
    expect(lines[3]).toEqual([
      { text: 'Inline code `[not a link](https://example.com)` stays literal.' },
    ]);
    expect(lines[5]).toEqual([{ text: 'site_url: https://example.com', tone: 'muted' }]);
  });

  it('rejects non-post files', async () => {
    const { run } = setup();
    expect(text(await run('cat whoami.md'))).toContain('not a post');
  });

  it('reports fetch failures', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500 })));
    const { run } = setup();
    expect(text(await run('cat blog/a-post.md'))).toContain('unable to load');
  });
});

describe('open', () => {
  it('navigates to a route', async () => {
    const { run, navigate } = setup();
    await run('open blog');
    expect(navigate).toHaveBeenCalledWith('/blog/');
  });

  it('opens external URLs in a new tab', async () => {
    const { run, openExternal } = setup();
    await run('open https://example.com');
    expect(openExternal).toHaveBeenCalledWith('https://example.com');
  });

  it('requires an argument', async () => {
    const { run } = setup();
    expect(text(await run('open'))).toContain('usage');
  });
});

describe('help and errors', () => {
  it('lists every command', async () => {
    const { run } = setup();
    const output = text(await run('help'));
    for (const name of ['ls', 'cd', 'pwd', 'cat', 'open', 'whoami', 'help']) {
      expect(output).toContain(name);
    }
  });

  it('suggests help for unknown commands', async () => {
    const { run } = setup();
    expect(text(await run('nope'))).toBe(
      "command not found: nope\ntype 'help' for a list of commands",
    );
  });
});
