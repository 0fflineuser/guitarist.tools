import { useState } from 'react';
import type { TabTrack, UploadedTabSong } from '../domain/tabModel';
import { exportTabDocumentToPdf } from '../domain/pdf/exportTabPdf';
import { uploadedSongToPdfDocument } from '../domain/pdf/types';
import { getRuntimeCapabilities } from '../audio/runtimeCapabilities';
import { usePractice } from '../state/store';
import { Badge, Button, Card, ModalDialog } from '../components/ui/Primitives';
import { showAppToast } from '../components/ui/AppToast';
import { TabPlayer } from '../components/tabs/TabPlayer';
import { UploadTabModal } from '../components/tabs/UploadTabModal';
import styles from './TabsPage.module.css';

export default function TabsPage() {
  const { data, upsertTabSong, deleteTabSong } = usePractice();
  const { isTabUploadAvailable } = getRuntimeCapabilities();
  const songs = data.tabSongs;

  const [selectedSongId, setSelectedSongId] = useState<string | null>(null);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploadTargetSongId, setUploadTargetSongId] = useState<string | null>(null);
  const [pendingDeleteSong, setPendingDeleteSong] = useState<UploadedTabSong | null>(null);
  const [pendingDeleteTrack, setPendingDeleteTrack] = useState<TabTrack | null>(null);

  const activeSong: UploadedTabSong | null = selectedSongId
    ? songs.find((s) => s.id === selectedSongId) ?? null
    : null;

  const activeTrack: TabTrack | null = activeSong
    ? activeSong.tracks.find((t) => t.id === selectedTrackId) ?? activeSong.tracks[0] ?? null
    : null;

  const openSong = (song: UploadedTabSong, trackId?: string) => {
    setSelectedSongId(song.id);
    setSelectedTrackId(trackId ?? song.tracks[0]?.id ?? null);
  };

  const handleUpdateTrack = (updated: TabTrack) => {
    if (!activeSong) return;
    upsertTabSong({
      ...activeSong,
      tracks: activeSong.tracks.map((t) => (t.id === updated.id ? updated : t)),
    });
  };

  const confirmDeleteSong = () => {
    if (!pendingDeleteSong) return;
    const title = pendingDeleteSong.title;
    deleteTabSong(pendingDeleteSong.id);
    if (selectedSongId === pendingDeleteSong.id) {
      setSelectedSongId(null);
      setSelectedTrackId(null);
    }
    setPendingDeleteSong(null);
    showAppToast({ tone: 'info', message: `Deleted "${title}".` });
  };

  const confirmDeleteTrack = () => {
    if (!activeSong || !pendingDeleteTrack) return;
    const name = pendingDeleteTrack.name;
    const remaining = activeSong.tracks.filter((t) => t.id !== pendingDeleteTrack.id);
    upsertTabSong({ ...activeSong, tracks: remaining });
    setSelectedTrackId(remaining[0]?.id ?? null);
    setPendingDeleteTrack(null);
    showAppToast({ tone: 'info', message: `Removed track "${name}".` });
  };

  const handleOpenUpload = (forSongId: string | null) => {
    if (!isTabUploadAvailable) return;
    setUploadTargetSongId(forSongId);
    setUploadModalOpen(true);
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.kicker}>
            {isTabUploadAvailable
              ? 'Interactive Tab Studio · PDF / AI + Live Matching'
              : 'Interactive Tab Studio · Web Playback + Live Matching'}
          </span>
          <h1 className={styles.title}>{activeSong ? activeSong.title : 'Tabs Library'}</h1>
          <p className={styles.subtitle}>
            {activeSong
              ? 'Play real 48 kHz dry DI guitar audio through NAM, customize tone & speed, loop tricky bars, and match your live playing.'
              : isTabUploadAvailable
                ? 'Upload guitar tab PDFs (parsed with Gemini AI), organize Lead & Rhythm tracks per song, and play along.'
                : 'Browse, play, edit, loop, and match tabs directly in your browser. PDF tab upload is available in the Desktop app.'}
          </p>
        </div>

        <div className={styles.headerActions}>
          {activeSong && (
            <>
              <Button variant="secondary" icon="arrow_back" onClick={() => setSelectedSongId(null)}>
                All Songs
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon="picture_as_pdf"
                disabled={activeSong.tracks.length === 0}
                onClick={() => void exportTabDocumentToPdf(uploadedSongToPdfDocument(activeSong))}
              >
                {activeSong.tracks.length > 1 ? 'Export Song PDF' : 'Export PDF'}
              </Button>
            </>
          )}
          <Button
            variant={isTabUploadAvailable ? 'primary' : 'secondary'}
            size="sm"
            icon="upload_file"
            disabled={!isTabUploadAvailable}
            title={
              isTabUploadAvailable
                ? undefined
                : 'Tab upload is unavailable in the web app because Gemini PDF parsing requires the Desktop app.'
            }
            onClick={() => handleOpenUpload(activeSong?.id ?? null)}
          >
            {isTabUploadAvailable
              ? activeSong
                ? 'Add Track (PDF)'
                : 'Upload Tab PDF'
              : 'Upload Unavailable (Web)'}
          </Button>
        </div>
      </header>

      {!isTabUploadAvailable && (
        <div className={styles.webModeNotice} role="status">
          <span className="material-symbols-outlined" aria-hidden="true">
            info
          </span>
          <span>
            <strong>Web Mode:</strong> Tab PDF upload is unavailable without the Desktop app (Gemini PDF parsing is
            disabled in web mode). Playback, NAM tone modeling, looping, and microphone matching via{' '}
            <code>getUserMedia</code> remain fully available.
          </span>
        </div>
      )}

      {!activeSong ? (
        <div className={styles.libraryGrid}>
          {songs.length === 0 ? (
            <Card className={styles.emptyCard}>
              <h2>No songs in library</h2>
              <p>
                {isTabUploadAvailable
                  ? 'Upload your first guitar tab PDF to parse it into an interactive playable tab.'
                  : 'Tab PDF upload is only available in the Desktop app. Import a JSON backup in Settings to load saved tabs on the web.'}
              </p>
              <Button
                variant="primary"
                icon="upload_file"
                disabled={!isTabUploadAvailable}
                onClick={() => handleOpenUpload(null)}
              >
                {isTabUploadAvailable ? 'Upload Tab PDF' : 'Upload Unavailable (Web)'}
              </Button>
            </Card>
          ) : (
            songs.map((song) => (
              <Card key={song.id} className={styles.songCard}>
                <div className={styles.songCardTop}>
                  <div>
                    <div className={styles.badges}>
                      <Badge tone="accent">{song.tracks.length} {song.tracks.length === 1 ? 'tab' : 'tabs'}</Badge>
                      <Badge tone="neutral">{song.bpm} BPM</Badge>
                    </div>
                    <h2 className={styles.songTitle}>{song.title}</h2>
                    <p className={styles.songArtist}>{song.artist}</p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon="delete"
                    aria-label={`Delete ${song.title}`}
                    onClick={() => setPendingDeleteSong(song)}
                  />
                </div>

                <div className={styles.trackChips}>
                  {song.tracks.map((trk) => (
                    <button
                      key={trk.id}
                      type="button"
                      className={styles.trackChip}
                      onClick={() => openSong(song, trk.id)}
                    >
                      <span>{trk.name}</span>
                      <span className="mono-tabular">{trk.bars.length} bars</span>
                    </button>
                  ))}
                </div>

                <div className={styles.songCardActions}>
                  <Button variant="primary" size="sm" icon="play_arrow" onClick={() => openSong(song)}>
                    Open Player
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon="picture_as_pdf"
                    disabled={song.tracks.length === 0}
                    onClick={() => void exportTabDocumentToPdf(uploadedSongToPdfDocument(song))}
                  >
                    Export PDF
                  </Button>
                  {isTabUploadAvailable && (
                    <Button variant="secondary" size="sm" icon="add" onClick={() => handleOpenUpload(song.id)}>
                      Add Track
                    </Button>
                  )}
                </div>
              </Card>
            ))
          )}
        </div>
      ) : (
        <div className={styles.songWorkspace}>
          <Card className={styles.songMetaBar}>
            <div className={styles.titleInputs}>
              <input
                type="text"
                className={styles.songTitleInput}
                value={activeSong.title}
                onChange={(e) => upsertTabSong({ ...activeSong, title: e.target.value })}
                aria-label="Song title"
              />
              <input
                type="text"
                className={styles.songArtistInput}
                value={activeSong.artist}
                onChange={(e) => upsertTabSong({ ...activeSong, artist: e.target.value })}
                aria-label="Song artist"
              />
            </div>

            <div className={styles.trackTabsRow} role="tablist" aria-label="Song tab tracks">
              {activeSong.tracks.map((trk) => {
                const isSelected = activeTrack?.id === trk.id;
                return (
                  <div key={trk.id} className={styles.trackTabWrap}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      className={`${styles.trackTab} ${isSelected ? styles.trackTabActive : ''}`}
                      onClick={() => setSelectedTrackId(trk.id)}
                    >
                      <span>{trk.name}</span>
                      <Badge tone={isSelected ? 'accent' : 'neutral'}>{trk.role}</Badge>
                    </button>
                    {activeSong.tracks.length > 1 && (
                      <button
                        type="button"
                        className={styles.removeTrackBtn}
                        aria-label={`Remove ${trk.name}`}
                        onClick={() => setPendingDeleteTrack(trk)}
                      >
                        <span className="material-symbols-outlined" aria-hidden="true">
                          close
                        </span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>

          {activeTrack && (
            <TabPlayer
              key={activeTrack.id}
              track={activeTrack}
              songTitle={activeSong.title}
              songArtist={activeSong.artist}
              onUpdateTrack={handleUpdateTrack}
            />
          )}
        </div>
      )}

      {isTabUploadAvailable && (
        <UploadTabModal
          key={`${uploadModalOpen}-${uploadTargetSongId ?? 'new'}`}
          open={uploadModalOpen}
          defaultSongId={uploadTargetSongId}
          songs={songs}
          onClose={() => setUploadModalOpen(false)}
          onImported={(song, trackId) => openSong(song, trackId)}
        />
      )}

      <ModalDialog
        open={Boolean(pendingDeleteSong)}
        title="Delete song from library?"
        onClose={() => setPendingDeleteSong(null)}
        footer={
          <>
            <Button variant="danger" onClick={confirmDeleteSong}>
              Delete Song
            </Button>
            <Button variant="secondary" autoFocus onClick={() => setPendingDeleteSong(null)}>
              Cancel
            </Button>
          </>
        }
      >
        <p className={styles.subtitle}>
          Remove <strong>{pendingDeleteSong?.title}</strong> and all {pendingDeleteSong?.tracks.length ?? 0} of its
          tracks from your Tabs Library?
        </p>
      </ModalDialog>

      <ModalDialog
        open={Boolean(pendingDeleteTrack)}
        title="Remove tab track?"
        onClose={() => setPendingDeleteTrack(null)}
        footer={
          <>
            <Button variant="danger" onClick={confirmDeleteTrack}>
              Remove Track
            </Button>
            <Button variant="secondary" autoFocus onClick={() => setPendingDeleteTrack(null)}>
              Cancel
            </Button>
          </>
        }
      >
        <p className={styles.subtitle}>
          Remove <strong>{pendingDeleteTrack?.name}</strong> from <strong>{activeSong?.title}</strong>?
        </p>
      </ModalDialog>
    </div>
  );
}
