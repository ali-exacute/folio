import { Modal } from '../../components/Modal';
import { useApp } from '../../store/app';

const ROWS: Array<[string, string]> = [
  ['Ctrl/Cmd + K', 'Open the command palette'],
  ['Ctrl/Cmd + Shift + O', 'Start a new thread'],
  ['Ctrl/Cmd + Enter', 'Send from the composer'],
  ['Enter', 'Send (Shift + Enter adds a line)'],
  ['Esc', 'Stop or close the current overlay'],
  ['Ctrl/Cmd + V', 'Paste text or an image into the composer'],
];

export function ShortcutsDialog() {
  const open = useApp((state) => state.shortcutsOpen);
  const setOpen = useApp((state) => state.setShortcutsOpen);
  return (
    <Modal open={open} onOpenChange={setOpen} title="Keyboard shortcuts" description="Shortcuts are accelerators. Every action also has a visible control." size="md">
      <div className="shortcut-table">
        {ROWS.map(([keys, description]) => <div key={keys} className="shortcut-row"><kbd>{keys}</kbd><span>{description}</span></div>)}
      </div>
    </Modal>
  );
}
