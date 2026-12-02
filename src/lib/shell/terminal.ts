/**
 * A small, dependency-free terminal with real scrollback and an inline prompt.
 *
 * The engine owns the DOM and the input loop. It knows nothing about the site,
 * so commands are injected as `onCommand`, and completion as `complete`.
 * Output is always built from text nodes and spans — never innerHTML.
 */

export type Tone = 'accent' | 'muted' | 'error' | 'dir' | 'bold';
export type Segment = { text: string; tone?: Tone; href?: string };
export type Line = Segment[];

export type TerminalOptions = {
  host: HTMLElement;
  greeting: Line[];
  getCwd: () => string;
  hostname: string;
  complete: (prefix: string, firstToken: boolean) => string[];
  onCommand: (input: string) => Promise<Line[]> | Line[];
};

export type Terminal = {
  destroy: () => void;
  focus: () => void;
};

type ScrollMode = 'auto' | 'force' | 'none';

const BOTTOM_THRESHOLD = 2;
const MAX_LINES = 2000;
const PAGE_OVERLAP_PX = 24;

export function commonPrefix(values: string[]): string {
  if (values.length === 0) return '';
  let prefix = values[0] ?? '';
  for (const value of values.slice(1)) {
    while (prefix && !value.startsWith(prefix)) prefix = prefix.slice(0, -1);
  }
  return prefix;
}

let instances = 0;

