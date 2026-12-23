import * as Dialog from '@radix-ui/react-dialog';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

export function Modal(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}) {
  const { open, onOpenChange, title, description, children, footer, size = 'md', className } = props;
  const reduced = useReducedMotion();
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open ? (
          <Dialog.Portal forceMount>
            <Dialog.Overlay asChild forceMount>
              <motion.div className="modal-overlay" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }} />
            </Dialog.Overlay>
            <Dialog.Content asChild forceMount {...(!description ? { 'aria-describedby': undefined } : {})}>
              <motion.div
                className={cx('modal', 'modal-' + size, className)}
                initial={reduced ? { opacity: 0 } : { scale: 0.985, y: 8 }}
                animate={reduced ? { opacity: 1 } : { scale: 1, y: 0 }}
                exit={reduced ? { opacity: 0 } : { scale: 0.985, opacity: 0, transition: { duration: 0.16, ease: [0.22, 1, 0.36, 1] } }}
                transition={reduced ? { duration: 0.12, ease: [0.22, 1, 0.36, 1] } : { type: 'spring', bounce: 0, duration: 0.35 }}
              >
                <div className="modal-head">
                  <div className="modal-heading">
                    <Dialog.Title className="modal-title">{title}</Dialog.Title>
                    {description ? <Dialog.Description className="modal-desc">{description}</Dialog.Description> : null}
                  </div>
                  <Dialog.Close asChild>
                    <button type="button" className="icon-btn" aria-label="Close dialog"><X size={18} /></button>
                  </Dialog.Close>
                </div>
                <div className="modal-body">{children}</div>
                {footer ? <div className="modal-footer">{footer}</div> : null}
              </motion.div>
            </Dialog.Content>
          </Dialog.Portal>
        ) : null}
      </AnimatePresence>
    </Dialog.Root>
  );
}
