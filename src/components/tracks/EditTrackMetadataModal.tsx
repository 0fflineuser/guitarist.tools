import { useId, useState } from 'react';
import { getInitialMetadataFormValues } from '../../tracks/trackMetadata';
import type { TrackJobMetadataPatch, TrackJobRecord } from '../../tracks/types';
import { Button, ModalDialog } from '../ui/Primitives';
import styles from './TrackJobContextMenu.module.css';

interface EditTrackMetadataModalProps {
  readonly job: TrackJobRecord | null;
  readonly onClose: () => void;
  readonly onSave: (jobId: string, patch: TrackJobMetadataPatch) => Promise<void>;
}

/**
 * Dialog for editing song metadata (Song Title, Artist, Album) on an extracted track.
 * Mounts an inner keyed form per `job.id` so switching tracks cleanly resets inputs.
 */
export function EditTrackMetadataModal({
  job,
  onClose,
  onSave,
}: EditTrackMetadataModalProps) {
  if (!job) return null;
  return (
    <EditTrackMetadataFormDialog
      key={`${job.id}:${job.updated_at}`}
      job={job}
      onClose={onClose}
      onSave={onSave}
    />
  );
}

function EditTrackMetadataFormDialog({
  job,
  onClose,
  onSave,
}: {
  readonly job: TrackJobRecord;
  readonly onClose: () => void;
  readonly onSave: (jobId: string, patch: TrackJobMetadataPatch) => Promise<void>;
}) {
  const defaults = getInitialMetadataFormValues(job);
  const [songTitle, setSongTitle] = useState(defaults.songTitle);
  const [artist, setArtist] = useState(defaults.artist);
  const [album, setAlbum] = useState(defaults.album);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const formId = useId();
  const titleInputId = useId();
  const artistInputId = useId();
  const albumInputId = useId();

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    setError(null);
    try {
      await onSave(job.id, {
        song_title: songTitle.trim() || null,
        artist: artist.trim() || null,
        album: album.trim() || null,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save track metadata.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <ModalDialog
      open
      title="Edit Song Metadata"
      onClose={onClose}
      footer={
        <>
          <Button type="submit" form={formId} variant="primary" disabled={isSaving}>
            {isSaving ? 'Saving…' : 'Save Metadata'}
          </Button>
          <Button variant="secondary" disabled={isSaving} onClick={onClose}>
            Cancel
          </Button>
        </>
      }
    >
      <form id={formId} className={styles.metaForm} onSubmit={(e) => void handleSubmit(e)}>
        <div className={styles.metaField}>
          <label htmlFor={titleInputId} className={styles.metaLabel}>
            Song Title
          </label>
          <input
            id={titleInputId}
            type="text"
            className={styles.metaInput}
            value={songTitle}
            maxLength={200}
            placeholder="e.g. The Trooper"
            autoFocus
            onChange={(e) => setSongTitle(e.target.value)}
          />
        </div>

        <div className={styles.metaField}>
          <label htmlFor={artistInputId} className={styles.metaLabel}>
            Artist
          </label>
          <input
            id={artistInputId}
            type="text"
            className={styles.metaInput}
            value={artist}
            maxLength={200}
            placeholder="e.g. Iron Maiden"
            onChange={(e) => setArtist(e.target.value)}
          />
        </div>

        <div className={styles.metaField}>
          <label htmlFor={albumInputId} className={styles.metaLabel}>
            Album (optional)
          </label>
          <input
            id={albumInputId}
            type="text"
            className={styles.metaInput}
            value={album}
            maxLength={200}
            placeholder="e.g. Piece of Mind"
            onChange={(e) => setAlbum(e.target.value)}
          />
        </div>

        {error && (
          <div role="alert" className={styles.metaError}>
            {error}
          </div>
        )}

        <div className={`${styles.metaSourceNote} mono-tabular`}>
          Source file: {job.original_filename}
        </div>
      </form>
    </ModalDialog>
  );
}
