import { useRef, useState, type ChangeEvent, type CompositionEvent } from 'react';

type TextInput = HTMLInputElement | HTMLTextAreaElement;

// Keep candidate text in a local draft so filtering, validation and navigation
// receive only committed values, while ordinary typing remains immediate.
export function useImeInput(value: string, onCommit: (next: string) => void) {
  const active = useRef(false);
  const [draft, setDraft] = useState<string | null>(null);
  return {
    value: draft ?? value,
    onCompositionStart(event: CompositionEvent<TextInput>) {
      active.current = true;
      setDraft(event.currentTarget.value);
    },
    onChange(event: ChangeEvent<TextInput>) {
      const next = event.currentTarget.value;
      if (active.current || (event.nativeEvent as InputEvent).isComposing) {
        active.current = true;
        setDraft(next);
      } else {
        onCommit(next);
      }
    },
    onCompositionEnd(event: CompositionEvent<TextInput>) {
      active.current = false;
      setDraft(null);
      onCommit(event.currentTarget.value);
    },
  };
}

// Normalize only full-width numeric punctuation and digits, not passwords or free text.
export function normalizeImeNumber(value: string): string {
  return value.replace(/[０-９．＋－]/g, (character) =>
    String.fromCharCode(character.charCodeAt(0) - 0xfee0),
  );
}
