import { useEffect, useId, useRef } from 'react';
import styles from './TabBuilder.module.css';

export interface BarContextMenuState {
  barIndex: number;
  barNumber: number;
  x: number;
  y: number;
  seq: number;
}

interface BarContextMenuProps {
  menuState: BarContextMenuState | null;
  canPaste: boolean;
  canDelete: boolean;
  onClose: () => void;
  onInsertAfter: (barIndex: number) => void;
  onDuplicate: (barIndex: number) => void;
  onCopy: (barIndex: number) => void;
  onPasteAfter: (barIndex: number) => void;
  onReplaceWithCopy: (barIndex: number) => void;
  onLoopBar: (barIndex: number) => void;
  onToggleRepeatStart: (barIndex: number) => void;
  onToggleRepeatEnd: (barIndex: number) => void;
  onCycleVolta: (barIndex: number) => void;
  onEditLabel: (barIndex: number) => void;
  onEditTempo: (barIndex: number) => void;
  onToggleAnacrusis: (barIndex: number) => void;
  onToggleFreeTime: (barIndex: number) => void;
  onToggleDoubleBarline: (barIndex: number) => void;
  onTrimBarOverlaps: (barIndex: number) => void;
  onDelete: (barIndex: number) => void;
}

/**
 * Native Popover API right-click contextual menu for Tab Builder measures.
 * Anchored to the cursor via CSS Anchor Positioning with viewport-clamped JS fallback.
 */
