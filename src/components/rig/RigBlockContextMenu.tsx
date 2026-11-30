import { useEffect, useId, useRef } from 'react';
import type { PedalSlotPosition } from '../../domain/pedalboard';
import hw from './PedalHardware.module.css';

export type RigContextTarget =
  | {
      kind: 'pedal';
      pedalId: string;
      label: string;
      enabled: boolean;
      position: PedalSlotPosition;
      canMoveLeft: boolean;
      canMoveRight: boolean;
    }
  | { kind: 'nam-amp'; label: string; enabled: boolean }
  | { kind: 'cab-ir'; label: string; enabled: boolean };

export interface RigBlockContextMenuState {
  target: RigContextTarget;
  x: number;
  y: number;
  seq: number;
}

interface RigBlockContextMenuProps {
  menuState: RigBlockContextMenuState | null;
  onClose: () => void;
  onConfigure: (target: RigContextTarget) => void;
  onToggleBypass: (target: RigContextTarget) => void;
  onToggleSlot: (pedalId: string) => void;
  onMovePedal: (pedalId: string, dir: -1 | 1) => void;
  onRequestDeletePedal: (pedalId: string, label: string) => void;
}

/**
 * Native Popover API right-click contextual menu for Rig Builder blocks (pedals, amp head, cabinet).
 * All block deletion flows through this contextual menu + confirmation modal.
 */
export function RigBlockContextMenu({
  menuState,
  onClose,
  onConfigure,
  onToggleBypass,
  onToggleSlot,
  onMovePedal,
  onRequestDeletePedal,
}: RigBlockContextMenuProps) {
  const rawId = useId();
  const menuId = `rig-ctx-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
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

  const target = menuState?.target ?? null;

  const runAction = (fn: () => void) => {
    const popover = popoverRef.current as (HTMLDivElement & { hidePopover: () => void }) | null;
    if (popover?.matches(':popover-open')) popover.hidePopover();
    fn();
  };

  return (
    <>
      <span ref={anchorRef} className={hw.rigMenuAnchor} aria-hidden="true" />
      <div
        ref={popoverRef}
        id={menuId}
        popover="auto"
        className={hw.rigContextMenuPopover}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div
          ref={groupRef}
          className={hw.rigContextGroup}
          aria-label={target ? `Actions for ${target.label}` : 'Block actions'}
          {...({ focusgroup: 'menu nomemory' } as Record<string, string>)}
        >
          {target && (
            <>
              <div className={`${hw.rigContextHeader} mono-tabular`}>{target.label}</div>

              <button
                type="button"
                className={hw.rigContextItem}
                onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
                onClick={() => runAction(() => onConfigure(target))}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  tune
                </span>
                <span>Configure Block</span>
              </button>

              <button
                type="button"
                className={hw.rigContextItem}
                onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
                onClick={() => runAction(() => onToggleBypass(target))}
              >
                <span className="material-symbols-outlined" aria-hidden="true">
                  power_settings_new
                </span>
                <span>{target.enabled ? 'Bypass Block' : 'Engage Block'}</span>
              </button>

              {target.kind === 'pedal' && (
                <>
                  <hr className={hw.rigContextSep} />

                  <button
                    type="button"
                    className={hw.rigContextItem}
                    onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
                    onClick={() => runAction(() => onToggleSlot(target.pedalId))}
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      swap_horiz
                    </span>
                    <span>
                      {target.position === 'pre' ? 'Move to FX Loop (Post)' : 'Move to Front of Amp'}
                    </span>
                  </button>

                  <button
                    type="button"
                    className={hw.rigContextItem}
                    disabled={!target.canMoveLeft}
                    onPointerMove={(e) =>
                      !e.currentTarget.disabled && e.currentTarget.focus({ preventScroll: true })
                    }
                    onClick={() => runAction(() => onMovePedal(target.pedalId, -1))}
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      arrow_back
                    </span>
                    <span>Move Earlier in Chain</span>
                  </button>

                  <button
                    type="button"
                    className={hw.rigContextItem}
                    disabled={!target.canMoveRight}
                    onPointerMove={(e) =>
                      !e.currentTarget.disabled && e.currentTarget.focus({ preventScroll: true })
                    }
                    onClick={() => runAction(() => onMovePedal(target.pedalId, 1))}
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      arrow_forward
                    </span>
                    <span>Move Later in Chain</span>
                  </button>

                  <hr className={hw.rigContextSep} />

                  <button
                    type="button"
                    className={`${hw.rigContextItem} ${hw.rigContextDanger}`}
                    onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
                    onClick={() =>
                      runAction(() => onRequestDeletePedal(target.pedalId, target.label))
                    }
                  >
                    <span className="material-symbols-outlined" aria-hidden="true">
                      delete
                    </span>
                    <span>Delete Block</span>
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
