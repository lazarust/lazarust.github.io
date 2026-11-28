import type { APIRoute } from 'astro';
import { getPublishedPosts } from '../../lib/posts';

export async function getStaticPaths() {
  const posts = await getPublishedPosts();
  return posts.map((post) => ({
    params: { slug: post.id },
    props: { text: post.body ?? post.data.description ?? '' },
  }));
}

export const GET: APIRoute = ({ props }) => {
  const { text } = props as { text: string };
  return new Response(JSON.stringify({ text }), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
};