export function BarContextMenu({
  menuState,
  canPaste,
  canDelete,
  onClose,
  onInsertAfter,
  onDuplicate,
  onCopy,
  onPasteAfter,
  onReplaceWithCopy,
  onLoopBar,
  onToggleRepeatStart,
  onToggleRepeatEnd,
  onCycleVolta,
  onEditLabel,
  onEditTempo,
  onToggleAnacrusis,
  onToggleFreeTime,
  onToggleDoubleBarline,
  onTrimBarOverlaps,
  onDelete,
}: BarContextMenuProps) {
  const rawId = useId();
  const menuId = `bar-ctx-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const anchorIdent = `--${menuId}-anchor`;

  const anchorRef = useRef<HTMLSpanElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const groupRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const group = groupRef.current;
    if (!group || 'focusGroup' in HTMLElement.prototype) return;

    group.setAttribute('role', 'menu');
    group.querySelectorAll<HTMLButtonElement>('button:not([role])').forEach((btn) => {
      btn.setAttribute('role', 'menuitem');
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const items = Array.from(group.querySelectorAll<HTMLButtonElement>('button')).filter(
        (btn) => !btn.disabled,
      );
      if (items.length === 0) return;
      const current = items.indexOf(document.activeElement as HTMLButtonElement);
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? items.length - 1
            : current < 0
              ? 0
              : (current + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
      event.preventDefault();
      event.stopImmediatePropagation();
      items[next]?.focus({ preventScroll: true });
    };

    group.addEventListener('keydown', onKeyDown, true);
    return () => group.removeEventListener('keydown', onKeyDown, true);
  }, [menuState]);

  useEffect(() => {
    const popover = popoverRef.current;
    if (!popover) return;

    const onToggle = (ev: Event) => {
      const toggleEv = ev as ToggleEvent;
      if (toggleEv.newState === 'open') {
        const firstBtn = groupRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)');
        firstBtn?.focus({ preventScroll: true });
      } else if (toggleEv.newState === 'closed' && !popover.matches(':popover-open')) {
        onCloseRef.current();
      }
    };

    popover.addEventListener('toggle', onToggle);
    return () => popover.removeEventListener('toggle', onToggle);
  }, []);

  useEffect(() => {
    const popover = popoverRef.current as
      | (HTMLDivElement & {
          showPopover: (opts?: { source?: Element }) => void;
          hidePopover: () => void;
        })
      | null;
    const anchor = anchorRef.current;
    if (!popover || !anchor) return;

    if (!menuState) {
      if (popover.matches(':popover-open')) popover.hidePopover();
      return;
    }

    const supportsAnchor =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports('position-area: block-end');

    anchor.style.left = `${menuState.x}px`;
    anchor.style.top = `${menuState.y}px`;

    if (supportsAnchor) {
      anchor.style.setProperty('anchor-name', anchorIdent);
      popover.style.setProperty('position-anchor', anchorIdent);
      popover.style.removeProperty('left');
      popover.style.removeProperty('top');
      if (!popover.matches(':popover-open')) {
        try {
          popover.showPopover({ source: anchor });
        } catch {
          popover.showPopover();
        }
      }
    } else {
      if (!popover.matches(':popover-open')) popover.showPopover();
      const rect = popover.getBoundingClientRect();
      const clampedX = Math.max(8, Math.min(window.innerWidth - rect.width - 8, menuState.x));
      const clampedY = Math.max(8, Math.min(window.innerHeight - rect.height - 8, menuState.y));
      popover.style.left = `${clampedX}px`;
      popover.style.top = `${clampedY}px`;
    }
  }, [anchorIdent, menuState]);

  const barIndex = menuState?.barIndex ?? 0;
  const barNumber = menuState?.barNumber ?? 1;

  const runAction = (fn: (idx: number) => void) => {
    const popover = popoverRef.current as (HTMLDivElement & { hidePopover: () => void }) | null;
    if (popover?.matches(':popover-open')) popover.hidePopover();
    if (menuState) fn(barIndex);
  };

  return (
    <>
      <span ref={anchorRef} className={styles.barMenuAnchor} aria-hidden="true" />
      <div
        ref={popoverRef}
        id={menuId}
        popover="auto"
        className={styles.barContextMenuPopover}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div
          ref={groupRef}
          role="menu"
          className={styles.barContextMenuGroup}
          aria-label={`Actions for Bar ${barNumber}`}
          {...({ focusgroup: 'menu nomemory' } as Record<string, string>)}
        >
          <div className={`${styles.barContextHeader} mono-tabular`}>Bar {barNumber}</div>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onInsertAfter)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              add
            </span>
            <span>Insert Bar After</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onDuplicate)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              content_copy
            </span>
            <span>Duplicate Bar</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onCopy)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              copy_all
            </span>
            <span>Copy Bar</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            disabled={!canPaste}
            onPointerMove={(e) => !e.currentTarget.disabled && e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onPasteAfter)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              content_paste
            </span>
            <span>Paste Bar After</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            disabled={!canPaste}
            onPointerMove={(e) => !e.currentTarget.disabled && e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onReplaceWithCopy)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              find_replace
            </span>
            <span>Replace with Copied</span>
          </button>

          <hr className={styles.barContextSep} />

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onLoopBar)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              repeat
            </span>
            <span>Loop Bar {barNumber}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onToggleRepeatStart)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              first_page
            </span>
            <span>Toggle Repeat Start (|:)</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onToggleRepeatEnd)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              last_page
            </span>
            <span>Repeat End (:| 2×/4×)</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onCycleVolta)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              looks_one
            </span>
            <span>Alternate Ending (1. / 2.)</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onEditLabel)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              label
            </span>
            <span>Edit Bar Label</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onEditTempo)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              speed
            </span>
            <span>Set Tempo Change…</span>
          </button>

          <hr className={styles.barContextSep} />

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onToggleAnacrusis)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              first_page
            </span>
            <span>Toggle Pickup (Anacrusis)</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onToggleFreeTime)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              all_inclusive
            </span>
            <span>Toggle Free Time</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onToggleDoubleBarline)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              pause
            </span>
            <span>Toggle Double Barline (||)</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className={styles.barContextItem}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onTrimBarOverlaps)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              auto_fix_high
            </span>
            <span>Trim Overlaps &amp; Overflows</span>
          </button>

          <hr className={styles.barContextSep} />

          <button
            type="button"
            role="menuitem"
            className={`${styles.barContextItem} ${styles.barContextDanger}`}
            disabled={!canDelete}
            onPointerMove={(e) => !e.currentTarget.disabled && e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onDelete)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              delete
            </span>
            <span>Delete Bar</span>
          </button>
        </div>
      </div>
    </>
  );
}
