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
  const scrollback = host.querySelector<HTMLElement>('.terminal-scrollback');
  const output = host.querySelector<HTMLElement>('.terminal-output');
  if (!input || !form || !body || !scrollback || !output) throw new Error('terminal did not render');

  return { terminal, host, input, form, body, scrollback, output, onCommand };
}

function mockScrollMetrics(el: HTMLElement, { clientHeight, scrollHeight }: { clientHeight: number; scrollHeight: number }) {
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight });
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight });
}

async function submit(form: HTMLFormElement): Promise<void> {
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function lines(container: HTMLElement): string[] {
  return [...container.querySelectorAll('.terminal-line')].map((line) => line.textContent ?? '');
}

describe('createTerminal', () => {
  let terminal: Terminal | undefined;

  beforeEach(() => {
    terminal?.destroy();
    terminal = undefined;
  });

  it('renders the greeting, title, and an inline input row inside the scroll body', () => {
    const context = setup();
    terminal = context.terminal;

    expect(lines(context.output)).toEqual(['hello']);
    expect(context.host.querySelector('.terminal-title')?.textContent).toBe('test: ~');
    expect(context.input.getAttribute('aria-label')).toBe('Type a command');
    expect(context.form.contains(context.input)).toBe(true);
    expect(context.body.contains(context.form)).toBe(true);
  });

  it('echoes the prompt and prints command output', async () => {
    const context = setup();
    terminal = context.terminal;

    context.input.value = 'ls';
    await submit(context.form);

    expect(context.onCommand).toHaveBeenCalledWith('ls');
    expect(lines(context.output)).toEqual(['hello', '~ $ ls', 'ran ls']);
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

  it('moves active output to scrollback on ctrl+l without discarding history', () => {
    const context = setup();
    terminal = context.terminal;
    mockScrollMetrics(context.body, { clientHeight: 400, scrollHeight: 800 });

    context.input.value = 'draft';
    context.input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'l', ctrlKey: true, bubbles: true }),
    );

    expect(lines(context.output)).toEqual([]);
    expect(lines(context.scrollback)).toEqual(['hello']);
    expect(context.input.value).toBe('draft');
    expect(context.body.scrollTop).toBe(800);
  });

  it('clears screen and scrollback on clear command and cmd+k', async () => {
    const context = setup();
    terminal = context.terminal;
    mockScrollMetrics(context.body, { clientHeight: 400, scrollHeight: 800 });

    context.input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'l', ctrlKey: true, bubbles: true }),
    );
    expect(lines(context.scrollback)).toEqual(['hello']);

    context.input.value = 'clear';
    await submit(context.form);

    expect(lines(context.output)).toEqual([]);
    expect(lines(context.scrollback)).toEqual([]);
    expect(context.body.scrollTop).toBe(0);

    context.input.value = 'ls';
    await submit(context.form);
    expect(lines(context.output).length).toBeGreaterThan(0);

    context.input.value = 'keep me';
    context.input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true }),
    );

    expect(lines(context.output)).toEqual([]);
    expect(lines(context.scrollback)).toEqual([]);
    expect(context.input.value).toBe('keep me');
  });

  it('supports keyboard scrollback and snaps back to bottom on typing keystrokes', () => {
    const context = setup();
    terminal = context.terminal;
    mockScrollMetrics(context.body, { clientHeight: 400, scrollHeight: 1200 });
    context.body.scrollTop = 800;
    context.body.dispatchEvent(new Event('scroll'));

    context.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp', bubbles: true }));
    expect(context.body.scrollTop).toBe(424);

    context.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', shiftKey: true, bubbles: true }));
    expect(context.body.scrollTop).toBe(0);

    context.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageDown', bubbles: true }));
    expect(context.body.scrollTop).toBe(376);

    // Modifier/browser shortcuts should not yank back to bottom
    context.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', metaKey: true, bubbles: true }));
    expect(context.body.scrollTop).toBe(376);

    // Typing keystrokes snap back to the live prompt at the bottom
    context.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true }));
    expect(context.body.scrollTop).toBe(1200);
  });

  it('does not yank scrollback when async output arrives while scrolled up', async () => {
    let resolveCommand!: (lines: Line[]) => void;
    const pending = new Promise<Line[]>((resolve) => {
      resolveCommand = resolve;
    });
    const context = setup(vi.fn(() => pending));
    terminal = context.terminal;
    mockScrollMetrics(context.body, { clientHeight: 400, scrollHeight: 1000 });

    context.input.value = 'cat post.md';
    context.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    // User scrolls up while waiting for async output
    context.body.scrollTop = 120;
    context.body.dispatchEvent(new Event('scroll'));

    resolveCommand([[{ text: 'loaded body' }]]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(lines(context.output)).toContain('loaded body');
    expect(context.body.scrollTop).toBe(120);
  });

  it('focuses with preventScroll on click so reading scrollback does not jump', () => {
    const context = setup();
    terminal = context.terminal;
    const focusSpy = vi.spyOn(context.input, 'focus');

    context.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('handles the history command itself', async () => {
    const context = setup();
    terminal = context.terminal;

    context.input.value = 'ls';
    await submit(context.form);
    context.input.value = 'history';
    await submit(context.form);

    const output = lines(context.output).join('\n');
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
