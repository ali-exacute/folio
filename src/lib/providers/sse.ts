export interface SSEEvent {
  event: string;
  data: string;
  id?: string;
}

/** Incremental parser that handles CRLF, comments, multiline data and arbitrary chunk boundaries. */
export class SSEParser {
  private buffer = '';
  private eventName = '';
  private dataLines: string[] = [];
  private id: string | undefined;

  feed(chunk: string): SSEEvent[] {
    const events: SSEEvent[] = [];
    if (!chunk) return events;
    this.buffer += chunk;
    // Normalize CRLF without splitting a CRLF pair across chunks.
    this.buffer = this.buffer.replace(/\r\n/g, '\n');
    if (this.buffer.endsWith('\r')) {
      // Keep the dangling CR until the next chunk tells us whether it is CRLF or a lone CR.
    } else {
      this.buffer = this.buffer.replace(/\r/g, '\n');
    }
    let newline = this.buffer.indexOf('\n');
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      this.processLine(line, events);
      newline = this.buffer.indexOf('\n');
    }
    return events;
  }

  end(): SSEEvent[] {
    const events: SSEEvent[] = [];
    if (this.buffer.length > 0) {
      const tail = this.buffer.replace(/\r/g, '');
      this.buffer = '';
      this.processLine(tail, events);
    }
    this.dispatch(events);
    return events;
  }

  private processLine(line: string, events: SSEEvent[]): void {
    if (line === '') {
      this.dispatch(events);
      return;
    }
    if (line.startsWith(':')) return;
    const colon = line.indexOf(':');
    const field = colon >= 0 ? line.slice(0, colon) : line;
    let value = colon >= 0 ? line.slice(colon + 1) : '';
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'data') this.dataLines.push(value);
    else if (field === 'event') this.eventName = value;
    else if (field === 'id') this.id = value;
  }

  private dispatch(events: SSEEvent[]): void {
    if (this.dataLines.length === 0) {
      this.eventName = '';
      this.id = undefined;
      return;
    }
    events.push({ event: this.eventName || 'message', data: this.dataLines.join('\n'), ...(this.id !== undefined ? { id: this.id } : {}) });
    this.eventName = '';
    this.dataLines = [];
    this.id = undefined;
  }
}

export function parseSSEText(text: string): SSEEvent[] {
  const parser = new SSEParser();
  const events = parser.feed(text);
  events.push(...parser.end());
  return events;
}
