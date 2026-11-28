// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInterpreter } from './interpreter';
import { commonPrefix, createTerminal, type Line, type Terminal } from './terminal';
import { buildTree } from './vfs';

function setup(onCommand = vi.fn(async (input: string): Promise<Line[]> => [[{ text: `ran ${input}` }]])) {
  document.body.innerHTML = '';
  const host = document.createElement('div');
  document.body.append(host);

  const terminal = createTerminal({
    host,
    greeting: [[{ text: 'hello', tone: 'muted' }]],
    getCwd: () => '~',
    hostname: 'test',
    complete: (prefix, firstToken) =>
      firstToken ? ['help', 'history'].filter((name) => name.startsWith(prefix)) : ['blog/'],
    onCommand,
  });

  const input = host.querySelector<HTMLInputElement>('.terminal-input');
  const form = host.querySelector<HTMLFormElement>('.terminal-inputline');
  const body = host.querySelector<HTMLElement>('.terminal-body');
  if (!input || !form || !body) throw new Error('terminal did not render');

  return { terminal, host, input, form, body, onCommand };
}

async function submit(form: HTMLFormElement): Promise<void> {
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function lines(body: HTMLElement): string[] {
  return [...body.querySelectorAll('.terminal-line')].map((line) => line.textContent ?? '');
}

describe('createTerminal', () => {
  let terminal: Terminal | undefined;

  beforeEach(() => {
    terminal?.destroy();
    terminal = undefined;
  });

  it('renders the greeting, title, and a pinned input row', () => {
    const context = setup();
    terminal = context.terminal;

    expect(lines(context.body)).toEqual(['hello']);
    expect(context.host.querySelector('.terminal-title')?.textContent).toBe('test: ~');
    expect(context.input.getAttribute('aria-label')).toBe('Type a command');
    expect(context.form.contains(context.input)).toBe(true);
  });

  it('echoes the prompt and prints command output', async () => {
    const context = setup();
    terminal = context.terminal;

    context.input.value = 'ls';
    await submit(context.form);

    expect(context.onCommand).toHaveBeenCalledWith('ls');
    expect(lines(context.body)).toEqual(['hello', '~ $ ls', 'ran ls']);
    expect(context.input.value).toBe('');
  });

  it('completes a command on Tab', () => {
    const context = setup();
    terminal = context.terminal;

    context.input.value = 'he';
    context.input.setSelectionRange(2, 2);
    context.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));

    expect(context.input.value).toBe('help ');
  });

  it('walks history with the arrow keys', async () => {
    const context = setup();
    terminal = context.terminal;

    context.input.value = 'pwd';
    await submit(context.form);

    context.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(context.input.value).toBe('pwd');

    context.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(context.input.value).toBe('');
  });

  it('clears the scrollback on ctrl+l', () => {
    const context = setup();
    terminal = context.terminal;

    context.input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'l', ctrlKey: true, bubbles: true }),
    );

    expect(lines(context.body)).toEqual([]);
  });

  it('handles the history command itself', async () => {
    const context = setup();
    terminal = context.terminal;

    context.input.value = 'ls';
    await submit(context.form);
    context.input.value = 'history';
    await submit(context.form);

    const output = lines(context.body).join('\n');
    expect(output).toContain('1  ls');
    expect(context.onCommand).toHaveBeenCalledTimes(1);
  });

  it('removes the DOM when destroyed', () => {
    const context = setup();
    context.terminal.destroy();
    expect(context.host.querySelector('.terminal')).toBeNull();
  });

  it('repaints the prompt and title after cd', async () => {
    document.body.innerHTML = '';
    const host = document.createElement('div');
    document.body.append(host);

    let cwd = '~';
    const root = buildTree([]);
    const terminal = createTerminal({
      host,
      greeting: [],
      getCwd: () => cwd,
      hostname: 'test',
      complete: () => [],
      onCommand: createInterpreter({
        getRoot: () => root,
        getCwd: () => cwd,
        setCwd: (path) => {
          cwd = path;
        },
        getPosts: () => [],
      }),
    });

    const input = host.querySelector<HTMLInputElement>('.terminal-input');
    const form = host.querySelector<HTMLFormElement>('.terminal-inputline');
    if (!input || !form) throw new Error('terminal did not render');

    input.value = 'cd blog';
    await submit(form);

    expect(cwd).toBe('~/blog');
    expect(host.querySelector('.prompt-user')?.textContent).toBe('~/blog');
    expect(host.querySelector('.terminal-title')?.textContent).toBe('test: ~/blog');
    terminal.destroy();
  });
});

describe('commonPrefix', () => {
  it('folds shared leading text', () => {
    expect(commonPrefix(['blog/', 'b-post.md'])).toBe('b');
  });

  it('returns the whole value for a single match', () => {
    expect(commonPrefix(['blog/'])).toBe('blog/');
  });

  it('returns empty when nothing is shared', () => {
    expect(commonPrefix(['alpha', 'beta'])).toBe('');
    expect(commonPrefix([])).toBe('');
  });
});
