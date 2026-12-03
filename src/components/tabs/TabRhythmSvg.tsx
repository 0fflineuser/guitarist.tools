import { memo, useMemo } from 'react';
import type { TabColumn } from '../../domain/tabModel';
import { computeBarRhythmGeometry } from '../../domain/tabRhythmGeometry';

export interface TabRhythmSvgProps {
  columns: readonly TabColumn[];
  stepsPerBar: number;
  beats?: number;
  measureWidthPx: number;
  horizontalPaddingPx: number;
  zoom?: number;
  className?: string;
}

/**
 * Undistorted 1:1 pixel-space SVG rhythm notation renderer shared by both Tab Builder
 * and Tab Player: renders crisp stems, half-bar/beat beams, curved flags, and dotted-note dots.
 */
export const TabRhythmSvg = memo(function TabRhythmSvg({
  columns,
  stepsPerBar,
  beats = 4,
  measureWidthPx,
  horizontalPaddingPx,
  zoom = 1,
  className,
}: TabRhythmSvgProps) {
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const staffInnerW = Math.max(40, measureWidthPx - horizontalPaddingPx * 2);
  const viewH = 20 * safeZoom;

  const geom = useMemo(
    () => computeBarRhythmGeometry(columns, stepsPerBar, beats, staffInnerW, safeZoom),
    [beats, columns, safeZoom, staffInnerW, stepsPerBar],
  );

  const stemW = 1.3 * safeZoom;
  const flagW = 1.45 * safeZoom;
  const dotR = 1.4 * safeZoom;
  const dotOffsetX = 4.2 * safeZoom;
  const dotY = 14.5 * safeZoom;

  return (
    <svg
      className={className}
      viewBox={`0 0 ${staffInnerW} ${viewH}`}
      aria-hidden="true"
    >
      {geom.stems.map((stem) => (
        <g key={stem.key}>
          <line
            x1={stem.x}
            y1={stem.yTop}
            x2={stem.x}
            y2={stem.yBottom}
            stroke="currentColor"
            strokeWidth={stemW}
            strokeLinecap="round"
          />
          {(stem.isDotted || stem.isDoubleDotted) && (
            <circle cx={stem.x + dotOffsetX} cy={dotY} r={dotR} fill="currentColor" />
          )}
          {stem.isDoubleDotted && (
            <circle cx={stem.x + dotOffsetX + 3.6 * safeZoom} cy={dotY} r={dotR} fill="currentColor" />
          )}
          {stem.staccato && (
            <circle cx={stem.x} cy={stem.yBottom + 3.2 * safeZoom} r={dotR * 0.95} fill="currentColor" />
          )}
          {stem.heavyAccent && (
            <text
              x={stem.x}
              y={stem.yBottom + 8.5 * safeZoom}
              textAnchor="middle"
              fontSize={8.5 * safeZoom}
              fontWeight={800}
              fill="currentColor"
            >
              ^
            </text>
          )}
          {!stem.heavyAccent && stem.accent && (
            <text
              x={stem.x}
              y={stem.yBottom + 8 * safeZoom}
              textAnchor="middle"
              fontSize={8 * safeZoom}
              fontWeight={700}
              fill="currentColor"
            >
              &gt;
            </text>
          )}
          {stem.pickStroke && (
            <text
              x={stem.x}
              y={stem.yBottom + (stem.accent || stem.heavyAccent ? 15 : 8.5) * safeZoom}
              textAnchor="middle"
              fontSize={7.5 * safeZoom}
              fontWeight={700}
              fill="currentColor"
            >
              {stem.pickStroke === 'down' ? '⊓' : 'V'}
            </text>
          )}
        </g>
      ))}

      {geom.beams.map((beam) => (
        <line
          key={beam.key}
          x1={beam.x1}
          y1={beam.y}
          x2={beam.x2}
          y2={beam.y}
          stroke="currentColor"
          strokeWidth={beam.thickness}
          strokeLinecap="butt"
        />
      ))}

      {geom.flags.map((flag) => (
        <path
          key={flag.key}
          d={flag.path}
          fill="none"
          stroke="currentColor"
          strokeWidth={flagW}
          strokeLinecap="round"
        />
      ))}

      {geom.triplets.map((trip) => (
        <g key={trip.key}>
          <path
            d={`M ${trip.x1.toFixed(1)} ${(19 * safeZoom).toFixed(1)} L ${trip.x1.toFixed(1)} ${(22 * safeZoom).toFixed(1)} L ${(trip.midX - 4 * safeZoom).toFixed(1)} ${(22 * safeZoom).toFixed(1)} M ${(trip.midX + 4 * safeZoom).toFixed(1)} ${(22 * safeZoom).toFixed(1)} L ${trip.x2.toFixed(1)} ${(22 * safeZoom).toFixed(1)} L ${trip.x2.toFixed(1)} ${(19 * safeZoom).toFixed(1)}`}
            fill="none"
            stroke="currentColor"
            strokeWidth={0.95 * safeZoom}
          />
          <text
            x={trip.midX}
            y={24.5 * safeZoom}
            textAnchor="middle"
            fontSize={7.5 * safeZoom}
            fontStyle="italic"
            fontWeight={700}
            fill="currentColor"
          >
            {trip.label ?? '3'}
          </text>
        </g>
      ))}
    </svg>
  );
});
