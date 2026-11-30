import { useEffect, useId, useRef } from 'react';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import type { TrackJobRecord } from '../../tracks/types';
import styles from './TrackJobContextMenu.module.css';

export interface TrackJobContextMenuState {
  readonly job: TrackJobRecord;
  readonly x: number;
  readonly y: number;
  readonly seq: number;
  readonly showOpenAction?: boolean;
}

interface TrackJobContextMenuProps {
  readonly menuState: TrackJobContextMenuState | null;
  readonly onClose: () => void;
  readonly onOpenTrack?: (job: TrackJobRecord) => void;
  readonly onEditMetadata: (job: TrackJobRecord) => void;
  readonly onRevealFolder: (job: TrackJobRecord) => void;
  readonly onDeleteTrack: (job: TrackJobRecord) => void;
}

/**
 * Native Popover API right-click contextual menu for extracted songs.
 * Anchored to the pointer via CSS Anchor Positioning with viewport-clamped JS fallback.
 */
export function TrackJobContextMenu({
  menuState,
  onClose,
  onOpenTrack,
  onEditMetadata,
  onRevealFolder,
  onDeleteTrack,
}: TrackJobContextMenuProps) {
  const rawId = useId();
  const menuId = `track-ctx-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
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

  const job = menuState?.job ?? null;
  const meta = job ? getTrackDisplayMetadata(job) : null;

  const runAction = (fn: (target: TrackJobRecord) => void) => {
    const popover = popoverRef.current as (HTMLDivElement & { hidePopover: () => void }) | null;
    if (popover?.matches(':popover-open')) popover.hidePopover();
    if (job) fn(job);
  };

  return (
    <>
      <span ref={anchorRef} className={styles.anchor} aria-hidden="true" />
      <div
        ref={popoverRef}
        id={menuId}
        popover="auto"
        className={styles.popover}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div
          ref={groupRef}
          className={styles.group}
          aria-label={meta ? `Actions for ${meta.title}` : 'Track actions'}
          {...({ focusgroup: 'menu nomemory' } as Record<string, string>)}
        >
          <div className={styles.header}>{meta?.title ?? 'Track'}</div>

          {menuState?.showOpenAction && onOpenTrack && (
            <button
              type="button"
              className={styles.item}
              onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
              onClick={() => runAction(onOpenTrack)}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                open_in_full
              </span>
              <span>Open Track</span>
            </button>
          )}

          <button
            type="button"
            className={styles.item}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onEditMetadata)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              edit
            </span>
            <span>Edit Metadata…</span>
          </button>

          <button
            type="button"
            className={styles.item}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onRevealFolder)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              folder_open
            </span>
            <span>Reveal Stems Folder</span>
          </button>

          <div className={styles.divider} role="separator" />

          <button
            type="button"
            className={`${styles.item} ${styles.itemDanger}`}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => runAction(onDeleteTrack)}
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              delete
            </span>
            <span>Delete Track</span>
          </button>
        </div>
      </div>
    </>
  );
}
