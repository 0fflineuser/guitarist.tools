import { useId, useState, type FormEvent } from 'react';
import { usePractice } from '../../state/store';
import { Badge, Button, Card } from '../ui/Primitives';
import { showAppToast } from '../ui/AppToast';
import styles from '../../pages/SettingsPage.module.css';

/**
 * Manages the user's local Gemini API key used by Voice Routine Specification
 * and visual PDF tab importing. Stored strictly locally (localStorage / Desktop practice.json).
 */
export function GeminiApiSettingsCard() {
  const { data, setGeminiApiKey } = usePractice();
  const [draft, setDraft] = useState(data.geminiApiKey ?? '');
  const [isVisible, setIsVisible] = useState(false);

  const inputId = useId();
  const helpId = useId();
  const headingId = useId();

  const savedKey = data.geminiApiKey?.trim() ?? '';
  const isConfigured = savedKey.length > 0;
  const hasChanges = draft.trim() !== savedKey;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleaned = draft.trim();
    setGeminiApiKey(cleaned);
    setDraft(cleaned);
    showAppToast({
      tone: 'success',
      message: cleaned ? 'Gemini API key saved locally.' : 'Gemini API key removed.',
    });
  };

  const handleClear = () => {
    setDraft('');
    setGeminiApiKey('');
    showAppToast({ tone: 'success', message: 'Gemini API key cleared.' });
  };

  return (
    <Card className={styles.section}>
      <div className={styles.rowBetween}>
        <div>
          <h2 id={headingId} className={styles.sectionTitle}>
            Gemini API Key
          </h2>
          <p id={helpId} className={styles.sectionSub}>
            Powers live Talk to Build voice routines in Builder and visual PDF tab parsing. Stored locally on your
            device only.
          </p>
        </div>
        <Badge tone={isConfigured ? 'success' : 'neutral'}>
          {isConfigured ? 'Configured' : 'Not set'}
        </Badge>
      </div>

      <form className={styles.apiKeyForm} aria-labelledby={headingId} onSubmit={handleSubmit}>
        <div className={styles.apiKeyField}>
          <label htmlFor={inputId} className={styles.apiKeyLabel}>
            API Key
          </label>
          <div className={styles.apiKeyRow}>
            <input
              id={inputId}
              name="geminiApiKey"
              type={isVisible ? 'text' : 'password'}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              aria-describedby={helpId}
              autoComplete="current-password"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="done"
              placeholder="Paste your Google AI Studio key (AIza…)"
              className={`${styles.apiKeyInput} mono-tabular`}
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={isVisible ? 'visibility_off' : 'visibility'}
              aria-pressed={isVisible}
              aria-label={isVisible ? 'Hide Gemini API key' : 'Show Gemini API key'}
              onClick={() => setIsVisible((prev) => !prev)}
            >
              {isVisible ? 'Hide' : 'Show'}
            </Button>
            <Button type="submit" variant="primary" size="sm" icon="save" disabled={!hasChanges}>
              Save Key
            </Button>
            {isConfigured && (
              <Button type="button" variant="ghost" size="sm" icon="delete" onClick={handleClear}>
                Clear
              </Button>
            )}
          </div>
        </div>
      </form>
    </Card>
  );
}
