import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BrandLogoMark, BrandWordmark } from '../components/layout/BrandMark';
import { useTheme } from '../state/useTheme';
import {
  DAILY_PRACTICE_PILLS,
  GITHUB_REPO_URL,
  LANDING_FEATURES,
  LATEST_RELEASE_URL,
  type LandingFeatureItem,
} from './landing/landingContent';
import { YouTubeDemoCard } from './landing/YouTubeDemoCard';
import styles from './LandingPage.module.css';

function GitHubIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2C6.48 2 2 6.58 2 12.26c0 4.53 2.87 8.37 6.84 9.73.5.09.68-.22.68-.49 0-.24-.01-1.04-.01-1.89-2.78.62-3.37-1.21-3.37-1.21-.45-1.18-1.11-1.49-1.11-1.49-.91-.64.07-.63.07-.63 1 .07 1.53 1.06 1.53 1.06.9 1.57 2.35 1.12 2.92.86.09-.67.35-1.12.63-1.38-2.22-.26-4.56-1.14-4.56-5.08 0-1.12.39-2.04 1.03-2.76-.1-.26-.45-1.31.1-2.73 0 0 .84-.28 2.75 1.05A9.35 9.35 0 0 1 12 6.84c.85 0 1.71.12 2.51.35 1.91-1.33 2.75-1.05 2.75-1.05.55 1.42.2 2.47.1 2.73.64.72 1.03 1.64 1.03 2.76 0 3.95-2.34 4.82-4.57 5.07.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.59.69.49A10.27 10.27 0 0 0 22 12.26C22 6.58 17.52 2 12 2Z" />
    </svg>
  );
}

function ScreenshotWindow({
  feature,
  resolvedTheme,
  eager = false,
}: {
  readonly feature: LandingFeatureItem;
  readonly resolvedTheme: 'light' | 'dark';
  readonly eager?: boolean;
}) {
  const src = resolvedTheme === 'dark' ? feature.darkShot : feature.lightShot;
  return (
    <figure className={styles.shotFrame}>
      <div className={styles.shotChrome} aria-hidden="true">
        <span className={styles.shotDots}>
          <span />
          <span />
          <span />
        </span>
        <span className={styles.shotChromeTitle}>guitarist.tools — {feature.eyebrow}</span>
        {feature.desktopNote ? (
          <span className={styles.shotBadge}>{feature.desktopNote}</span>
        ) : (
          <span className={styles.shotBadge}>Web &amp; Desktop</span>
        )}
      </div>
      <div className={styles.shotViewport}>
        <img
          src={src}
          alt={feature.alt}
          width={1440}
          height={900}
          loading={eager ? 'eager' : 'lazy'}
          fetchPriority={eager ? 'high' : 'auto'}
          decoding="async"
          className={styles.shotImg}
        />
      </div>
    </figure>
  );
}

function ActionButtons({ centered = false }: { readonly centered?: boolean }) {
  return (
    <div className={`${styles.ctaGroup} ${centered ? styles.ctaGroupCentered : ''}`}>
      <Link to="/today" className={styles.btnPrimary}>
        <span className="material-symbols-outlined" aria-hidden="true">
          language
        </span>
        <span>Try Web Version</span>
      </Link>
      <a
        href={LATEST_RELEASE_URL}
        target="_blank"
        rel="noopener noreferrer"
        className={styles.btnSecondary}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          download
        </span>
        <span>Download Latest Release</span>
      </a>
    </div>
  );
}

