use std::sync::OnceLock;
use std::time::Instant;

static EPOCH: OnceLock<Instant> = OnceLock::new();

/// Returns monotonic elapsed seconds since audio subsystem start (sub-microsecond precision).
pub fn now_secs() -> f64 {
    EPOCH.get_or_init(Instant::now).elapsed().as_secs_f64()
}

/// Converts a `cpal::StreamInstant` relative to a captured `(now_instant, now_stream)` pair.
pub fn stream_instant_to_secs(
    target: cpal::StreamInstant,
    reference_stream: cpal::StreamInstant,
    reference_secs: f64,
) -> f64 {
    if let Some(delta) = target.duration_since(&reference_stream) {
        reference_secs + delta.as_secs_f64()
    } else if let Some(delta) = reference_stream.duration_since(&target) {
        reference_secs - delta.as_secs_f64()
    } else {
        reference_secs
    }
}
