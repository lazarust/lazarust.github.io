/**
 * A small, dependency-free terminal: one scrollback, one pinned input row.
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

  const bar = document.createElement('div');
  bar.className = 'terminal-bar';
  const title = document.createElement('p');
  title.className = 'terminal-title';
  bar.append(title);

  const body = document.createElement('div');
  body.className = 'terminal-body';
  body.setAttribute('role', 'log');
  body.setAttribute('aria-label', 'Terminal output');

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
  root.append(bar, body, form, status);

  const history: string[] = [];
  let historyIndex = -1;
  let draft = '';
  let busy = false;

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

  function render(lines: Line[], scroll = true): void {
    for (const line of lines) body.append(renderLine(line));
    if (scroll) body.scrollTop = body.scrollHeight;
  }

  function refreshPrompt(): void {
    const cwd = options.getCwd();
    user.textContent = cwd;
    title.textContent = `${hostname}: ${cwd}`;
  }

  function announce(message: string): void {
    status.textContent = message;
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
    else render([[{ text: matches.join('  '), tone: 'muted' }]]);
  }

  async function submit(): Promise<void> {
    if (busy) return;

    const raw = input.value;
    input.value = '';
    historyIndex = -1;
    draft = '';

    render([[{ text: options.getCwd(), tone: 'accent' }, { text: ' $', tone: 'muted' }, { text: ` ${raw}` }]]);

    const command = raw.trim();
    if (!command) return;

    remember(command);
    const name = command.split(/\s+/)[0] ?? '';

    if (name === 'clear') {
      body.replaceChildren();
      announce('cleared');
      input.focus();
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
    }
  }

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      complete();
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      historyBack();
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      historyForward();
      return;
    }

    if (event.key.toLowerCase() === 'l' && event.ctrlKey) {
      event.preventDefault();
      body.replaceChildren();
      return;
    }

    if (event.key.toLowerCase() === 'c' && event.ctrlKey) {
      if (window.getSelection()?.toString()) return;
      event.preventDefault();
      render([
        [
          { text: options.getCwd(), tone: 'accent' },
          { text: ' $', tone: 'muted' },
          { text: ` ${input.value}` },
          { text: ' ^C', tone: 'muted' },
        ],
      ]);
      input.value = '';
      historyIndex = -1;
    }
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void submit();
  });

  root.addEventListener('click', () => {
    if (window.getSelection()?.toString()) return;
    input.focus();
  });

  render(options.greeting, false);
  refreshPrompt();
  host.append(root);

  const pointer = typeof matchMedia === 'function' ? matchMedia('(hover: hover) and (pointer: fine)') : null;
  if (pointer?.matches) input.focus({ preventScroll: true });

  return {
    destroy() {
      root.remove();
    },
    focus() {
      input.focus();
    },
  };
}