export function createTerminal(options: TerminalOptions): Terminal {
  const { host, hostname } = options;

  const root = document.createElement('div');
  root.className = 'terminal';
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Terminal session');

  const bar = document.createElement('div');
  bar.className = 'terminal-bar';
  const title = document.createElement('p');
  title.className = 'terminal-title';
  bar.append(title);

  const body = document.createElement('div');
  body.className = 'terminal-body';
  body.setAttribute('aria-label', 'Terminal output');

  const scrollback = document.createElement('div');
  scrollback.className = 'terminal-scrollback';

  const screen = document.createElement('div');
  screen.className = 'terminal-screen';

  const output = document.createElement('div');
  output.className = 'terminal-output';

  const form = document.createElement('form');
  form.className = 'terminal-inputline';
  form.autocomplete = 'off';
  form.noValidate = true;

  const label = document.createElement('label');
  label.className = 'terminal-prompt';
  const user = document.createElement('span');
  user.className = 'prompt-user';
  const separator = document.createElement('span');
  separator.className = 'prompt-sep';
  separator.textContent = ' $';
  label.append(user, separator);

  const input = document.createElement('input');
  input.className = 'terminal-input';
  input.type = 'text';
  input.autocomplete = 'off';
  input.autocapitalize = 'off';
  input.spellcheck = false;
  input.setAttribute('enterkeyhint', 'go');
  input.setAttribute('aria-label', 'Type a command');
  instances += 1;
  input.id = `terminal-input-${instances}`;
  label.htmlFor = input.id;

  const status = document.createElement('p');
  status.className = 'sr-only';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  form.append(label, input);
  screen.append(output, form);
  body.append(scrollback, screen);
  root.append(bar, body, status);

  const history: string[] = [];
  let historyIndex = -1;
  let draft = '';
  let busy = false;
  let following = true;

  function isAtBottom(): boolean {
    return body.scrollHeight - body.scrollTop - body.clientHeight <= BOTTOM_THRESHOLD;
  }

  function scrollToBottom(): void {
    body.scrollTop = body.scrollHeight;
    following = true;
  }

  function scrollToTop(): void {
    body.scrollTop = 0;
    following = isAtBottom();
  }

  function scrollByPage(direction: -1 | 1): void {
    const step = Math.max(1, body.clientHeight - PAGE_OVERLAP_PX);
    const maxTop = Math.max(0, body.scrollHeight - body.clientHeight);
    body.scrollTop = Math.max(0, Math.min(maxTop, body.scrollTop + direction * step));
    following = isAtBottom();
  }

  function trimScrollback(): void {
    let excess = scrollback.childElementCount + output.childElementCount - MAX_LINES;
    while (excess > 0 && scrollback.firstElementChild) {
      scrollback.firstElementChild.remove();
      excess -= 1;
    }
    while (excess > 0 && output.firstElementChild) {
      output.firstElementChild.remove();
      excess -= 1;
    }
  }

  function renderLine(line: Line): HTMLElement {
    const row = document.createElement('div');
    row.className = 'terminal-line';

    if (line.length === 0) {
      row.append(document.createTextNode('\u00a0'));
      return row;
    }

    for (const segment of line) {
      if (!segment.text) continue;

      if (segment.href) {
        const link = document.createElement('a');
        link.href = segment.href;
        link.textContent = segment.text;
        if (segment.tone) link.className = `tone-${segment.tone}`;
        if (/^https?:/i.test(segment.href)) {
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
        }
        row.append(link);
      } else if (segment.tone) {
        const span = document.createElement('span');
        span.className = `tone-${segment.tone}`;
        span.textContent = segment.text;
        row.append(span);
      } else {
        row.append(document.createTextNode(segment.text));
      }
    }

    return row;
  }

  function render(lines: Line[], scroll: ScrollMode = 'auto'): void {
    const stick = scroll === 'force' || (scroll === 'auto' && following && isAtBottom());
    for (const line of lines) output.append(renderLine(line));
    if (stick) {
      trimScrollback();
      scrollToBottom();
    }
  }

  function refreshPrompt(): void {
    const cwd = options.getCwd();
    user.textContent = cwd;
    title.textContent = `${hostname}: ${cwd}`;
  }

  function announce(message: string): void {
    status.textContent = message;
  }

  function clearScreen(): void {
    if (output.childElementCount > 0) {
      scrollback.append(...output.childNodes);
    }
    trimScrollback();
    scrollToBottom();
    announce('screen cleared');
  }

  function clearAll(): void {
    scrollback.replaceChildren();
    output.replaceChildren();
    body.scrollTop = 0;
    following = true;
    announce('cleared');
  }

  function remember(entry: string): void {
    if (history[history.length - 1] === entry) return;
    history.push(entry);
    if (history.length > 200) history.shift();
  }

  function setInput(value: string): void {
    input.value = value;
    input.setSelectionRange(value.length, value.length);
  }

  function historyBack(): void {
    if (history.length === 0) return;

    if (historyIndex === -1) {
      draft = input.value;
      historyIndex = history.length - 1;
    } else if (historyIndex > 0) {
      historyIndex -= 1;
    } else {
      return;
    }

    setInput(history[historyIndex] ?? '');
  }

  function historyForward(): void {
    if (historyIndex === -1) return;

    if (historyIndex < history.length - 1) {
      historyIndex += 1;
      setInput(history[historyIndex] ?? '');
    } else {
      historyIndex = -1;
      setInput(draft);
    }
  }

  function replaceRange(start: number, end: number, text: string): void {
    const value = input.value;
    input.value = value.slice(0, start) + text + value.slice(end);
    const caret = start + text.length;
    input.setSelectionRange(caret, caret);
  }

  function complete(): void {
    const value = input.value;
    const caret = input.selectionStart ?? value.length;
    const before = value.slice(0, caret);
    const token = /\S*$/.exec(before)?.[0] ?? '';
    const start = caret - token.length;
    const firstToken = before.slice(0, start).trim() === '';

    const matches = options.complete(token, firstToken);
    if (matches.length === 0) return;

    if (matches.length === 1) {
      const match = matches[0] ?? '';
      replaceRange(start, caret, match.endsWith('/') ? match : `${match} `);
      return;
    }

    const prefix = commonPrefix(matches);
    if (prefix.length > token.length) replaceRange(start, caret, prefix);
    else render([[{ text: matches.join('  '), tone: 'muted' }]], 'force');
  }

  function isTypingKey(event: KeyboardEvent): boolean {
    if (event.metaKey || event.ctrlKey) return false;
    if (event.key.length === 1) return true;
    if (event.key === 'Backspace' || event.key === 'Delete' || event.key === 'Enter') return true;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') return true;
    if ((event.key === 'Home' || event.key === 'End') && (!event.shiftKey || input.value !== '')) {
      return true;
    }
    return false;
  }

  async function submit(): Promise<void> {
    if (busy) return;

    const raw = input.value;
    input.value = '';
    historyIndex = -1;
    draft = '';

    render(
      [[{ text: options.getCwd(), tone: 'accent' }, { text: ' $', tone: 'muted' }, { text: ` ${raw}` }]],
      'force',
    );

    const command = raw.trim();
    if (!command) return;

    remember(command);
    const name = command.split(/\s+/)[0] ?? '';

    if (name === 'clear') {
      clearAll();
      input.focus({ preventScroll: true });
      return;
    }

    if (name === 'history') {
      render(
        history.length > 0
          ? history.map((entry, index) => [
              { text: String(index + 1).padStart(3), tone: 'muted' },
              { text: `  ${entry}` },
            ])
          : [[{ text: '(empty)', tone: 'muted' }]],
      );
      announce(`history: ${history.length} entries`);
      return;
    }

    busy = true;
    try {
      const lines = await options.onCommand(command);
      if (lines.length > 0) render(lines);
      const first = lines[0]?.map((segment) => segment.text).join('') ?? '';
      announce(`${name}: ${first.slice(0, 80) || 'done'}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      render([[{ text: `error: ${message}`, tone: 'error' }]]);
      announce(`${name}: error`);
    } finally {
      busy = false;
      refreshPrompt();
      if (following) scrollToBottom();
    }
  }

  body.addEventListener(
    'scroll',
    () => {
      following = isAtBottom();
    },
    { passive: true },
  );

  input.addEventListener('input', () => {
    if (!isAtBottom()) scrollToBottom();
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      scrollToBottom();
      complete();
      return;
    }

    if (event.key === 'ArrowUp' && !event.metaKey) {
      event.preventDefault();
      scrollToBottom();
      historyBack();
      return;
    }

    if (event.key === 'ArrowDown' && !event.metaKey) {
      event.preventDefault();
      scrollToBottom();
      historyForward();
      return;
    }

    if (event.key.toLowerCase() === 'l' && event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      clearScreen();
      return;
    }

    if (event.key.toLowerCase() === 'c' && event.ctrlKey && !event.metaKey && !event.altKey) {
      if (window.getSelection()?.toString()) return;
      event.preventDefault();
      render(
        [
          [
            { text: options.getCwd(), tone: 'accent' },
            { text: ' $', tone: 'muted' },
            { text: ` ${input.value}` },
            { text: ' ^C', tone: 'muted' },
          ],
        ],
        'force',
      );
      input.value = '';
      historyIndex = -1;
      draft = '';
      return;
    }

    if (isTypingKey(event) && !isAtBottom()) {
      scrollToBottom();
    }
  });

  root.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;

    const editingInput = event.target === input && input.value !== '';

    if (event.key === 'PageUp' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      scrollByPage(-1);
      return;
    }

    if (event.key === 'PageDown' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      scrollByPage(1);
      return;
    }

    if (event.key.toLowerCase() === 'k' && event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      clearAll();
      return;
    }

    if (
      (event.key === 'Home' && ((event.shiftKey && !editingInput) || event.metaKey)) ||
      (event.key === 'ArrowUp' && event.metaKey && !editingInput)
    ) {
      event.preventDefault();
      scrollToTop();
      return;
    }

    if (
      (event.key === 'End' && ((event.shiftKey && !editingInput) || event.metaKey)) ||
      (event.key === 'ArrowDown' && event.metaKey && !editingInput)
    ) {
      event.preventDefault();
      scrollToBottom();
    }
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void submit();
  });

  root.addEventListener('click', (event) => {
    if (window.getSelection()?.toString()) return;
    if (event.target instanceof Element && event.target.closest('a')) return;
    input.focus({ preventScroll: true });
  });

  const resizeObserver =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          if (following) scrollToBottom();
        })
      : null;
  resizeObserver?.observe(body);

  render(options.greeting, 'none');
  refreshPrompt();
  host.append(root);
  following = isAtBottom();

  const pointer = typeof matchMedia === 'function' ? matchMedia('(hover: hover) and (pointer: fine)') : null;
  if (pointer?.matches) input.focus({ preventScroll: true });

  return {
    destroy() {
      resizeObserver?.disconnect();
      root.remove();
    },
    focus() {
      input.focus({ preventScroll: true });
    },
  };
}