export default function LandingPage() {
  const { resolvedScheme: resolved, setPreference } = useTheme();
  const [heroFeatureId, setHeroFeatureId] = useState<LandingFeatureItem['id']>('songs');

  useEffect(() => {
    document.title = 'guitarist.tools — Free Open-Source Guitar Practice Studio';
  }, []);

  const activeHeroFeature =
    LANDING_FEATURES.find((f) => f.id === heroFeatureId) ?? LANDING_FEATURES[0]!;

  const toggleTheme = () => {
    setPreference(resolved === 'dark' ? 'light' : 'dark');
  };

  const scrollToSection = (sectionId: string) => {
    const el = document.getElementById(sectionId);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className={styles.page}>
      <button
        type="button"
        className="skip-link"
        onClick={() => scrollToSection('landing-main')}
      >
        Skip to content
      </button>

      <header className={styles.header}>
        <div className={styles.headerInner}>
          <Link to="/" className={styles.brandLink} aria-label="guitarist.tools home">
            <span className={styles.brandMark} aria-hidden="true">
              <BrandLogoMark size={28} />
            </span>
            <BrandWordmark size="md" />
          </Link>

          <nav className={styles.headerNav} aria-label="Page sections">
            <button type="button" className={styles.navLink} onClick={() => scrollToSection('features')}>
              Features
            </button>
            <button type="button" className={styles.navLink} onClick={() => scrollToSection('demo')}>
              Demo
            </button>
            <button type="button" className={styles.navLink} onClick={() => scrollToSection('open-source')}>
              Open Source
            </button>
          </nav>

          <div className={styles.headerActions}>
            <button
              type="button"
              className={styles.themeToggle}
              onClick={toggleTheme}
              aria-label={`Switch to ${resolved === 'dark' ? 'light' : 'dark'} mode`}
              title={`Switch to ${resolved === 'dark' ? 'light' : 'dark'} mode`}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                {resolved === 'dark' ? 'light_mode' : 'dark_mode'}
              </span>
              <span className={styles.themeToggleLabel}>
                {resolved === 'dark' ? 'Light' : 'Dark'}
              </span>
            </button>

            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.iconLink}
              aria-label="View guitarist.tools on GitHub"
              title="GitHub Repository"
            >
              <GitHubIcon />
            </a>

            <Link to="/today" className={styles.headerCta}>
              Open App
            </Link>
          </div>
        </div>
      </header>

      <main id="landing-main" className={styles.main}>
        {/* Hero */}
        <section className={styles.hero}>
          <div className={styles.heroBackdrop} aria-hidden="true" />
          <div className={styles.container}>
            <div className={styles.heroCopy}>
              <div className={styles.eyebrowPill}>
                <span className={styles.eyebrowDot} aria-hidden="true" />
                <span>Free &amp; Open Source</span>
              </div>

              <h1 className={styles.heroTitle}>Practice guitar and author tabs</h1>

              <p className={styles.heroSubtitle}>
                <strong>guitarist.tools</strong> is a free, open source practice studio I use for my
                own daily practice. Separate songs into stems with a smart metronome, write tabs,
                and play them back with NAM rigs.
              </p>

              <ActionButtons centered />

              <p className={styles.ctaHint}>
                The <strong>web version</strong> runs right in your browser (tabs, neural amps,
                exercises &amp; tools). Grab the <strong>desktop release</strong> for macOS,
                Windows, or Linux to unlock local song track extraction and low-latency native
                audio.
              </p>
            </div>

            <div className={styles.heroShowcase}>
              <div
                className={styles.showcaseTabs}
                role="tablist"
                aria-label="Preview application screens"
              >
                {LANDING_FEATURES.map((feat) => {
                  const isActive = feat.id === activeHeroFeature.id;
                  return (
                    <button
                      key={feat.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className={`${styles.showcaseTab} ${isActive ? styles.showcaseTabActive : ''}`}
                      onClick={() => setHeroFeatureId(feat.id)}
                    >
                      {feat.tabLabel}
                    </button>
                  );
                })}
              </div>
              <ScreenshotWindow
                feature={activeHeroFeature}
                resolvedTheme={resolved}
                eager
              />
            </div>
          </div>
        </section>

        {/* Feature Deep-Dives */}
        <section id="features" className={styles.section}>
          <div className={styles.container}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionKicker}>What it does</span>
              <h2 className={styles.sectionTitle}>Everything I reach for during daily practice</h2>
              <p className={styles.sectionLead}>
                Designed to stay out of your way so you spend less time juggling apps and more time
                with a guitar in your hands.
              </p>
            </div>

            <div className={styles.featureList}>
              {LANDING_FEATURES.map((feature, index) => (
                <article
                  key={feature.id}
                  className={`${styles.featureRow} ${index % 2 === 1 ? styles.featureRowReversed : ''}`}
                >
                  <div className={styles.featureCopy}>
                    <div className={styles.featureMeta}>
                      <span className={styles.featureIndex}>{feature.index}</span>
                      <span className={styles.featureEyebrow}>{feature.eyebrow}</span>
                      {feature.desktopNote && (
                        <span className={styles.featureDesktopPill}>{feature.desktopNote}</span>
                      )}
                    </div>
                    <h3 className={styles.featureTitle}>{feature.title}</h3>
                    <p className={styles.featureDesc}>{feature.description}</p>
                    <ul className={styles.featureBullets}>
                      {feature.highlights.map((item) => (
                        <li key={item}>
                          <span className="material-symbols-outlined" aria-hidden="true">
                            check
                          </span>
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className={styles.featureVisual}>
                    <ScreenshotWindow feature={feature} resolvedTheme={resolved} />
                  </div>
                </article>
              ))}
            </div>

            <div className={styles.pillsGrid}>
              {DAILY_PRACTICE_PILLS.map((pill) => (
                <div key={pill.title} className={styles.pillCard}>
                  <span className={`material-symbols-outlined ${styles.pillIcon}`} aria-hidden="true">
                    {pill.icon}
                  </span>
                  <h3 className={styles.pillTitle}>{pill.title}</h3>
                  <p className={styles.pillCopy}>{pill.copy}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Demo Video */}
        <section id="demo" className={styles.section}>
          <div className={styles.container}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionKicker}>See it in action</span>
              <h2 className={styles.sectionTitle}>Watch a quick walkthrough</h2>
              <p className={styles.sectionLead}>
                A real look at how I use guitarist.tools to extract stems, follow the smart
                metronome, edit tabs, and jam through Neural Amp Modeling rigs.
              </p>
            </div>

            <YouTubeDemoCard />
          </div>
        </section>

        {/* Hobby / Open Source Note + Final CTA */}
        <section id="open-source" className={styles.section}>
          <div className={styles.container}>
            <div className={styles.hobbyCard}>
              <div className={styles.hobbyBadge}>
                <GitHubIcon />
                <span>Open Source · Built for Fun</span>
              </div>
              <h2 className={styles.hobbyTitle}>
                Not a startup. Just a fun hobby project I use every day.
              </h2>
              <p className={styles.hobbyCopy}>
                guitarist.tools isn’t a commercial product — there are no accounts, no telemetry,
                and no subscriptions. I build and polish it whenever I want a better tool for my own
                daily guitar practice, and everything is shared openly on GitHub in case other
                guitarists enjoy it too.
              </p>

              <ActionButtons centered />

              <div className={styles.hobbyLinks}>
                <a
                  href={GITHUB_REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.textLink}
                >
                  <GitHubIcon />
                  <span>Browse the source code on GitHub</span>
                </a>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div className={styles.footerBrand}>
            <span className={styles.brandMarkSm} aria-hidden="true">
              <BrandLogoMark size={22} />
            </span>
            <BrandWordmark />
          </div>
          <p className={styles.footerNote}>
            Free &amp; open-source guitar practice studio · Built for daily practice.
          </p>
          <div className={styles.footerLinks}>
            <Link to="/today" className={styles.footerLink}>
              Web App
            </Link>
            <a
              href={LATEST_RELEASE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.footerLink}
            >
              Latest Release
            </a>
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.footerLink}
            >
              GitHub
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
