<script lang="ts">
  import { onMount } from 'svelte';
  import type { PostMeta } from '../lib/posts';
  import { bootLines } from '../lib/shell/boot';
  import { completeCommand, createInterpreter } from '../lib/shell/interpreter';
  import { createTerminal, type Terminal } from '../lib/shell/terminal';
  import { HOME, buildTree, completePath } from '../lib/shell/vfs';

  interface Props {
    initialPosts: PostMeta[];
  }

  let { initialPosts }: Props = $props();
  let host: HTMLElement | undefined = $state();
  let cwd = HOME;

  onMount(() => {
    const element = host;
    if (!element) return;

    const root = buildTree(initialPosts);
    const interpreter = createInterpreter({
      getRoot: () => root,
      getCwd: () => cwd,
      setCwd: (path) => {
        cwd = path;
      },
      getPosts: () => initialPosts,
    });

    let terminal: Terminal | undefined;
    let cancelled = false;

    void bootLines(initialPosts).then((greeting) => {
      if (cancelled) return;

      terminal = createTerminal({
        host: element,
        greeting,
        getCwd: () => cwd,
        hostname: 'thomas@blog',
        complete: (prefix, firstToken) =>
          firstToken && !/[~/.]/.test(prefix)
            ? completeCommand(prefix)
            : completePath(root, cwd, prefix),
        onCommand: interpreter,
      });

      element.closest('.home-shell')?.classList.add('terminal-ready');
    });

    return () => {
      cancelled = true;
      terminal?.destroy();
    };
  });
</script>

<div bind:this={host} class="home-terminal"></div>
