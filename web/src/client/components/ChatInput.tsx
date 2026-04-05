/**
 * Chat input — fixed at bottom of screen.
 * Placeholder shows DJ status when busy.
 */

import { useState } from 'hono/jsx/dom';

interface ChatInputProps {
  onSend: (message: string) => void;
  disabled?: boolean;
  busy?: boolean;
  placeholder?: string | null;
}

export function ChatInput({ onSend, disabled, busy, placeholder }: ChatInputProps) {
  const [input, setInput] = useState('');

  const handleSend = () => {
    const text = input.trim();
    if (!text || disabled || busy) return;
    onSend(text);
    setInput('');
  };

  const placeholderText = placeholder || (busy ? 'DJ is thinking...' : 'Call in to the station...');

  return (
    <div class="chat-input-row">
      <input
        class="chat-input"
        type="text"
        placeholder={placeholderText}
        value={input}
        disabled={disabled}
        onInput={(e) => setInput((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => { if (e.key === 'Enter') handleSend(); }}
      />
      <button
        class="btn btn-primary chat-send"
        onClick={handleSend}
        disabled={disabled || busy || !input.trim()}
      >
        Send
      </button>
    </div>
  );
}
