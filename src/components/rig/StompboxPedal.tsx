import type { CSSProperties } from 'react';
import { getPedalCatalogItem, type PedalInstance } from '../../domain/pedalboard';
import {
  CAB_IR_VISUAL,
  getNamAmpVisual,
  STOMPBOX_VISUALS,
  valueToKnobDegrees,
  type StompboxVisualSpec,
} from './pedalVisuals';
import styles from './RigBuilder.module.css';

interface BaseStompboxProps {
  visual: StompboxVisualSpec;
  enabled: boolean;
  selected: boolean;
  subtitle?: string;
  ledVariant?: 'red' | 'amp';
  onSelect: () => void;
  onToggleBypass: () => void;
  controlFace: React.ReactNode;
}

function StompboxShell({
  visual,
  enabled,
  selected,
  subtitle,
  ledVariant = 'red',
  onSelect,
  onToggleBypass,
  controlFace,
}: BaseStompboxProps) {
  const vars = {
    '--sb-bg': visual.bodyBg,
    '--sb-hi': visual.bodyHighlight,
    '--sb-ink': visual.inkColor,
    '--sb-sub': visual.subInkColor,
  } as CSSProperties;

  const switchStyleClass =
    visual.footswitchStyle === 'metal-stomp'
      ? styles.footswitchMetalWrap
      : visual.footswitchStyle === 'ibanez-square'
        ? styles.footswitchIbanezWrap
        : visual.footswitchStyle === 'amp-power'
          ? styles.footswitchAmpWrap
          : '';

  return (
    <div
      role="button"
      tabIndex={0}
      className={[
        styles.stompbox,
        selected ? styles.stompboxSelected : '',
        !enabled ? styles.stompboxBypassed : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={vars}
      aria-pressed={selected}
      aria-label={`${visual.brand} ${visual.title} (${enabled ? 'engaged' : 'bypassed'}) — click to configure`}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      <div className={styles.controlBay}>
        <div className={styles.ledRow}>
          <span
            className={`${styles.checkLed} ${
              enabled ? (ledVariant === 'amp' ? styles.checkLedAmpOn : styles.checkLedOn) : ''
            }`}
            aria-hidden="true"
          />
          <span className={styles.checkLabel}>{visual.brand}</span>
        </div>
        {controlFace}
      </div>

      <div className={styles.nameplate}>
        <div className={styles.ioLegend} aria-hidden="true">
          <span>← OUT</span>
          <span>IN ←</span>
        </div>
        <span className={styles.pedalTitle}>{visual.title}</span>
        <span className={styles.pedalModel}>{subtitle ?? visual.modelCode}</span>
      </div>

      {visual.footswitchStyle === 'boss-tread' ? (
        <button
          type="button"
          className={styles.footswitchPad}
          aria-pressed={enabled}
          aria-label={`${enabled ? 'Bypass' : 'Engage'} ${visual.title}`}
          title={enabled ? 'Click footswitch to bypass' : 'Click footswitch to engage'}
          onClick={(e) => {
            e.stopPropagation();
            onToggleBypass();
          }}
        >
          {enabled ? 'ON' : 'BYPASS'}
        </button>
      ) : (
        <button
          type="button"
          className={`${styles.footswitchAlt} ${switchStyleClass}`}
          aria-pressed={enabled}
          aria-label={`${enabled ? 'Bypass' : 'Engage'} ${visual.title}`}
          title={enabled ? 'Click switch to bypass' : 'Click switch to engage'}
          onClick={(e) => {
            e.stopPropagation();
            onToggleBypass();
          }}
        >
          {visual.footswitchStyle === 'metal-stomp' && (
            <span className={styles.metalStompButton} aria-hidden="true" />
          )}
          {visual.footswitchStyle === 'ibanez-square' && (
            <span className={styles.ibanezSquareButton} aria-hidden="true" />
          )}
          {visual.footswitchStyle === 'amp-power' && (
            <span className={styles.ampTogglePill}>{enabled ? 'ACTIVE' : 'BYPASSED'}</span>
          )}
        </button>
      )}
    </div>
  );
}

/** Tactile pedal block with brand-accurate enclosure, live-rotating rotary knobs, or GE-7 faders. */
export function StompboxPedal({
  pedal,
  selected,
  onSelect,
  onToggleBypass,
}: {
  pedal: PedalInstance;
  selected: boolean;
  onSelect: () => void;
  onToggleBypass: () => void;
}) {
  const catalog = getPedalCatalogItem(pedal.type);
  const visual = STOMPBOX_VISUALS[pedal.type];

  const capClass =
    visual.knobCapStyle === 'oxblood'
      ? `${styles.miniKnobCap} ${styles.miniKnobOxblood}`
      : visual.knobCapStyle === 'black-pointer'
        ? `${styles.miniKnobCap} ${styles.miniKnobDark}`
        : styles.miniKnobCap;

  const controlFace =
    visual.faceStyle === 'eq' ? (
      <div className={styles.miniEqBank} aria-hidden="true">
        {['bass', 'bass', 'mid', 'mid', 'mid', 'treble', 'treble'].map((key, idx) => {
          const val = pedal.params[key] ?? 50;
          const topPct = Math.max(14, Math.min(86, 100 - val));
          return (
            <div key={idx} className={styles.miniEqSlot}>
              <span className={styles.miniEqThumb} style={{ top: `${topPct}%` }} />
            </div>
          );
        })}
      </div>
    ) : (
      <div className={styles.miniKnobRow} aria-hidden="true">
        {catalog.knobs.slice(0, 3).map((knob) => {
          const val = pedal.params[knob.key] ?? knob.defaultValue;
          const deg = valueToKnobDegrees(val, knob.min, knob.max);
          return (
            <span key={knob.key} className={styles.miniKnob} title={`${knob.label}: ${val}`}>
              <span
                className={capClass}
                style={{ '--knob-deg': `${deg}deg` } as CSSProperties}
              />
            </span>
          );
        })}
      </div>
    );

  return (
    <StompboxShell
      visual={visual}
      enabled={pedal.enabled}
      selected={selected}
      onSelect={onSelect}
      onToggleBypass={onToggleBypass}
      controlFace={controlFace}
    />
  );
}

/** Real NAM Neural Amp Head block styled dynamically to match the loaded NAM amp capture. */
export function NamAmpStompbox({
  activeProfileId,
  profileLabel,
  enabled,
  selected,
  onSelect,
  onToggleBypass,
}: {
  activeProfileId: string | null;
  profileLabel: string;
  enabled: boolean;
  selected: boolean;
  onSelect: () => void;
  onToggleBypass: () => void;
}) {
  const visual = getNamAmpVisual(activeProfileId);
  return (
    <StompboxShell
      visual={visual}
      enabled={enabled}
      selected={selected}
      ledVariant="amp"
      onSelect={onSelect}
      onToggleBypass={onToggleBypass}
      controlFace={
        <div className={styles.ampScreen} title={profileLabel}>
          {profileLabel}
        </div>
      }
    />
  );
}

/** Real `.wav` Speaker Cabinet IR block with acoustic grille mesh & active IR name. */
export function CabIrStompbox({
  irLabel,
  enabled,
  selected,
  onSelect,
  onToggleBypass,
}: {
  irLabel: string;
  enabled: boolean;
  selected: boolean;
  onSelect: () => void;
  onToggleBypass: () => void;
}) {
  return (
    <StompboxShell
      visual={CAB_IR_VISUAL}
      enabled={enabled}
      selected={selected}
      ledVariant="amp"
      onSelect={onSelect}
      onToggleBypass={onToggleBypass}
      controlFace={
        <div className={styles.cabGrille} title={irLabel}>
          {irLabel}
        </div>
      }
    />
  );
}
