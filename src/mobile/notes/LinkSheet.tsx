/** The address of a link: for the selected words, for the link at the caret, or as words of its own. */
import type { Editor } from '@tiptap/core';
import { useState } from 'react';
import { normaliseHref } from '@/features/editor/lib/links';
import { AddFields, haptic, PhoneSheet, Section, TextField } from '../kit';

export function LinkSheet({ editor, href, onClose }: { editor: Editor; href: string | null; onClose(): void }) {
  const [url, setUrl] = useState(href ?? '');
  const [error, setError] = useState<string>();
  const [{ from, to, empty }] = useState(() => editor.state.selection);
  const back = () => {
    onClose();
    editor.view.focus();
  };
  const save = () => {
    const to_ = normaliseHref(url.trim());
    if (!to_) return setError('Type a web address, like example.com');
    const mark = { type: 'link', attrs: { href: to_ } };
    if (href) editor.chain().setTextSelection({ from, to }).extendMarkRange('link').setMark('link', { href: to_ }).run();
    else if (!empty) editor.chain().setTextSelection({ from, to }).setMark('link', { href: to_ }).run();
    else editor.chain().setTextSelection(from).insertContent([{ type: 'text', text: url.trim(), marks: [mark] }, { type: 'text', text: ' ' }]).run();
    haptic('success');
    back();
  };
  const remove = () => {
    editor.chain().setTextSelection({ from, to }).extendMarkRange('link').unsetMark('link').run();
    back();
  };
  return (
    <PhoneSheet open onClose={onClose} title={href ? 'Link' : 'Add a link'} primary={{ label: 'Save', onPress: save, disabled: !url.trim() }}>
      <Section>
        <TextField
          label="Address"
          type="url"
          value={url}
          autoFocus
          placeholder="example.com"
          enter="done"
          error={error}
          onChange={(v) => {
            setUrl(v);
            setError(undefined);
          }}
          onEnter={save}
        />
      </Section>
      {href ? <AddFields lead="" items={[{ label: 'Remove the link', onAdd: remove }]} /> : null}
    </PhoneSheet>
  );
}
