import { useState } from 'react';
import type { TabTrack, UploadedTabSong } from '../domain/tabModel';
import { usePractice } from '../state/store';
import { Badge, Button, Card } from '../components/ui/Primitives';
import { TabPlayer } from '../components/tabs/TabPlayer';
import { UploadTabModal } from '../components/tabs/UploadTabModal';
import styles from './TabsPage.module.css';

export default function TabsPage() {
  const { data, upsertTabSong, deleteTabSong } = usePractice();
  const songs = data.tabSongs;

  const [selectedSongId, setSelectedSongId] = useState<string | null>(null);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploadTargetSongId, setUploadTargetSongId] = useState<string | null>(null);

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

  const handleDeleteTrack = (trackId: string) => {
    if (!activeSong) return;
    const remaining = activeSong.tracks.filter((t) => t.id !== trackId);
    upsertTabSong({ ...activeSong, tracks: remaining });
    setSelectedTrackId(remaining[0]?.id ?? null);
  };

  const handleOpenUpload = (forSongId: string | null) => {
    setUploadTargetSongId(forSongId);
    setUploadModalOpen(true);
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <span className={styles.kicker}>Interactive Tab Studio · PDF / AI + Live Matching</span>
          <h1 className={styles.title}>{activeSong ? activeSong.title : 'Tabs Library'}</h1>
          <p className={styles.subtitle}>
            {activeSong
              ? 'Play synthesized guitar audio, customize tone & speed, loop tricky bars, and match your live playing.'
              : 'Upload guitar tab PDFs (parsed with Gemini AI or locally), organize Lead & Rhythm tracks per song, and play along.'}
          </p>
        </div>

        <div className={styles.headerActions}>
          {activeSong && (
            <Button variant="secondary" icon="arrow_back" onClick={() => setSelectedSongId(null)}>
              All Songs
            </Button>
          )}
          <Button variant="primary" icon="upload_file" onClick={() => handleOpenUpload(activeSong?.id ?? null)}>
            {activeSong ? 'Add Track (PDF)' : 'Upload Tab PDF'}
          </Button>
        </div>
      </header>

      {!activeSong ? (
        <div className={styles.libraryGrid}>
          {songs.length === 0 ? (
            <Card className={styles.emptyCard}>
              <h2>No songs uploaded yet</h2>
              <p>Upload your first guitar tab PDF to parse it into an interactive playable tab.</p>
              <Button variant="primary" icon="upload_file" onClick={() => handleOpenUpload(null)}>
                Upload Tab PDF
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
                    onClick={() => deleteTabSong(song.id)}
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
                  <Button variant="secondary" size="sm" icon="add" onClick={() => handleOpenUpload(song.id)}>
                    Add Track
                  </Button>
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
                        onClick={() => handleDeleteTrack(trk.id)}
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

          {activeTrack && <TabPlayer key={activeTrack.id} track={activeTrack} onUpdateTrack={handleUpdateTrack} />}
        </div>
      )}

      <UploadTabModal
        key={`${uploadModalOpen}-${uploadTargetSongId ?? 'new'}`}
        open={uploadModalOpen}
        defaultSongId={uploadTargetSongId}
        songs={songs}
        onClose={() => setUploadModalOpen(false)}
        onImported={(song, trackId) => openSong(song, trackId)}
      />
    </div>
  );
}
