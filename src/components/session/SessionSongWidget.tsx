import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { SongWidgetConfig } from '../../domain/routineWidgets';
import { getTrackDisplayMetadata } from '../../tracks/trackMetadata';
import { useAvailableSongs } from '../../tracks/useAvailableSongs';
import { StemMixer } from '../tracks/StemMixer';
import { Button, Card } from '../ui/Primitives';

interface SessionSongWidgetProps {
  readonly widget: SongWidgetConfig;
}

function normalizeTitle(val: string): string {
  return val.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * Reusable Song Player widget embedded directly inside a practice session.
 * Mounts the exact same `StemMixer` used by the Songs studio (no duplication).
 */
export function SessionSongWidget({ widget }: SessionSongWidgetProps) {
  const { apiBaseUrl, extractedJobs, isLoading, engineError, refresh } = useAvailableSongs(true);
  const [overrideJobId, setOverrideJobId] = useState<string>('');

  const matchedJob = useMemo(() => {
    if (overrideJobId) {
      return extractedJobs.find((j) => j.id === overrideJobId) ?? null;
    }
    if (widget.trackJobId) {
      const byId = extractedJobs.find((j) => j.id === widget.trackJobId);
      if (byId) return byId;
    }
    if (widget.songTitle) {
      const target = normalizeTitle(widget.songTitle);
      const fuzzy = extractedJobs.find((j) => {
        const meta = getTrackDisplayMetadata(j);
        const title = normalizeTitle(meta.title);
        return title === target || title.includes(target) || target.includes(title);
      });
      if (fuzzy) return fuzzy;
    }
    return extractedJobs[0] ?? null;
  }, [extractedJobs, overrideJobId, widget.songTitle, widget.trackJobId]);

  if (isLoading && !matchedJob) {
    return (
      <Card>
        <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)' }}>
          Starting Songs studio engine and loading multi-track stems…
        </p>
      </Card>
    );
  }

  if (!apiBaseUrl || extractedJobs.length === 0 || !matchedJob) {
    return (
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          <h2 style={{ fontSize: 'var(--text-md)' }}>
            {widget.songTitle ? `Song: ${widget.songTitle}` : 'Song Player Widget'}
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)' }}>
            {engineError
              ? `Local Songs engine error: ${engineError}`
              : 'Extract a track in the Songs studio first so this Song widget can load its multi-track stem mixer.'}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)' }}>
            <Button variant="secondary" size="sm" icon="refresh" onClick={() => void refresh(true)}>
              Retry Connection
            </Button>
            <Link to="/track-extraction" style={{ color: 'var(--accent-primary)', fontSize: 'var(--text-sm)', alignSelf: 'center' }}>
              Open Songs Studio →
            </Link>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
      {extractedJobs.length > 1 && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 'var(--space-2)',
          }}
        >
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 'var(--space-2)',
              fontSize: 'var(--text-xs)',
              color: 'var(--text-secondary)',
            }}
          >
            <span>Active Song</span>
            <select
              value={matchedJob.id}
              onChange={(e) => setOverrideJobId(e.target.value)}
            >
              {extractedJobs.map((job) => {
                const meta = getTrackDisplayMetadata(job);
                return (
                  <option key={job.id} value={job.id}>
                    {meta.title}
                    {meta.artist ? ` — ${meta.artist}` : ''}
                  </option>
                );
              })}
            </select>
          </label>
        </div>
      )}

      <StemMixer
        key={`${matchedJob.id}:${widget.sectionQuery ?? ''}`}
        apiBaseUrl={apiBaseUrl}
        job={matchedJob}
        initialPlaybackRate={widget.playbackRate}
        initialSectionQuery={widget.sectionQuery}
        initialAutoLoop={widget.autoLoop}
        initialAutoCountIn={widget.autoCountIn}
      />
    </div>
  );
}
