import { describe, expect, it } from 'vitest';
import type { PostMeta } from '../posts';
import { buildTree, completePath, listChildren, resolvePath } from './vfs';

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

const root = buildTree(posts);

describe('buildTree', () => {
  it('puts directories first, then files', () => {
    expect(listChildren(root).map((node) => node.name)).toEqual(['blog', 'rss.xml', 'whoami.md']);
  });

  it('links each post to its route', () => {
    const blog = resolvePath(root, '~', 'blog');
    if ('error' in blog) throw new Error(blog.error);
    const file = resolvePath(root, '~', 'blog/a-post.md');
    if ('error' in file) throw new Error(file.error);

    expect(blog.node.href).toBe('/blog/');
    expect(file.node.href).toBe('/posts/a-post/');
  });
});

describe('resolvePath', () => {
  it('resolves ~, relative paths, and ..', () => {
    expect(resolvePath(root, '~', '~')).toMatchObject({ path: '~' });
    expect(resolvePath(root, '~', 'blog')).toMatchObject({ path: '~/blog' });
    expect(resolvePath(root, '~/blog', '..')).toMatchObject({ path: '~' });
    expect(resolvePath(root, '~/blog', 'a-post.md')).toMatchObject({ path: '~/blog/a-post.md' });
  });

  it('refuses to walk above home', () => {
    expect(resolvePath(root, '~', '..')).toMatchObject({ error: expect.any(String) });
  });

  it('reports missing paths', () => {
    expect(resolvePath(root, '~', 'nope')).toMatchObject({ error: expect.any(String) });
  });
});

describe('completePath', () => {
  it('completes directories with a slash', () => {
    expect(completePath(root, '~', 'b')).toEqual(['blog/']);
  });

  it('completes names inside a directory', () => {
    expect(completePath(root, '~', 'blog/a')).toEqual(['blog/a-post.md']);
  });

  it('keeps an explicit home prefix', () => {
    expect(completePath(root, '~', '~/blog/')).toEqual([
      '~/blog/a-post.md',
      '~/blog/b-post.md',
    ]);
  });

  it('returns nothing for an unknown directory', () => {
    expect(completePath(root, '~', 'nope/')).toEqual([]);
  });
});
