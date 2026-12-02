import type { PostMeta } from '../posts';

/**
 * The site as a tiny read-only filesystem. Paths are `~`-rooted so the shell
 * prompt can show `~`, `~/blog`, and so on without translating back and forth.
 */
export type Node = {
  name: string;
  kind: 'dir' | 'file';
  children?: Node[];
  href?: string;
  post?: PostMeta;
};

export const HOME = '~';

function byKindAndName(a: Node, b: Node): number {
  return Number(b.kind === 'dir') - Number(a.kind === 'dir') || a.name.localeCompare(b.name);
}

export function buildTree(posts: PostMeta[]): Node {
  const blog: Node = {
    name: 'blog',
    kind: 'dir',
    href: '/blog/',
    children: posts
      .map((post) => ({
        name: `${post.slug}.md`,
        kind: 'file' as const,
        href: `/posts/${post.slug}/`,
        post,
      }))
      .sort(byKindAndName),
  };

  const children: Node[] = [
    { name: 'whoami.md', kind: 'file', href: '/about/' },
    blog,
    { name: 'rss.xml', kind: 'file', href: '/rss.xml' },
  ];

  return {
    name: HOME,
    kind: 'dir',
    children: children.sort(byKindAndName),
  };
}

export function listChildren(node: Node): Node[] {
  return node.kind === 'dir' && node.children ? [...node.children].sort(byKindAndName) : [];
}

function pathSegments(path: string): string[] {
  return path
    .split('/')
    .filter((segment) => segment.length > 0 && segment !== HOME && segment !== '.');
}

function findNode(root: Node, segments: string[]): Node | undefined {
  let current: Node | undefined = root;
  for (const segment of segments) {
    current = current?.children?.find((child) => child.name === segment);
    if (!current) return undefined;
  }
  return current;
}

function canonicalPath(segments: string[]): string {
  return segments.length > 0 ? `${HOME}/${segments.join('/')}` : HOME;
}

export function resolvePath(
  root: Node,
  cwd: string,
  input: string,
): { path: string; node: Node } | { error: string } {
  const startsAtRoot = input.startsWith('/') || input === HOME || input.startsWith('~/');
  const segments = startsAtRoot ? [] : pathSegments(cwd);

  for (const segment of input.split('/')) {
    if (!segment || segment === '.' || segment === HOME) continue;
    if (segment === '..') {
      if (segments.length === 0) return { error: `path traverses above ${HOME}` };
      segments.pop();
      continue;
    }

    segments.push(segment);
    if (!findNode(root, segments)) return { error: `no such path: ${input}` };
  }

  const node = findNode(root, segments);
  if (!node) return { error: `no such path: ${input}` };
  return { path: canonicalPath(segments), node };
}

export function completePath(root: Node, cwd: string, prefix: string): string[] {
  const slashIndex = prefix.lastIndexOf('/');
  const directoryPart = slashIndex === -1 ? '' : prefix.slice(0, slashIndex + 1);
  const namePart = prefix.slice(slashIndex + 1);
  const directory = resolvePath(root, cwd, directoryPart || '.');

  if ('error' in directory || directory.node.kind !== 'dir') return [];

  return listChildren(directory.node)
    .filter((child) => child.name.startsWith(namePart))
    .map((child) => `${directoryPart}${child.name}${child.kind === 'dir' ? '/' : ''}`);
}
